import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.models.document import Chunk
from app.models.rag import RetrievedChunk
from app.rag.bm25_index import BM25Index
from app.rag.hybrid_search import reciprocal_rank_fusion
from app.rag.prompts import build_chat_messages, build_citations
from app.rag.service import RAGService


def _make_chunk(cid: str, doc_id: str, page: int, text: str) -> Chunk:
    return Chunk(
        chunk_id=cid,
        document_id=doc_id,
        source_file=f"{doc_id}.txt",
        page_number=page,
        chunk_index=0,
        text=text,
        char_start=0,
        char_end=len(text),
        token_estimate=max(1, len(text) // 4),
    )


def test_bm25_index_search_filter_and_delete():
    index = BM25Index()
    c1 = _make_chunk("c1", "doc-a", 1, "Qdrant stores dense vector embeddings for semantic search.")
    c2 = _make_chunk("c2", "doc-b", 1, "MySQL stores relational user data and chat history.")
    index.add_chunks([c1, c2])
    assert len(index) == 2

    hits = index.search("vector embeddings semantic", top_k=5)
    assert len(hits) == 1
    assert hits[0].chunk_id == "c1"
    assert hits[0].bm25_rank == 1

    filtered = index.search("stores", top_k=5, document_ids=["doc-b"])
    assert len(filtered) == 1
    assert filtered[0].document_id == "doc-b"

    index.remove_document("doc-a")
    assert len(index) == 1
    assert index.search("Qdrant", top_k=5) == []


def test_reciprocal_rank_fusion_merges_and_boosts_overlap():
    dense = [
        RetrievedChunk(
            chunk_id="c1",
            document_id="d1",
            source_file="a.pdf",
            page_number=1,
            chunk_index=0,
            text="alpha",
            score=0.9,
        ),
        RetrievedChunk(
            chunk_id="c2",
            document_id="d1",
            source_file="a.pdf",
            page_number=2,
            chunk_index=1,
            text="beta",
            score=0.8,
        ),
    ]
    bm25 = [
        RetrievedChunk(
            chunk_id="c2",
            document_id="d1",
            source_file="a.pdf",
            page_number=2,
            chunk_index=1,
            text="beta",
            score=4.5,
        ),
        RetrievedChunk(
            chunk_id="c3",
            document_id="d1",
            source_file="a.pdf",
            page_number=3,
            chunk_index=2,
            text="gamma",
            score=3.1,
        ),
    ]
    fused = reciprocal_rank_fusion(dense, bm25, rrf_k=60, top_k=3)
    assert fused[0].chunk_id == "c2"  # ranked in both lists -> highest RRF score
    assert fused[0].dense_rank == 2
    assert fused[0].bm25_rank == 1
    assert fused[1].chunk_id == "c1"
    assert fused[2].chunk_id == "c3"


def test_prompts_and_citations_include_provenance():
    chunk = RetrievedChunk(
        chunk_id="c1",
        document_id="d1",
        source_file="architecture.pdf",
        page_number=4,
        chunk_index=2,
        text="Reciprocal Rank Fusion combines dense and lexical rankings.",
        char_start=10,
        char_end=68,
        score=0.032,
    )
    citations = build_citations([chunk])
    assert citations[0].index == 1
    assert citations[0].source_file == "architecture.pdf"
    assert citations[0].page_number == 4

    messages = build_chat_messages("How does fusion work?", [chunk])
    assert messages[0]["role"] == "system"
    assert "[1] Source: architecture.pdf | Page: 4" in messages[1]["content"]


@pytest.mark.asyncio
async def test_rag_service_ingest_retrieve_and_delete_offline():
    settings = Settings(
        qdrant_mode="memory",
        embedding_provider="local-hash",
        embedding_dim=128,
        reranker_enabled=False,
    )
    service = RAGService(settings)

    async def fake_chat(messages, model=None):
        return "Hybrid search merges dense vectors and BM25 [1]."

    service.llm.chat = fake_chat

    ingested = await service.ingest(
        filename="rag_notes.md",
        content=b"# Hybrid RAG\nHybrid search merges dense vector embeddings with BM25 keyword search.",
        document_id="doc-rag-1",
    )
    assert ingested.chunk_count == 1
    assert len(service.bm25) == 1

    response = await service.query("How does hybrid search work?")
    assert "[1]" in response.answer
    assert len(response.citations) == 1
    assert response.citations[0].source_file == "rag_notes.md"

    service.delete_document("doc-rag-1")
    assert len(service.bm25) == 0


def test_api_endpoints_with_offline_rag_service():
    settings = Settings(
        qdrant_mode="memory",
        embedding_provider="local-hash",
        embedding_dim=128,
        reranker_enabled=False,
    )
    app = create_app()
    service = RAGService(settings)

    async def fake_chat(messages, model=None):
        return "DocuMind runs locally with Ollama [1]."

    async def fake_ollama_health():
        return True, "mocked ok"

    service.llm.chat = fake_chat
    service.llm.health = fake_ollama_health

    with TestClient(app) as client:
        app.state.rag_service = service

        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        ingest = client.post(
            "/ingest",
            files={"file": ("overview.txt", b"DocuMind runs locally using Ollama and Gemma 3.", "text/plain")},
            data={"document_id": "ov-1"},
        )
        assert ingest.status_code == 200
        assert ingest.json()["chunk_count"] == 1

        query = client.post("/query", json={"question": "How does DocuMind run?"})
        assert query.status_code == 200
        body = query.json()
        assert "[1]" in body["answer"]
        assert body["citations"][0]["document_id"] == "ov-1"

        deleted = client.delete("/documents/ov-1")
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True
