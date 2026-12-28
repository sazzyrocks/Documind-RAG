import logging
from pathlib import Path
from typing import Any

from qdrant_client import QdrantClient
from qdrant_client.models import (
    Distance,
    FieldCondition,
    Filter,
    MatchAny,
    MatchValue,
    PayloadSchemaType,
    PointStruct,
    VectorParams,
)

from app.core.config import Settings
from app.models.document import Chunk
from app.models.rag import RetrievedChunk

logger = logging.getLogger(__name__)


class QdrantVectorStore:
    """Wrapper over Qdrant supporting remote (Docker), local disk, and in-memory modes."""

    def __init__(self, settings: Settings) -> None:
        self.collection_name = settings.qdrant_collection
        self.vector_size = settings.embedding_dim
        self.mode = settings.qdrant_mode

        if self.mode == "memory":
            self.client = QdrantClient(":memory:")
        elif self.mode == "local":
            Path(settings.qdrant_local_path).mkdir(parents=True, exist_ok=True)
            self.client = QdrantClient(path=settings.qdrant_local_path)
        else:
            api_key = settings.qdrant_api_key or None
            self.client = QdrantClient(url=settings.qdrant_url, api_key=api_key, timeout=15)

        self._collection_ready = False

    def ensure_collection(self, vector_size: int | None = None) -> None:
        target_size = vector_size or self.vector_size
        if self._collection_ready and target_size == self.vector_size:
            return

        exists = self.client.collection_exists(self.collection_name)
        if not exists:
            logger.info(
                "Creating Qdrant collection '%s' (dim=%d, distance=COSINE)",
                self.collection_name,
                target_size,
            )
            self.client.create_collection(
                collection_name=self.collection_name,
                vectors_config=VectorParams(size=target_size, distance=Distance.COSINE),
            )
            if self.mode == "remote":
                self.client.create_payload_index(
                    collection_name=self.collection_name,
                    field_name="document_id",
                    field_schema=PayloadSchemaType.KEYWORD,
                )
        self.vector_size = target_size
        self._collection_ready = True

    def upsert_chunks(self, chunks: list[Chunk], embeddings: list[list[float]]) -> None:
        if not chunks:
            return
        if len(chunks) != len(embeddings):
            raise ValueError("chunks and embeddings length mismatch.")

        self.ensure_collection(vector_size=len(embeddings[0]))
        points = [
            PointStruct(
                id=chunk.chunk_id,
                vector=vector,
                payload={
                    "chunk_id": chunk.chunk_id,
                    "document_id": chunk.document_id,
                    "source_file": chunk.source_file,
                    "page_number": chunk.page_number,
                    "chunk_index": chunk.chunk_index,
                    "text": chunk.text,
                    "char_start": chunk.char_start,
                    "char_end": chunk.char_end,
                    "token_estimate": chunk.token_estimate,
                    "metadata": chunk.metadata,
                },
            )
            for chunk, vector in zip(chunks, embeddings)
        ]
        self.client.upsert(collection_name=self.collection_name, points=points, wait=True)

    def delete_document(self, document_id: str) -> None:
        if not self.client.collection_exists(self.collection_name):
            return
        self.client.delete(
            collection_name=self.collection_name,
            points_selector=Filter(
                must=[
                    FieldCondition(
                        key="document_id",
                        match=MatchValue(value=document_id),
                    )
                ]
            ),
            wait=True,
        )

    def search_dense(
        self,
        query_vector: list[float],
        top_k: int = 12,
        document_ids: list[str] | None = None,
    ) -> list[RetrievedChunk]:
        if document_ids is not None and len(document_ids) == 0:
            return []
        if not self.client.collection_exists(self.collection_name):
            return []

        query_filter: Filter | None = None
        if document_ids:
            query_filter = Filter(
                must=[
                    FieldCondition(
                        key="document_id",
                        match=MatchAny(any=document_ids),
                    )
                ]
            )

        response = self.client.query_points(
            collection_name=self.collection_name,
            query=query_vector,
            query_filter=query_filter,
            limit=top_k,
            with_payload=True,
        )
        results: list[RetrievedChunk] = []
        for rank, point in enumerate(response.points, start=1):
            payload: dict[str, Any] = point.payload or {}
            results.append(
                RetrievedChunk(
                    chunk_id=str(payload.get("chunk_id", point.id)),
                    document_id=str(payload.get("document_id", "")),
                    source_file=str(payload.get("source_file", "")),
                    page_number=int(payload.get("page_number", 1)),
                    chunk_index=int(payload.get("chunk_index", 0)),
                    text=str(payload.get("text", "")),
                    char_start=int(payload.get("char_start", 0)),
                    char_end=int(payload.get("char_end", 0)),
                    score=float(point.score),
                    dense_rank=rank,
                    metadata=dict(payload.get("metadata") or {}),
                )
            )
        return results

    def list_all_chunks(self, batch_size: int = 256) -> list[Chunk]:
        if not self.client.collection_exists(self.collection_name):
            return []
        chunks: list[Chunk] = []
        offset = None
        while True:
            records, offset = self.client.scroll(
                collection_name=self.collection_name,
                limit=batch_size,
                offset=offset,
                with_payload=True,
                with_vectors=False,
            )
            for rec in records:
                payload = rec.payload or {}
                chunks.append(
                    Chunk(
                        chunk_id=str(payload.get("chunk_id", rec.id)),
                        document_id=str(payload.get("document_id", "")),
                        source_file=str(payload.get("source_file", "")),
                        page_number=int(payload.get("page_number", 1)),
                        chunk_index=int(payload.get("chunk_index", 0)),
                        text=str(payload.get("text", "")),
                        char_start=int(payload.get("char_start", 0)),
                        char_end=int(payload.get("char_end", 0)),
                        token_estimate=int(payload.get("token_estimate", 0)),
                        metadata=dict(payload.get("metadata") or {}),
                    )
                )
            if offset is None:
                break
        return chunks

    def health(self) -> tuple[bool, str]:
        try:
            cols = self.client.get_collections()
            return True, f"{self.mode} mode ({len(cols.collections)} collections)"
        except Exception as exc:
            return False, str(exc)
