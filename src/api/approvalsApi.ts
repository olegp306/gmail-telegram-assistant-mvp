import { timingSafeEqual } from "crypto";
import type { Express, Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../config";
import type { AppDb } from "../storage/db";
import type { AiAnalysisService } from "../services/ai/aiAnalysisService";
import type { GmailService } from "../services/gmail/gmailService";
import type { ApprovalStatus, PendingApproval } from "../types";
import { logger } from "../logger";
import type { GmailEmail } from "../types";

const ActionBodySchema = z.object({
  type: z.enum(["send", "regenerate", "ignore", "get_full"]),
  replyText: z.string().optional(),
});

/** In-memory idempotency for POST send (optional Idempotency-Key header). */
const idempotentSendCache = new Map<string, unknown>();
const IDEMPOTENCY_CACHE_MAX = 5000;

function cacheIdempotentSend(key: string, body: unknown) {
  if (idempotentSendCache.size >= IDEMPOTENCY_CACHE_MAX) {
    const first = idempotentSendCache.keys().next().value;
    if (first) idempotentSendCache.delete(first);
  }
  idempotentSendCache.set(key, body);
}

function safeEqualToken(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function bearerAuthMiddleware(expectedToken: string) {
  return (req: Request, res: Response, next: () => void) => {
    const auth = req.header("authorization") ?? "";
    const prefix = "Bearer ";
    if (!auth.startsWith(prefix)) {
      res.status(401).json({
        error: "unauthorized",
        message: "Missing or invalid Authorization header (Bearer token).",
      });
      return;
    }
    const token = auth.slice(prefix.length).trim();
    if (!token || !safeEqualToken(token, expectedToken)) {
      res.status(401).json({ error: "unauthorized", message: "Invalid token." });
      return;
    }
    next();
  };
}

function parseStatusQuery(raw: string | undefined): ApprovalStatus[] {
  if (!raw || raw === "pending") {
    return ["pending", "regenerated"];
  }
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  const allowed: ApprovalStatus[] = [
    "pending",
    "regenerated",
    "ignored",
    "sent",
  ];
  const out: ApprovalStatus[] = [];
  for (const p of parts) {
    if (!allowed.includes(p as ApprovalStatus)) {
      throw new Error(`Invalid status: ${p}`);
    }
    out.push(p as ApprovalStatus);
  }
  return out;
}

function approvalToPublicJson(
  a: PendingApproval,
  includeFull: boolean
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    approvalId: a.approvalId,
    messageId: a.messageId,
    threadId: a.threadId,
    status: a.status,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    from: a.from,
    subject: a.subject,
    summary: a.summary,
    whyItMatters: a.whyItMatters,
    suggestedReply: a.suggestedReply,
  };
  if (includeFull) base.fullEmailText = a.fullEmailText;
  return base;
}

export type ApprovalsApiDeps = {
  config: AppConfig;
  db: AppDb;
  gmail: GmailService;
  ai: AiAnalysisService;
};

export function createApprovalsRouter(deps: ApprovalsApiDeps): Router {
  const { db, gmail, ai } = deps;
  const router = Router();

  router.get("/approvals", (req: Request, res: Response) => {
    try {
      const statuses = parseStatusQuery(
        typeof req.query.status === "string" ? req.query.status : undefined
      );
      const limitRaw = req.query.limit;
      const limit =
        typeof limitRaw === "string" && limitRaw
          ? Math.min(100, Math.max(1, parseInt(limitRaw, 10) || 50))
          : 50;
      const after =
        typeof req.query.after === "string" && req.query.after.trim()
          ? req.query.after.trim()
          : undefined;
      const includeFull = req.query.include_full === "1" || req.query.include_full === "true";

      if (after && !db.getPendingApprovalById(after)) {
        res.status(400).json({
          error: "bad_cursor",
          message: "Query param `after` is not a known approval id.",
        });
        return;
      }

      const rows = db.listPendingApprovals({
        statuses,
        limit,
        afterApprovalId: after,
      });

      const nextCursor =
        rows.length === limit ? rows[rows.length - 1]!.approvalId : null;

      res.json({
        ok: true,
        approvals: rows.map((a) => approvalToPublicJson(a, includeFull)),
        nextCursor,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.startsWith("Invalid status")) {
        res.status(400).json({ error: "bad_request", message: msg });
        return;
      }
      logger.error({ err: e }, "GET /approvals failed");
      res.status(500).json({ error: "internal_error", message: "Unexpected error." });
    }
  });

  router.post("/approvals/:approvalId/actions", async (req: Request, res: Response) => {
    const rawId = req.params.approvalId;
    const approvalId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!approvalId || typeof approvalId !== "string") {
      res.status(400).json({ error: "bad_request", message: "Missing approval id." });
      return;
    }
    const idempotencyKey =
      typeof req.header("idempotency-key") === "string"
        ? req.header("idempotency-key")!.trim()
        : "";

    const parsed = ActionBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "bad_request",
        message: "Body must be { type: send|regenerate|ignore|get_full, replyText?: string }",
        details: parsed.error.flatten(),
      });
      return;
    }

    const { type, replyText } = parsed.data;

    if (type === "send" && idempotencyKey) {
      const cacheKey = `send:${approvalId}:${idempotencyKey}`;
      const cached = idempotentSendCache.get(cacheKey);
      if (cached !== undefined) {
        res.status(200).json(cached);
        return;
      }
    }

    const approval = db.getPendingApprovalById(approvalId);
    if (!approval) {
      res.status(404).json({
        error: "not_found",
        message: "Approval not found.",
      });
      return;
    }

    try {
      switch (type) {
        case "get_full": {
          res.json({
            ok: true,
            approval: approvalToPublicJson(approval, true),
            fullEmailText: approval.fullEmailText,
          });
          return;
        }

        case "ignore": {
          if (approval.status === "sent") {
            res.status(409).json({
              error: "conflict",
              message: "Already sent; cannot ignore.",
            });
            return;
          }
          if (approval.status === "ignored") {
            res.json({
              ok: true,
              idempotent: true,
              approval: approvalToPublicJson(approval, false),
            });
            return;
          }
          db.setApprovalStatus({ approvalId, status: "ignored" });
          db.markProcessedTerminal({
            messageId: approval.messageId,
            threadId: approval.threadId,
            state: "ignored",
          });
          const updated = db.getPendingApprovalById(approvalId)!;
          res.json({ ok: true, approval: approvalToPublicJson(updated, false) });
          return;
        }

        case "regenerate": {
          if (approval.status !== "pending" && approval.status !== "regenerated") {
            res.status(409).json({
              error: "conflict",
              message: `Cannot regenerate in status: ${approval.status}`,
            });
            return;
          }
          const result = await ai.analyzeEmail({
            from: approval.from,
            subject: approval.subject,
            bodyText: approval.fullEmailText,
          });
          db.updateApprovalDraft({
            approvalId,
            status: "regenerated",
            summary: result.summary,
            whyItMatters: result.whyItMatters,
            suggestedReply: result.suggestedReply,
          });
          const updated = db.getPendingApprovalById(approvalId)!;
          res.json({ ok: true, approval: approvalToPublicJson(updated, false) });
          return;
        }

        case "send": {
          if (approval.status === "sent") {
            const body = {
              ok: true,
              idempotent: true,
              approval: approvalToPublicJson(approval, false),
            };
            res.json(body);
            return;
          }
          if (approval.status !== "pending" && approval.status !== "regenerated") {
            res.status(409).json({
              error: "conflict",
              message: `Cannot send in status: ${approval.status}`,
            });
            return;
          }

          const bodyToSend = (replyText ?? approval.suggestedReply).trim();
          if (!bodyToSend) {
            res.status(400).json({
              error: "bad_request",
              message: "replyText and suggestedReply are empty.",
            });
            return;
          }

          const original: GmailEmail = await gmail.getMessage(approval.messageId);
          const { draftId } = await gmail.createReplyDraft({
            original,
            replyBodyText: bodyToSend,
            threadId: approval.threadId,
          });
          await gmail.sendDraft(draftId);

          db.setApprovalStatus({ approvalId, status: "sent" });
          db.markProcessedTerminal({
            messageId: approval.messageId,
            threadId: approval.threadId,
            state: "sent",
          });

          const updated = db.getPendingApprovalById(approvalId)!;
          const responseBody = {
            ok: true,
            approval: approvalToPublicJson(updated, false),
          };
          if (idempotencyKey) {
            cacheIdempotentSend(`send:${approvalId}:${idempotencyKey}`, responseBody);
          }
          res.json(responseBody);
          return;
        }
      }
    } catch (err) {
      logger.error({ err, approvalId, type }, "POST /approvals/:id/actions failed");
      res.status(500).json({
        error: "internal_error",
        message: err instanceof Error ? err.message : "Unexpected error.",
      });
    }
  });

  return router;
}

export function mountApprovalsApi(app: Express, deps: ApprovalsApiDeps): void {
  const token = deps.config.API_BEARER_TOKEN;
  const protectedRouter = createApprovalsRouter(deps);
  app.use(bearerAuthMiddleware(token), protectedRouter);
}
