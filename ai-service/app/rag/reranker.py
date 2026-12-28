import logging

from app.core.config import Settings
from app.models.rag import RetrievedChunk

logger = logging.getLogger(__name__)


class Reranker:
    """Optional Cross-Encoder reranker (e.g. BAAI/bge-reranker-v2-m3) with RRF pass-through."""

    def __init__(self, settings: Settings) -> None:
        self.enabled = settings.reranker_enabled
        self.model_name = settings.reranker_model
        self._model = None
        self._load_failed = False

    def _ensure_model(self) -> None:
        if self._model is not None or self._load_failed or not self.enabled:
            return
        try:
            from sentence_transformers import CrossEncoder  # type: ignore[import-not-found]

            logger.info("Loading reranker model: %s", self.model_name)
            self._model = CrossEncoder(self.model_name)
        except Exception as exc:
            logger.warning(
                "Reranker disabled because model '%s' failed to load: %s",
                self.model_name,
                exc,
            )
            self._load_failed = True

    def rerank(
        self,
        query: str,
        candidates: list[RetrievedChunk],
        top_k: int,
    ) -> list[RetrievedChunk]:
        if not candidates:
            return []

        if not self.enabled or len(candidates) <= 1:
            return candidates[:top_k]

        self._ensure_model()
        if self._model is None:
            return candidates[:top_k]

        pairs = [(query, c.text) for c in candidates]
        scores = self._model.predict(pairs)
        reranked: list[RetrievedChunk] = [
            c.model_copy(update={"rerank_score": float(s), "score": float(s)})
            for c, s in zip(candidates, scores)
        ]
        reranked.sort(key=lambda item: item.score, reverse=True)
        return reranked[:top_k]
