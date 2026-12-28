import crypto from "node:crypto";
import { Router, type Response } from "express";
import type { RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { pool } from "../db.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.js";
import { streamQueryFromAiService } from "../services/aiClient.js";
import type { Citation, RetrievalMeta } from "../types.js";

export const chatRouter = Router();
chatRouter.use(requireAuth);

interface ConversationRow extends RowDataPacket {
  id: string;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

interface MessageRow extends RowDataPacket {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  model: string | null;
  retrieval_meta: RetrievalMeta | string | null;
  created_at: string;
}

interface CitationRow extends RowDataPacket {
  message_id: string;
  citation_index: number;
  chunk_id: string;
  document_id: string;
  source_file: string;
  page_number: number;
  score: number;
  excerpt: string;
  char_start: number;
  char_end: number;
}

const createConvSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
});

const chatStreamSchema = z.object({
  conversationId: z.string().uuid().optional(),
  question: z.string().trim().min(1).max(4000),
  documentIds: z.array(z.string().uuid()).optional(),
  topK: z.number().int().min(1).max(20).optional(),
  model: z.string().trim().min(1).max(100).optional(),
});

chatRouter.get("/conversations", async (req: AuthenticatedRequest, res: Response) => {
  const [rows] = await pool.query<ConversationRow[]>(
    `SELECT id, title, created_at, updated_at
     FROM conversations
     WHERE user_id = ?
     ORDER BY updated_at DESC`,
    [req.user!.id]
  );
  res.json({ conversations: rows });
});

chatRouter.post("/conversations", async (req: AuthenticatedRequest, res: Response) => {
  const parsed = createConvSchema.safeParse(req.body || {});
  const title = parsed.success && parsed.data.title ? parsed.data.title : "New Conversation";
  const id = crypto.randomUUID();
  await pool.query(
    "INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)",
    [id, req.user!.id, title]
  );
  const [rows] = await pool.query<ConversationRow[]>(
    "SELECT id, title, created_at, updated_at FROM conversations WHERE id = ? LIMIT 1",
    [id]
  );
  res.status(201).json({ conversation: rows[0] });
});

chatRouter.get(
  "/conversations/:id/messages",
  async (req: AuthenticatedRequest, res: Response) => {
    const convId = String(req.params.id);
    const [convRows] = await pool.query<ConversationRow[]>(
      "SELECT id FROM conversations WHERE id = ? AND user_id = ? LIMIT 1",
      [convId, req.user!.id]
    );
    if (convRows.length === 0) {
      res.status(404).json({ error: "Conversation not found." });
      return;
    }

    const [messages] = await pool.query<MessageRow[]>(
      `SELECT id, role, content, model, retrieval_meta, created_at
       FROM messages
       WHERE conversation_id = ?
       ORDER BY created_at ASC`,
      [convId]
    );

    const msgIds = messages.map((m) => m.id);
    const citationsByMsg = new Map<string, Citation[]>();

    if (msgIds.length > 0) {
      const [citRows] = await pool.query<CitationRow[]>(
        `SELECT message_id, citation_index, chunk_id, document_id, source_file,
                page_number, score, excerpt, char_start, char_end
         FROM message_citations
         WHERE message_id IN (?)
         ORDER BY citation_index ASC`,
        [msgIds]
      );
      for (const row of citRows) {
        const list = citationsByMsg.get(row.message_id) || [];
        list.push({
          index: row.citation_index,
          chunk_id: row.chunk_id,
          document_id: row.document_id,
          source_file: row.source_file,
          page_number: row.page_number,
          score: row.score,
          excerpt: row.excerpt,
          char_start: row.char_start,
          char_end: row.char_end,
        });
        citationsByMsg.set(row.message_id, list);
      }
    }

    const hydrated = messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      model: m.model,
      retrievalMeta:
        typeof m.retrieval_meta === "string"
          ? JSON.parse(m.retrieval_meta)
          : m.retrieval_meta,
      citations: citationsByMsg.get(m.id) || [],
      created_at: m.created_at,
    }));

    res.json({ messages: hydrated });
  }
);

chatRouter.delete(
  "/conversations/:id",
  async (req: AuthenticatedRequest, res: Response) => {
    const convId = String(req.params.id);
    const [result] = await pool.query(
      "DELETE FROM conversations WHERE id = ? AND user_id = ?",
      [convId, req.user!.id]
    );
    const info = result as { affectedRows?: number };
    if (!info.affectedRows) {
      res.status(404).json({ error: "Conversation not found." });
      return;
    }
    res.json({ deleted: true, id: convId });
  }
);

