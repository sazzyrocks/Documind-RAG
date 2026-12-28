from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "DocuMind AI Service"
    app_env: str = "development"
    log_level: str = "INFO"

    # Internal shared secret between Node server and FastAPI AI service (optional in dev)
    internal_api_key: str = ""

    # Ingestion / chunking defaults
    max_file_size_mb: int = 20
    chunk_size_chars: int = 1600
    chunk_overlap_chars: int = 240

    # Vector store (Qdrant)
    qdrant_mode: Literal["remote", "local", "memory"] = "remote"
    qdrant_url: str = "http://localhost:6333"
    qdrant_api_key: str = ""
    qdrant_local_path: str = "./data/qdrant"
    qdrant_collection: str = "documind_chunks"

    # Embeddings (BGE-M3 produces 1024-dim vectors)
    embedding_provider: Literal["ollama", "huggingface", "local-hash"] = "ollama"
    embedding_model: str = "bge-m3"
    embedding_dim: int = 1024
    embedding_batch_size: int = 16

    # Reranking
    reranker_enabled: bool = False
    reranker_model: str = "BAAI/bge-reranker-v2-m3"

    # Retrieval tuning
    dense_top_k: int = 12
    bm25_top_k: int = 12
    final_top_k: int = 6
    rrf_k: int = 60

    # Local LLM (Ollama + Gemma 3)
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "gemma3"
    ollama_timeout_seconds: float = 120.0
    ollama_temperature: float = 0.15

    # CORS (primarily Node server calls this, but direct local dev works too)
    cors_origins: str = "http://localhost:3001,http://localhost:5173"


@lru_cache
def get_settings() -> Settings:
    return Settings()
