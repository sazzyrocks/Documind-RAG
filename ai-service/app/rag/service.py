import json
import logging
from collections.abc import AsyncIterator
from typing import Any

from app.core.config import Settings
from app.ingestion.pipeline import ingest_document
from app.models.rag import (
    ChatTurn,
    Citation,
    ComponentHealth,
    HealthResponse,
    IngestResponse,
    QueryResponse,
    RetrievedChunk,
)
from app.rag.bm25_index import BM25Index
from app.rag.embeddings import EmbeddingProvider
from app.rag.hybrid_search import reciprocal_rank_fusion
from app.rag.llm_client import LLMError, OllamaClient
from app.rag.prompts import build_chat_messages, build_citations
from app.rag.reranker import Reranker
from app.rag.vector_store import QdrantVectorStore

logger = logging.getLogger(__name__)


def _sse_event(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


class RAGService:
    """End-to-end RAG orchestrator: ingest, hybrid search, rerank, cite, generate."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.embeddings = EmbeddingProvider(settings)
        self.vector_store = QdrantVectorStore(settings)
        self.bm25 = BM25Index()
        self.reranker = Reranker(settings)
        self.llm = OllamaClient(settings)

    def sync_bm25_from_store(self) -> int:
        try:
            chunks = self.vector_store.list_all_chunks()
            self.bm25.replace_all(chunks)
            logger.info("Synchronized BM25 index with %d chunks from Qdrant.", len(chunks))
            return len(chunks)
        except Exception as exc:
            logger.warning("Could not sync BM25 index on startup: %s", exc)
            return 0

    async def ingest(
        self,
        *,
        filename: str,
        content: bytes,
        document_id: str | None = None,
    ) -> IngestResponse:
        result = ingest_document(
            filename=filename,
            content=content,
            document_id=document_id,
            max_file_size_mb=self.settings.max_file_size_mb,
            chunk_size=self.settings.chunk_size_chars,
            chunk_overlap=self.settings.chunk_overlap_chars,
        )

        texts = [c.text for c in result.chunks]
        vectors = await self.embeddings.embed_texts(texts)

        # Ensure clean re-indexing if the same document_id is re-ingested
        self.vector_store.delete_document(result.document.document_id)
        self.bm25.remove_document(result.document.document_id)

        self.vector_store.upsert_chunks(result.chunks, vectors)
        self.bm25.add_chunks(result.chunks)

        return IngestResponse(
            document_id=result.document.document_id,
            filename=result.document.filename,
            file_type=result.document.file_type,
            content_hash=result.document.content_hash,
            page_count=len(result.document.pages),
            chunk_count=len(result.chunks),
            status="indexed",
        )

    def delete_document(self, document_id: str) -> None:
        self.vector_store.delete_document(document_id)
        self.bm25.remove_document(document_id)

    async def retrieve(
        self,
        question: str,
        document_ids: list[str] | None = None,
        top_k: int | None = None,
    ) -> tuple[list[RetrievedChunk], dict[str, Any]]:
        target_top_k = top_k or self.settings.final_top_k

        query_vector = await self.embeddings.embed_query(question)
        dense_hits = self.vector_store.search_dense(
            query_vector,
            top_k=self.settings.dense_top_k,
            document_ids=document_ids,
        )
        bm25_hits = self.bm25.search(
            question,
            top_k=self.settings.bm25_top_k,
            document_ids=document_ids,
        )

        fused = reciprocal_rank_fusion(
            dense_hits,
            bm25_hits,
            rrf_k=self.settings.rrf_k,
            top_k=max(target_top_k * 2, self.settings.dense_top_k),
        )
        reranked = self.reranker.rerank(question, fused, top_k=target_top_k)

        meta = {
            "dense_hits": len(dense_hits),
            "bm25_hits": len(bm25_hits),
            "fused_candidates": len(fused),
            "returned_chunks": len(reranked),
            "reranker_enabled": self.reranker.enabled,
            "embedding_model": self.settings.embedding_model,
            "embedding_provider": self.settings.embedding_provider,
        }
        return reranked, meta

    async def query(
        self,
        question: str,
        *,
        document_ids: list[str] | None = None,
        history: list[ChatTurn] | None = None,
        top_k: int | None = None,
        model: str | None = None,
    ) -> QueryResponse:
        target_model = model or self.settings.ollama_model
        chunks, retrieval_meta = await self.retrieve(
            question, document_ids=document_ids, top_k=top_k
        )

        if not chunks:
            return QueryResponse(
                answer=(
                    "I could not find any relevant excerpts in your uploaded documents. "
                    "Try uploading a document first or rephrasing your question."
                ),
                citations=[],
                model=target_model,
                retrieval_meta=retrieval_meta,
            )

        citations = build_citations(chunks)
        messages = build_chat_messages(question, chunks, history=history)
        answer = await self.llm.chat(messages, model=target_model)

        return QueryResponse(
            answer=answer,
            citations=citations,
            model=target_model,
            retrieval_meta=retrieval_meta,
        )

    async def query_stream(
        self,
        question: str,
        *,
        document_ids: list[str] | None = None,
        history: list[ChatTurn] | None = None,
        top_k: int | None = None,
        model: str | None = None,
    ) -> AsyncIterator[str]:
        target_model = model or self.settings.ollama_model
        try:
            chunks, retrieval_meta = await self.retrieve(
                question, document_ids=document_ids, top_k=top_k
            )
            citations: list[Citation] = build_citations(chunks)

            # Send citations and retrieval telemetry immediately before streaming tokens
            yield _sse_event(
                "citations",
                {
                    "citations": [c.model_dump() for c in citations],
                    "retrieval_meta": retrieval_meta,
                    "model": target_model,
                },
            )

            if not chunks:
                yield _sse_event(
                    "token",
                    {
                        "text": (
                            "I could not find any relevant excerpts in your uploaded documents. "
                            "Upload a document or select different files and try again."
                        )
                    },
                )
                yield _sse_event("done", {"model": target_model})
                return

            messages = build_chat_messages(question, chunks, history=history)
            async for token in self.llm.stream_chat(messages, model=target_model):
                yield _sse_event("token", {"text": token})

            yield _sse_event("done", {"model": target_model})
        except LLMError as exc:
            yield _sse_event("error", {"message": str(exc)})
        except Exception as exc:
            logger.exception("Unhandled error during streaming query")
            yield _sse_event("error", {"message": str(exc)})

    async def health(self) -> HealthResponse:
        qdrant_ok, qdrant_detail = self.vector_store.health()
        ollama_ok, ollama_detail = await self.llm.health()
        components = {
            "qdrant": ComponentHealth(ok=qdrant_ok, detail=qdrant_detail),
            "ollama": ComponentHealth(ok=ollama_ok, detail=ollama_detail),
            "bm25": ComponentHealth(ok=True, detail=f"{len(self.bm25)} indexed chunks"),
            "embeddings": ComponentHealth(
                ok=True,
                detail=f"{self.settings.embedding_provider}:{self.settings.embedding_model}",
            ),
        }
        overall = "ok" if qdrant_ok and ollama_ok else "degraded"
        return HealthResponse(
            status=overall,
            service=self.settings.app_name,
            components=components,
        )
