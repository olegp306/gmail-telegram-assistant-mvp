import type { AppConfig } from "../config";
import type { AppDb } from "../storage/db";
import type { GmailService } from "../services/gmail/gmailService";
import type { AiAnalysisService } from "../services/ai/aiAnalysisService";
import { logger } from "../logger";

export class GmailAssistantOrchestrator {
  private running = false;

  constructor(
    private config: AppConfig,
    private db: AppDb,
    private gmail: GmailService,
    private ai: AiAnalysisService
  ) {}

  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const messageIds = await this.gmail.listCandidateMessageIds({
        maxResults: 25,
      });
      if (messageIds.length === 0) {
        return;
      }

      logger.info({ candidates: messageIds.length }, "Checking inbox...");

      for (const messageId of messageIds) {
        try {
          if (await this.db.isMessageProcessed(messageId)) {
            continue;
          }

          const message = await this.gmail.getMessage(messageId);
          const fromText = message.from.email ?? message.from.raw ?? "";
          const subjectText = message.subject;

          if (!message.bodyText) {
            this.db.markNonImportantProcessed({
              messageId: message.messageId,
              threadId: message.threadId,
            });
            continue;
          }

          const analysis = await this.ai.analyzeEmail({
            from: fromText,
            subject: subjectText,
            bodyText: message.bodyText,
          });

          if (!analysis.important) {
            this.db.markNonImportantProcessed({
              messageId: message.messageId,
              threadId: message.threadId,
            });
            continue;
          }

          this.db.markAwaitingApproval({
            messageId: message.messageId,
            threadId: message.threadId,
          });

          const approval = this.db.createPendingApproval({
            messageId: message.messageId,
            threadId: message.threadId,
            status: "pending",
            from: fromText || "(unknown sender)",
            subject: subjectText,
            summary: analysis.summary,
            whyItMatters: analysis.whyItMatters,
            suggestedReply: analysis.suggestedReply,
            fullEmailText: message.bodyText,
          });

          if (!approval) {
            continue;
          }

          logger.info(
            { approvalId: approval.approvalId, messageId: approval.messageId },
            "Pending approval created (fetch via GET /approvals)"
          );
        } catch (err) {
          logger.error(
            { err, messageId },
            "Failed processing candidate Gmail message"
          );
        }
      }
    } finally {
      this.running = false;
    }
  }

  start(): void {
    const intervalMs = this.config.POLL_INTERVAL_MS;
    logger.info({ intervalMs }, "Starting Gmail polling loop...");

    const tick = async () => {
      await this.runOnce();
    };

    void tick();

    setInterval(() => {
      void tick();
    }, intervalMs);
  }
}
