# DocuMind AI

Advanced local-first RAG platform for intelligent document ingestion, hybrid retrieval, semantic search, reranking, and evidence-based AI question answering with inline citations.

## Architecture

```mermaid
flowchart LR
    FE[React + TypeScript<br/>frontend :5173] --> NODE[Node.js + Express<br/>server :3001]
    NODE --> MYSQL[(MySQL 8.4<br/>Users, Docs, Chats, Citations)]
    NODE -->|REST + SSE Proxy| AI[Python + FastAPI<br/>ai-service :8000]
    AI --> QDRANT[(Qdrant<br/>Dense Vectors)]
    AI --> BM25[Lucene-style BM25<br/>Lexical Index]
    AI --> OLLAMA[Ollama<br/>bge-m3 + Gemma 3]
```

## RAG Pipeline

```text
Document (PDF / DOCX / TXT / MD)
  → Validator (size, extension, magic bytes, SHA-256 hash)
  → Strategy Parser Router (PyMuPDF / python-docx / UTF-8)
  → Text Normalizer (de-hyphenation, line-wrap repair, control-char stripping)
  → Recursive Structural Chunker (overlap + page/char provenance + deterministic UUIDv5 IDs)
  → BGE-M3 Embeddings (1024-dim)
  → Dual Indexing (Qdrant cosine vector store + BM25 lexical index)
  → Hybrid Search (Dense + BM25 fused via Reciprocal Rank Fusion)
  → Optional Cross-Encoder Reranking (BAAI/bge-reranker-v2-m3)
  → Grounded Prompt Assembly + Ollama Gemma 3 Streaming
  → Inline Clickable Citations ([1], [2]) + Sources & Evidence Inspector
```

## Project Structure

```text
DocuMind-AI/
├── ai-service/        # Python + FastAPI RAG engine, ingestion, Qdrant, BM25, Ollama, pytest
├── server/            # Node.js + Express + TypeScript core API (Auth, MySQL, Upload, SSE proxy)
├── frontend/          # React + TypeScript + Vite UI with inline citations inspector
├── docker-compose.yml # Full stack: MySQL, Qdrant, ai-service, server, frontend
└── .env.example
```

## Quick Start (Recommended: Docker + Local Ollama)

### 1. Pull local models in Ollama
```bash
ollama serve
ollama pull bge-m3
ollama pull gemma3
```

### 2. Configure environment & launch stack
```bash
cp .env.example .env
docker compose up --build
```

Open:
- **Frontend:** http://localhost:5173
- **Core Backend API:** http://localhost:3001/api/health
- **AI / RAG Service:** http://localhost:8000/health (docs at `/docs`)
- **Qdrant Dashboard:** http://localhost:6333/dashboard

---

## Running Services Individually (Local Dev)

### 1. Infrastructure only (MySQL + Qdrant)
```bash
docker compose up -d mysql qdrant
```

### 2. Python AI Service (`ai-service/`)
```powershell
cd ai-service
copy .env.example .env
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
# Optional HuggingFace BGE-M3 / reranker stack:
# pip install -r requirements-ml.txt
uvicorn app.main:app --reload --port 8000
```

Run tests:
```powershell
pytest -v
```

### 3. Node.js Core Backend (`server/`)
```powershell
cd server
copy .env.example .env
npm install
npm run dev
```

### 4. React Frontend (`frontend/`)
```powershell
cd frontend
npm install
npm run dev
```

---

## Key Features & Engineering Highlights
- **Content-Hash Deduplication:** SHA-256 hashing prevents duplicate indexing in both `ai-service` and MySQL (`UNIQUE (user_id, content_hash)`).
- **Magic-Byte Validation:** Rejects spoofed `.pdf` / `.docx` extensions before parsing.
- **Deterministic Chunk IDs:** UUIDv5 derived from `(document_id, page_number, chunk_index)` guarantees idempotent Qdrant upserts.
- **Hybrid Retrieval with RRF:** Combines BGE-M3 dense cosine search with a custom Lucene-style BM25 index (handles small corpora cleanly without IDF collapse).
- **End-to-End Streaming Citations:** Citations and retrieval telemetry (`dense_hits`, `bm25_hits`, `returned_chunks`) stream over SSE before the first LLM token so the Sources panel lights up immediately.
- **Document Scoping:** Filter queries to specific uploaded documents in the sidebar; enforced server-side per authenticated user.
- **Accessible Light/Dark UI:** Respects system `color-scheme` with manual override, keyboard navigation, and clickable inline citation badges.
