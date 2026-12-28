import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { config } from "./config.js";
import { initDatabase } from "./db.js";
import { createRateLimiter, securityHeaders } from "./middleware/security.js";
import { authRouter } from "./routes/auth.js";
import { chatRouter } from "./routes/chat.js";
import { documentsRouter } from "./routes/documents.js";
import { healthRouter } from "./routes/health.js";

const app = express();

app.disable("x-powered-by");
app.use(securityHeaders);

const allowedOrigins = config.corsOrigin
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins.length > 0 ? allowedOrigins : false,
    credentials: true,
  })
);
app.use(express.json({ limit: "2mb" }));

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
  message: "Too many authentication attempts. Please wait and try again.",
});
const uploadLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  maxRequests: 30,
  message: "Upload rate limit reached. Please try again in a few minutes.",
});
const chatLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  message: "Chat rate limit reached. Please slow down briefly.",
});

app.use("/api/health", healthRouter);
app.use("/api/auth", authLimiter, authRouter);
app.use("/api/documents/upload", uploadLimiter);
app.use("/api/documents", documentsRouter);
app.use("/api/chat/stream", chatLimiter);
app.use("/api", chatRouter);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: `File exceeds ${config.maxUploadMb} MB limit.` });
      return;
    }
    res.status(400).json({ error: err.message });
    return;
  }
  console.error("[server] unhandled error:", err);
  res.status(500).json({ error: "Internal server error." });
});

async function bootstrap() {
  try {
    await initDatabase();
    console.log("[db] MySQL schema verified.");
  } catch (err) {
    console.error("[db] Warning: MySQL not reachable at startup:", err);
  }

  app.listen(config.port, () => {
    console.log(`[server] DocuMind Core Backend running on http://localhost:${config.port}`);
    console.log(`[server] Proxying AI requests to ${config.aiServiceUrl}`);
  });
}

bootstrap();
