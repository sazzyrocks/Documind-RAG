import crypto from "node:crypto";
import path from "node:path";
import { Router, type Response } from "express";
import multer from "multer";
import type { RowDataPacket } from "mysql2/promise";
import { config } from "../config.js";
import { pool } from "../db.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.js";
import {
  deleteFromAiService,
  ingestToAiService,
} from "../services/aiClient.js";

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

const ALLOWED_EXTS = new Set([".pdf", ".txt", ".md", ".docx"]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
});

interface DocumentRow extends RowDataPacket {
  id: string;
  user_id: string;
  filename: string;
  file_type: string;
  size_bytes: number;
  content_hash: string;
  page_count: number;
  chunk_count: number;
  status: "processing" | "indexed" | "failed";
  error_message: string | null;
  created_at: string;
}

documentsRouter.get("/", async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const [rows] = await pool.query<DocumentRow[]>(
    `SELECT id, filename, file_type, size_bytes, content_hash, page_count, chunk_count,
            status, error_message, created_at
     FROM documents
     WHERE user_id = ?
     ORDER BY created_at DESC`,
    [userId]
  );
  res.json({ documents: rows });
});

documentsRouter.post(
  "/upload",
  upload.single("file"),
  async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user!.id;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "Please attach a file using the 'file' field." });
      return;
    }

    const safeFilename = path.basename(file.originalname.replace(/\\/g, "/")).replace(/[\x00-\x1f\x7f<>:"|?*]+/g, "_").slice(0, 200) || "document";
    const ext = path.extname(safeFilename).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      res.status(400).json({
        error: `Unsupported file type '${ext}'. Allowed: ${Array.from(ALLOWED_EXTS).join(", ")}`,
      });
      return;
    }

    const contentHash = crypto.createHash("sha256").update(file.buffer).digest("hex");
    const [dupes] = await pool.query<DocumentRow[]>(
      "SELECT id, filename, status FROM documents WHERE user_id = ? AND content_hash = ? LIMIT 1",
      [userId, contentHash]
    );
    if (dupes.length > 0 && dupes[0].status !== "failed") {
      res.status(409).json({
        error: `Duplicate document detected. Already uploaded as '${dupes[0].filename}'.`,
        existingDocumentId: dupes[0].id,
      });
      return;
    }

    const documentId = crypto.randomUUID();
    const fileType = ext.slice(1);

    if (dupes.length > 0 && dupes[0].status === "failed") {
      await pool.query("DELETE FROM documents WHERE id = ? AND user_id = ?", [
        dupes[0].id,
        userId,
      ]);
    }

    await pool.query(
      `INSERT INTO documents (id, user_id, filename, file_type, size_bytes, content_hash, status)
       VALUES (?, ?, ?, ?, ?, ?, 'processing')`,
      [documentId, userId, safeFilename, fileType, file.size, contentHash]
    );

    try {
      const result = await ingestToAiService({
        documentId,
        filename: safeFilename,
        mimeType: file.mimetype || "application/octet-stream",
        buffer: file.buffer,
      });

      await pool.query(
        `UPDATE documents
         SET page_count = ?, chunk_count = ?, status = 'indexed', error_message = NULL
         WHERE id = ? AND user_id = ?`,
        [result.page_count, result.chunk_count, documentId, userId]
      );

      const [updated] = await pool.query<DocumentRow[]>(
        `SELECT id, filename, file_type, size_bytes, content_hash, page_count, chunk_count,
                status, error_message, created_at
         FROM documents WHERE id = ? LIMIT 1`,
        [documentId]
      );

      res.status(201).json({ document: updated[0] });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to index document.";
      await pool.query(
        `UPDATE documents SET status = 'failed', error_message = ? WHERE id = ? AND user_id = ?`,
        [message, documentId, userId]
      );
      res.status(502).json({ error: message, documentId });
    }
  }
);

documentsRouter.delete("/:id", async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const documentId = String(req.params.id);

  const [rows] = await pool.query<DocumentRow[]>(
    "SELECT id FROM documents WHERE id = ? AND user_id = ? LIMIT 1",
    [documentId, userId]
  );
  if (rows.length === 0) {
    res.status(404).json({ error: "Document not found." });
    return;
  }

  try {
    await deleteFromAiService(documentId);
  } catch (err) {
    // Allow MySQL cleanup even if vector store is temporarily unreachable, but log warning
    console.warn(`[documents] AI service delete warning for ${documentId}:`, err);
  }

  await pool.query("DELETE FROM documents WHERE id = ? AND user_id = ?", [
    documentId,
    userId,
  ]);

  res.json({ deleted: true, id: documentId });
});
