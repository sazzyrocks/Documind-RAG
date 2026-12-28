import { config } from "../config.js";

export interface IngestResult {
  document_id: string;
  filename: string;
  file_type: string;
  content_hash: string;
  page_count: number;
  chunk_count: number;
  status: string;
}

function internalHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (config.aiServiceInternalKey) {
    headers["X-Internal-API-Key"] = config.aiServiceInternalKey;
  }
  return headers;
}

export async function ingestToAiService(params: {
  documentId: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<IngestResult> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(params.buffer)], { type: params.mimeType });
  form.append("file", blob, params.filename);
  form.append("document_id", params.documentId);

  const response = await fetch(`${config.aiServiceUrl}/ingest`, {
    method: "POST",
    headers: internalHeaders(),
    body: form,
  });

  if (!response.ok) {
    const text = await response.text();
    let detail = text;
    try {
      const json = JSON.parse(text) as { detail?: string };
      if (json.detail) detail = json.detail;
    } catch {
      // keep raw text
    }
    throw new Error(detail || `AI service ingest failed (${response.status})`);
  }

  return (await response.json()) as IngestResult;
}

export async function deleteFromAiService(documentId: string): Promise<void> {
  const response = await fetch(`${config.aiServiceUrl}/documents/${encodeURIComponent(documentId)}`, {
    method: "DELETE",
    headers: internalHeaders(),
  });
  if (!response.ok) {
    throw new Error(`AI service delete failed (${response.status})`);
  }
}

export async function streamQueryFromAiService(payload: {
  question: string;
  document_ids?: string[];
  history?: Array<{ role: string; content: string }>;
  top_k?: number;
  model?: string;
}): Promise<globalThis.Response> {
  const response = await fetch(`${config.aiServiceUrl}/query/stream`, {
    method: "POST",
    headers: internalHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!response.ok || !response.body) {
    const text = await response.text();
    throw new Error(text || `AI service stream failed (${response.status})`);
  }
  return response;
}

export async function checkAiServiceHealth(): Promise<{
  ok: boolean;
  status: string;
  components?: Record<string, { ok: boolean; detail: string }>;
  detail?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(`${config.aiServiceUrl}/health`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) {
      return { ok: false, status: "unreachable", detail: `HTTP ${response.status}` };
    }
    const data = (await response.json()) as {
      status: string;
      components: Record<string, { ok: boolean; detail: string }>;
    };
    return { ok: data.status === "ok", status: data.status, components: data.components };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, status: "unreachable", detail: message };
  }
}
