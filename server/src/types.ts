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

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}
