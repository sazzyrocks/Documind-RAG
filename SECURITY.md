# Security & RAG Hardening

This document tracks the implemented security controls across **DocuMind AI** and the remaining items required before deploying beyond localhost.

## Implemented Controls

### RAG & LLM Security (OWASP LLM Top 10)
- **Indirect Prompt Injection Defense (`LLM01`):** Retrieved chunks are isolated inside `<untrusted_sources>...</untrusted_sources>` delimiters in `ai-service/app/rag/prompts.py`. Embedded delimiter-spoofing tags are neutralized, filenames are stripped of newlines/control characters, and the system prompt explicitly treats retrieved text strictly as passive data.
- **Multi-Tenant Retrieval Isolation:** The Node backend scopes every query to `documents` owned by the authenticated `user_id`. Both Qdrant (`search_dense`) and BM25 (`search`) short-circuit to `[]` whenever `document_ids` is an empty list so an empty scope can never match cross-tenant chunks.
- **Grounding & Citation Provenance:** Every answer enforces inline `[n]` citations at low temperature (`0.15`) and exposes exact page numbers and excerpts in the Sources inspector.
- **Input & Resource Bounds (`LLM04` / `LLM10`):** Questions are bounded to `4,000` chars, `top_k` is clamped to `1..20`, PDF ingestion caps at `500` pages, Ollama calls time out at `120s`, and chat/upload/auth routes are rate-limited.

### Ingestion & File Upload Security
- **Allowlist + Magic Bytes:** Only `.pdf`, `.txt`, `.md`, and `.docx` are accepted, with `%PDF-` and `PK\x03\x04` binary header verification.
- **ZIP-Bomb Protection:** DOCX archives are rejected if they exceed `500` entries or `50 MB` uncompressed.
- **Filename Sanitization:** Directory traversal segments (`../`, `..\`) and control characters are stripped before storage, forwarding, and prompt assembly.
- **SHA-256 Deduplication:** Enforced per user in MySQL (`UNIQUE (user_id, content_hash)`).

### Application & API Security
- **Authentication:** `bcryptjs` password hashing (cost 10) + signed JWT bearer tokens; production startup fails fast if `JWT_SECRET` is weak or still set to a placeholder.
- **SQL Injection & XSS:** Parameterized `mysql2` prepared queries everywhere; `react-markdown` renders without `rehype-raw` so raw HTML inside documents or LLM output cannot execute.
- **HTTP Hardening:** `x-powered-by` disabled, security headers (`nosniff`, `DENY`, `no-referrer`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-origin`), explicit CORS allowlist, and sliding-window rate limiters.
- **Service-to-Service Auth Hook:** Optional `X-Internal-API-Key` validation between `server` and `ai-service`.
- **Secrets Hygiene:** `.env` files, uploads, local vector storage, and `.hallmark/` artifacts are excluded via `.gitignore`.

## Remaining Production Checklist (Before Public Hosting)
1. **Set strong secrets** for `JWT_SECRET`, `INTERNAL_API_KEY`, `MYSQL_ROOT_PASSWORD`, and `MYSQL_PASSWORD` (do not use `.env.example` defaults).
2. **Keep `ai-service` (`:8000`), `qdrant` (`:6333`), and `mysql` (`:3306`/`3307`) private** on an internal Docker network — remove host `ports:` bindings in production.
3. **Terminate TLS (HTTPS)** via a reverse proxy (Caddy/Nginx/Traefik) and enable MySQL TLS (`MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL=false`).
4. **Move JWTs from Web Storage to `HttpOnly; Secure; SameSite=Strict` cookies** to reduce XSS token-theft exposure.
5. **Add distributed rate limiting** (e.g., Redis) if running multiple `server` replicas.
6. **Add an automated RAG red-team evaluation harness** (`eval/`) testing prompt-injection resilience, citation faithfulness, and Recall@K / MRR.
7. **Upgrade `multer` from `1.x` to `2.x`** to pick up upstream vulnerability fixes.
