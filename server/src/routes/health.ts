import { Router, type Response } from "express";
import { checkMysqlHealth } from "../db.js";
import { checkAiServiceHealth } from "../services/aiClient.js";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res: Response) => {
  const [mysql, ai] = await Promise.all([
    checkMysqlHealth(),
    checkAiServiceHealth(),
  ]);

  const ok = mysql.ok && ai.ok;
  res.status(200).json({
    status: ok ? "ok" : "degraded",
    service: "DocuMind Core Backend",
    components: {
      mysql,
      aiService: {
        ok: ai.ok,
        detail: ai.status + (ai.detail ? ` (${ai.detail})` : ""),
      },
      ...(ai.components || {}),
    },
  });
});
