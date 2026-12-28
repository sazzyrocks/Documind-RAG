import hashlib
import logging
import math
import re
from collections.abc import Sequence

import httpx

from app.core.config import Settings

logger = logging.getLogger(__name__)
_TOKEN_RE = re.compile(r"[A-Za-z0-9_]+")


class EmbeddingError(RuntimeError):
    pass


class EmbeddingProvider:
    """Unified embedding interface supporting Ollama (bge-m3), HuggingFace (BAAI/bge-m3), and local-hash."""

    def __init__(self, settings: Settings) -> None:
        self.provider = settings.embedding_provider
        self.model = settings.embedding_model
        self.dim = settings.embedding_dim
        self.batch_size = settings.embedding_batch_size
        self.ollama_base_url = settings.ollama_base_url.rstrip("/")
        self.timeout = settings.ollama_timeout_seconds
        self._hf_model = None

    async def embed_texts(self, texts: Sequence[str]) -> list[list[float]]:
        if not texts:
            return []

        if self.provider == "local-hash":
            return [self._hash_embed(t) for t in texts]

        if self.provider == "huggingface":
            return self._hf_embed(list(texts))

        if self.provider == "ollama":
            return await self._ollama_embed(list(texts))

        raise EmbeddingError(f"Unsupported embedding provider: {self.provider}")

    async def embed_query(self, query: str) -> list[float]:
        vectors = await self.embed_texts([query])
        return vectors[0]

    async def _ollama_embed(self, texts: list[str]) -> list[list[float]]:
        all_vectors: list[list[float]] = []
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            for i in range(0, len(texts), self.batch_size):
                batch = texts[i : i + self.batch_size]
                resp = await client.post(
                    f"{self.ollama_base_url}/api/embed",
                    json={"model": self.model, "input": batch},
                )
                if resp.status_code == 404:
                    # Fallback for older Ollama versions supporting only /api/embeddings
                    for item in batch:
                        legacy = await client.post(
                            f"{self.ollama_base_url}/api/embeddings",
                            json={"model": self.model, "prompt": item},
                        )
                        if legacy.status_code >= 400:
                            raise EmbeddingError(
                                f"Ollama embedding failed ({legacy.status_code}): {legacy.text}"
                            )
                        vec = legacy.json().get("embedding")
                        if not vec:
                            raise EmbeddingError("Ollama returned an empty embedding vector.")
                        all_vectors.append(vec)
                    continue

                if resp.status_code >= 400:
                    raise EmbeddingError(
                        f"Ollama /api/embed failed ({resp.status_code}): {resp.text}. "
                        f"Ensure Ollama is running and run: ollama pull {self.model}"
                    )
                data = resp.json()
                vectors = data.get("embeddings")
                if not vectors or len(vectors) != len(batch):
                    raise EmbeddingError("Ollama returned unexpected embeddings payload.")
                all_vectors.extend(vectors)
        return all_vectors

    def _hf_embed(self, texts: list[str]) -> list[list[float]]:
        if self._hf_model is None:
            try:
                from sentence_transformers import SentenceTransformer  # type: ignore[import-not-found]
            except ImportError as exc:
                raise EmbeddingError(
                    "sentence-transformers is not installed. "
                    "Install optional ML deps via: pip install -r requirements-ml.txt"
                ) from exc
            logger.info("Loading HuggingFace embedding model: %s", self.model)
            self._hf_model = SentenceTransformer(self.model)
        vectors = self._hf_model.encode(
            texts,
            batch_size=self.batch_size,
            normalize_embeddings=True,
            show_progress_bar=False,
        )
        return [v.tolist() for v in vectors]

    def _hash_embed(self, text: str) -> list[float]:
        """Deterministic feature-hashing vector strictly for offline demos/tests."""
        vec = [0.0] * self.dim
        tokens = _TOKEN_RE.findall(text.lower())
        if not tokens:
            return vec
        for token in tokens:
            digest = hashlib.sha256(token.encode("utf-8")).digest()
            idx = int.from_bytes(digest[:4], "little") % self.dim
            sign = 1.0 if digest[4] % 2 == 0 else -1.0
            vec[idx] += sign
        norm = math.sqrt(sum(v * v for v in vec)) or 1.0
        return [v / norm for v in vec]
