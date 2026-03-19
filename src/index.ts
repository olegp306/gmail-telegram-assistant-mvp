import path from "path";
import fs from "fs";
import express from "express";
import { loadConfig } from "./config";
import { logger } from "./logger";
import { AppDb } from "./storage/db";
import { GmailService } from "./services/gmail/gmailService";
import { AiAnalysisService } from "./services/ai/aiAnalysisService";
import { GmailAssistantOrchestrator } from "./orchestrator/poller";
import { mountApprovalsApi } from "./api/approvalsApi";

async function main() {
  const config = loadConfig();

  const dataDir = path.resolve(config.DATA_DIR ?? "data");
  fs.mkdirSync(dataDir, { recursive: true });

  const dbFile = path.join(dataDir, "app.sqlite");
  const db = new AppDb(dbFile);

  const gmail = new GmailService(config);
  await gmail.init();

  const ai = new AiAnalysisService(config);

  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  mountApprovalsApi(app, { config, db, gmail, ai });

  const port = config.HTTP_PORT;
  app.listen(port, () => {
    logger.info({ port }, "HTTP API listening (use Authorization: Bearer …)");
  });

  const orchestrator = new GmailAssistantOrchestrator(config, db, gmail, ai);
  orchestrator.start();
}

main().catch((err) => {
  logger.error({ err }, "Fatal error");
  process.exit(1);
});

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
