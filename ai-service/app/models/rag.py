from typing import Any

from pydantic import BaseModel, Field


class RetrievedChunk(BaseModel):
    chunk_id: str
    document_id: str
    source_file: str
    page_number: int
    chunk_index: int
    text: str
    char_start: int = 0
    char_end: int = 0
    score: float
    dense_rank: int | None = None
    bm25_rank: int | None = None
    rerank_score: float | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class Citation(BaseModel):
    index: int
    chunk_id: str
    document_id: str
    source_file: str
    page_number: int
    score: float
    excerpt: str
    char_start: int = 0
    char_end: int = 0


class IngestResponse(BaseModel):
    document_id: str
    filename: str
    file_type: str
    content_hash: str
    page_count: int
    chunk_count: int
    status: str = "indexed"


class ChatTurn(BaseModel):
    role: str
    content: str


class QueryRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    document_ids: list[str] | None = None
    history: list[ChatTurn] = Field(default_factory=list)
    top_k: int | None = Field(default=None, ge=1, le=20)
    model: str | None = None


class QueryResponse(BaseModel):
    answer: str
    citations: list[Citation]
    model: str
    retrieval_meta: dict[str, Any] = Field(default_factory=dict)


class DeleteDocumentResponse(BaseModel):
    document_id: str
    deleted: bool = True


class ComponentHealth(BaseModel):
    ok: bool
    detail: str


class HealthResponse(BaseModel):
    status: str
    service: str
    components: dict[str, ComponentHealth]
