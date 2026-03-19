import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const EnvSchema = z.object({
  // HTTP API (OpenClaw / agent runtime)
  API_BEARER_TOKEN: z.string().min(8),
  HTTP_PORT: z.coerce.number().int().positive().optional(),

  // OpenAI
  OPENAI_API_KEY: z.string().min(1),
  OPENAI_MODEL: z.string().min(1).optional(),

  // Gmail OAuth
  GMAIL_OAUTH_CLIENT_ID: z.string().min(1),
  GMAIL_OAUTH_CLIENT_SECRET: z.string().min(1),
  GMAIL_OAUTH_REDIRECT_URI: z.string().min(1),
  GMAIL_REFRESH_TOKEN: z.string().min(1),

  // Polling
  POLL_INTERVAL_MS: z.coerce.number().int().optional(),
  GMAIL_SEARCH_QUERY: z.string().min(1).optional(),
  DATA_DIR: z.string().optional(),
});

export type AppConfig = z.infer<typeof EnvSchema> & {
  OPENAI_MODEL: string;
  POLL_INTERVAL_MS: number;
  GMAIL_SEARCH_QUERY: string;
  DATA_DIR: string;
  HTTP_PORT: number;
};

export function loadConfig(): AppConfig {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const flat = parsed.error.flatten();
    throw new Error(
      `Invalid environment variables:\n` +
        flat.formErrors.join("\n") +
        "\n" +
        Object.entries(flat.fieldErrors)
          .map(([k, v]) => `${k}: ${v?.join(", ")}`)
          .join("\n"),
    );
  }

  return {
    ...parsed.data,
    OPENAI_MODEL: parsed.data.OPENAI_MODEL ?? "gpt-4o-mini",
    POLL_INTERVAL_MS: parsed.data.POLL_INTERVAL_MS ?? 60_000,
    GMAIL_SEARCH_QUERY:
      parsed.data.GMAIL_SEARCH_QUERY ?? "newer_than:10m in:inbox -from:me",
    DATA_DIR: parsed.data.DATA_DIR ?? "data",
    HTTP_PORT: parsed.data.HTTP_PORT ?? 3001,
  };
}
