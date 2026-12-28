export interface User {
  id: string;
  name: string;
  email: string;
}

export interface DocumentItem {
  id: string;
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

export interface ConversationItem {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface Citation {
  index: number;
  chunk_id: string;
  document_id: string;
  source_file: string;
  page_number: number;
  score: number;
  excerpt: string;
  char_start: number;
  char_end: number;
}

export interface RetrievalMeta {
  dense_hits?: number;
  bm25_hits?: number;
  fused_candidates?: number;
  returned_chunks?: number;
  reranker_enabled?: boolean;
  embedding_model?: string;
  embedding_provider?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string | null;
  retrievalMeta?: RetrievalMeta | null;
  citations: Citation[];
  created_at?: string;
  streaming?: boolean;
}

export interface HealthResponse {
  status: "ok" | "degraded" | string;
  service: string;
  components: Record<string, { ok: boolean; detail: string }>;
}