chatRouter.post("/chat/stream", async (req: AuthenticatedRequest, res: Response) => {
  const parsed = chatStreamSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid chat request." });
    return;
  }

  const userId = req.user!.id;
  const { question, documentIds, topK, model } = parsed.data;
  let conversationId = parsed.data.conversationId;

  if (conversationId) {
    const [conv] = await pool.query<ConversationRow[]>(
      "SELECT id FROM conversations WHERE id = ? AND user_id = ? LIMIT 1",
      [conversationId, userId]
    );
    if (conv.length === 0) {
      res.status(404).json({ error: "Conversation not found." });
      return;
    }
  } else {
    conversationId = crypto.randomUUID();
    const title = question.length > 60 ? `${question.slice(0, 57)}...` : question;
    await pool.query(
      "INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)",
      [conversationId, userId, title]
    );
  }

  // Filter document IDs to those owned by this user
  let scopedDocIds: string[] = [];
  if (documentIds && documentIds.length > 0) {
    const [owned] = await pool.query<Array<RowDataPacket & { id: string }>>(
      "SELECT id FROM documents WHERE user_id = ? AND status = 'indexed' AND id IN (?)",
      [userId, documentIds]
    );
    scopedDocIds = owned.map((r) => r.id);
  } else {
    const [owned] = await pool.query<Array<RowDataPacket & { id: string }>>(
      "SELECT id FROM documents WHERE user_id = ? AND status = 'indexed'",
      [userId]
    );
    scopedDocIds = owned.map((r) => r.id);
  }

  // Load recent history before persisting the new user turn
  const [recentMsgs] = await pool.query<MessageRow[]>(
    `SELECT role, content FROM messages
     WHERE conversation_id = ?
     ORDER BY created_at DESC
     LIMIT 6`,
    [conversationId]
  );
  const history = recentMsgs.reverse().map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const userMsgId = crypto.randomUUID();
  await pool.query(
    "INSERT INTO messages (id, conversation_id, role, content) VALUES (?, ?, 'user', ?)",
    [userMsgId, conversationId, question]
  );

  // Prepare SSE headers
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent("meta", { conversationId, userMessageId: userMsgId });

  if (scopedDocIds.length === 0) {
    const noDocsText =
      "No indexed documents are selected yet. Upload a PDF, TXT, MD, or DOCX file on the left panel to start asking questions.";
    const assistantMsgId = crypto.randomUUID();
    await pool.query(
      "INSERT INTO messages (id, conversation_id, role, content) VALUES (?, ?, 'assistant', ?)",
      [assistantMsgId, conversationId, noDocsText]
    );
    sendEvent("citations", { citations: [], retrieval_meta: {}, model: model || "gemma3" });
    sendEvent("token", { text: noDocsText });
    sendEvent("done", { assistantMessageId: assistantMsgId, conversationId });
    res.end();
    return;
  }

  let fullAnswer = "";
  let citations: Citation[] = [];
  let retrievalMeta: RetrievalMeta = {};
  let usedModel: string | null = model || null;

  try {
    const upstream = await streamQueryFromAiService({
      question,
      document_ids: scopedDocIds,
      history,
      top_k: topK,
      model,
    });

    const reader = upstream.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() || "";

      for (const block of blocks) {
        if (!block.trim()) continue;
        let eventName = "message";
        let dataLine = "";
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            dataLine += line.slice(5).trim();
          }
        }
        if (!dataLine) continue;

        let parsedData: Record<string, unknown> = {};
        try {
          parsedData = JSON.parse(dataLine) as Record<string, unknown>;
        } catch {
          continue;
        }

        if (eventName === "citations") {
          citations = (parsedData.citations as Citation[]) || [];
          retrievalMeta = (parsedData.retrieval_meta as RetrievalMeta) || {};
          if (typeof parsedData.model === "string") usedModel = parsedData.model;
          sendEvent("citations", parsedData);
        } else if (eventName === "token") {
          const text = typeof parsedData.text === "string" ? parsedData.text : "";
          fullAnswer += text;
          sendEvent("token", { text });
        } else if (eventName === "error") {
          sendEvent("error", parsedData);
        } else if (eventName === "done") {
          if (typeof parsedData.model === "string") usedModel = parsedData.model;
        }
      }
    }

    const assistantMsgId = crypto.randomUUID();
    if (fullAnswer.trim()) {
      await pool.query(
        `INSERT INTO messages (id, conversation_id, role, content, model, retrieval_meta)
         VALUES (?, ?, 'assistant', ?, ?, ?)`,
        [
          assistantMsgId,
          conversationId,
          fullAnswer,
          usedModel,
          JSON.stringify(retrievalMeta),
        ]
      );

      for (const cit of citations) {
        await pool.query(
          `INSERT INTO message_citations
           (message_id, citation_index, chunk_id, document_id, source_file,
            page_number, score, excerpt, char_start, char_end)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            assistantMsgId,
            cit.index,
            cit.chunk_id,
            cit.document_id,
            cit.source_file,
            cit.page_number,
            cit.score,
            cit.excerpt,
            cit.char_start,
            cit.char_end,
          ]
        );
      }

      await pool.query(
        "UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [conversationId]
      );
    }

    sendEvent("done", {
      assistantMessageId: assistantMsgId,
      conversationId,
      model: usedModel,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Streaming query failed.";
    sendEvent("error", { message });
  } finally {
    res.end();
  }
});
