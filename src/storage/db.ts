import Database from "better-sqlite3";
import { randomUUID } from "crypto";
import {
  PendingApproval,
  ProcessedMessageState,
  ApprovalStatus,
} from "../types";

const LEGACY_CHANNEL_OPENCLAW = "openclaw";

export class AppDb {
  private db: any;

  constructor(dbFilePath: string) {
    this.db = new Database(dbFilePath);
    this.initSchema();
  }

  private initSchema() {
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS processed_messages (
        message_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        state TEXT NOT NULL,
        processed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pending_approvals (
        approval_id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE,
        thread_id TEXT NOT NULL,
        telegram_chat_id TEXT NOT NULL,
        telegram_message_id INTEGER,
        status TEXT NOT NULL,

        from_addr TEXT NOT NULL,
        subject TEXT NOT NULL,
        summary TEXT NOT NULL,
        why_it_matters TEXT NOT NULL,
        suggested_reply TEXT NOT NULL,
        full_email_text TEXT NOT NULL,

        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pending_approvals_status
        ON pending_approvals(status);
    `);
  }

  private nowIso() {
    return new Date().toISOString();
  }

  private rowToPendingApproval(row: any): PendingApproval {
    return {
      approvalId: row.approval_id,
      messageId: row.message_id,
      threadId: row.thread_id,
      status: row.status as ApprovalStatus,
      createdAt: row.created_at,
      updatedAt: row.updated_at,

      from: row.from_addr,
      subject: row.subject,
      summary: row.summary,
      whyItMatters: row.why_it_matters,
      suggestedReply: row.suggested_reply,
      fullEmailText: row.full_email_text,
    };
  }

  async isMessageProcessed(messageId: string): Promise<boolean> {
    const row = this.db
      .prepare("SELECT 1 as ok FROM processed_messages WHERE message_id = ?")
      .get(messageId);
    return !!row;
  }

  getProcessedState(messageId: string): ProcessedMessageState | null {
    const row = this.db
      .prepare("SELECT state FROM processed_messages WHERE message_id = ?")
      .get(messageId);
    return (row?.state as ProcessedMessageState) ?? null;
  }

  markNonImportantProcessed(opts: {
    messageId: string;
    threadId: string;
  }): void {
    const { messageId, threadId } = opts;
    this.db
      .prepare(
        `INSERT OR IGNORE INTO processed_messages (message_id, thread_id, state, processed_at)
         VALUES (?, ?, 'non_important', ?)`
      )
      .run(messageId, threadId, this.nowIso());
  }

  markAwaitingApproval(opts: {
    messageId: string;
    threadId: string;
  }): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO processed_messages (message_id, thread_id, state, processed_at)
         VALUES (?, ?, 'awaiting_approval', ?)`
      )
      .run(opts.messageId, opts.threadId, this.nowIso());
  }

  markProcessedTerminal(opts: {
    messageId: string;
    threadId: string;
    state: Exclude<ProcessedMessageState, "awaiting_approval">;
  }): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO processed_messages (message_id, thread_id, state, processed_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(opts.messageId, opts.threadId, opts.state, this.nowIso());
  }

  createPendingApproval(input: {
    messageId: string;
    threadId: string;
    status: ApprovalStatus;
    from: string;
    subject: string;
    summary: string;
    whyItMatters: string;
    suggestedReply: string;
    fullEmailText: string;
  }): PendingApproval | null {
    const approvalId = randomUUID();
    const createdAt = this.nowIso();
    const updatedAt = createdAt;

    const info = this.db
      .prepare(
        `INSERT OR IGNORE INTO pending_approvals (
          approval_id, message_id, thread_id, telegram_chat_id, telegram_message_id,
          status, from_addr, subject, summary, why_it_matters, suggested_reply, full_email_text,
          created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, NULL,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?
        )`
      )
      .run(
        approvalId,
        input.messageId,
        input.threadId,
        LEGACY_CHANNEL_OPENCLAW,
        input.status,
        input.from,
        input.subject,
        input.summary,
        input.whyItMatters,
        input.suggestedReply,
        input.fullEmailText,
        createdAt,
        updatedAt,
      );

    if (info.changes === 0) return null;

    return this.getPendingApprovalByMessageId(input.messageId);
  }

  getPendingApprovalByMessageId(messageId: string): PendingApproval | null {
    const row = this.db
      .prepare("SELECT * FROM pending_approvals WHERE message_id = ?")
      .get(messageId);
    return row ? this.rowToPendingApproval(row) : null;
  }

  getPendingApprovalById(approvalId: string): PendingApproval | null {
    const row = this.db
      .prepare("SELECT * FROM pending_approvals WHERE approval_id = ?")
      .get(approvalId);
    return row ? this.rowToPendingApproval(row) : null;
  }

  listPendingApprovals(opts: {
    statuses: ApprovalStatus[];
    limit: number;
    afterApprovalId?: string;
  }): PendingApproval[] {
    const { statuses, limit, afterApprovalId } = opts;
    if (statuses.length === 0) return [];

    const placeholders = statuses.map(() => "?").join(", ");

    if (!afterApprovalId) {
      const rows = this.db
        .prepare(
          `SELECT * FROM pending_approvals
           WHERE status IN (${placeholders})
           ORDER BY created_at ASC, approval_id ASC
           LIMIT ?`
        )
        .all(...statuses, limit);
      return rows.map((r: any) => this.rowToPendingApproval(r));
    }

    const anchor = this.db
      .prepare(
        `SELECT created_at, approval_id FROM pending_approvals WHERE approval_id = ?`
      )
      .get(afterApprovalId) as { created_at: string; approval_id: string } | undefined;

    if (!anchor) return [];

    const rows = this.db
      .prepare(
        `SELECT * FROM pending_approvals
         WHERE status IN (${placeholders})
           AND (
             created_at > ?
             OR (created_at = ? AND approval_id > ?)
           )
         ORDER BY created_at ASC, approval_id ASC
         LIMIT ?`
      )
      .all(
        ...statuses,
        anchor.created_at,
        anchor.created_at,
        anchor.approval_id,
        limit,
      );
    return rows.map((r: any) => this.rowToPendingApproval(r));
  }

  updateApprovalDraft(opts: {
    approvalId: string;
    status: ApprovalStatus;
    summary: string;
    whyItMatters: string;
    suggestedReply: string;
  }): void {
    this.db
      .prepare(
        `UPDATE pending_approvals
         SET status = ?,
             summary = ?,
             why_it_matters = ?,
             suggested_reply = ?,
             updated_at = ?
         WHERE approval_id = ?`
      )
      .run(
        opts.status,
        opts.summary,
        opts.whyItMatters,
        opts.suggestedReply,
        this.nowIso(),
        opts.approvalId,
      );
  }

  setApprovalStatus(opts: {
    approvalId: string;
    status: ApprovalStatus;
  }): void {
    this.db
      .prepare(
        `UPDATE pending_approvals
         SET status = ?,
             updated_at = ?
         WHERE approval_id = ?`
      )
      .run(opts.status, this.nowIso(), opts.approvalId);
  }
}
