import OpenAI from "openai";
import { z } from "zod";
import type { AppConfig } from "../../config";
import type { AiAnalysisResult } from "../../types";

const AiResultSchema = z.object({
  important: z.boolean(),
  summary: z.string().min(1).max(600),
  whyItMatters: z.string().min(1).max(600),
  suggestedReply: z.string().min(1).max(2000),
});

export class AiAnalysisService {
  private openai: OpenAI;

  constructor(private config: AppConfig) {
    this.openai = new OpenAI({ apiKey: config.OPENAI_API_KEY });
  }

  async analyzeEmail(input: {
    from: string;
    subject: string;
    bodyText: string;
  }): Promise<AiAnalysisResult> {
    const model = this.config.OPENAI_MODEL ?? "gpt-4o-mini";
    const promptText =
      `From: ${input.from}\n` +
      `Subject: ${input.subject}\n\n` +
      `Body:\n${input.bodyText}`;

    const system = [
      "You are an email triage assistant.",
      "Decide if the email is important and needs an action or timely response.",
      "If not important, set important=false and still provide best-effort summary/whyItMatters (brief).",
      "Suggested reply must be ready to send as a short email draft.",
      "Return ONLY valid JSON matching the schema.",
    ].join("\n");

    const completion = await this.openai.chat.completions.create({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: promptText },
      ],
      temperature: 0.2,
      response_format: { type: "json_object" },
    });

    const raw = completion.choices?.[0]?.message?.content ?? "";
    const parsed = JSON.parse(raw);
    const validated = AiResultSchema.parse(parsed);
    return validated;
  }
}

