import math
import re
from collections import Counter
from threading import Lock

from app.models.document import Chunk
from app.models.rag import RetrievedChunk

_WORD_RE = re.compile(r"[A-Za-z0-9_]+")
_STOPWORDS = {
    "a",
    "an",
    "and",
    "are",
    "as",
    "at",
    "be",
    "by",
    "for",
    "from",
    "in",
    "is",
    "it",
    "of",
    "on",
    "or",
    "that",
    "the",
    "this",
    "to",
    "was",
    "were",
    "with",
}


def tokenize(text: str) -> list[str]:
    return [t for t in _WORD_RE.findall(text.lower()) if t not in _STOPWORDS]


class BM25Index:
    """Thread-safe lexical Lucene-style BM25 index mirroring chunks stored in Qdrant.

    Uses log(1 + (N - df + 0.5) / (df + 0.5)) so IDF stays strictly positive even
    on small corpora (e.g., 1-2 uploaded chunks) where raw Okapi IDF collapses to 0.
    """

    def __init__(self, k1: float = 1.5, b: float = 0.75) -> None:
        self.k1 = k1
        self.b = b
        self._lock = Lock()
        self._chunks: list[Chunk] = []
        self._term_freqs: list[Counter[str]] = []
        self._doc_lens: list[int] = []
        self._doc_freqs: Counter[str] = Counter()
        self._avgdl: float = 0.0

    def _rebuild_stats_unlocked(self) -> None:
        self._doc_freqs = Counter()
        for tf in self._term_freqs:
            for term in tf:
                self._doc_freqs[term] += 1
        total_len = sum(self._doc_lens)
        self._avgdl = (total_len / len(self._chunks)) if self._chunks else 0.0

    def replace_all(self, chunks: list[Chunk]) -> None:
        with self._lock:
            self._chunks = list(chunks)
            self._term_freqs = []
            self._doc_lens = []
            for chunk in self._chunks:
                tokens = tokenize(chunk.text)
                self._term_freqs.append(Counter(tokens))
                self._doc_lens.append(len(tokens))
            self._rebuild_stats_unlocked()

    def add_chunks(self, chunks: list[Chunk]) -> None:
        if not chunks:
            return
        with self._lock:
            existing_ids = {c.chunk_id for c in self._chunks}
            for chunk in chunks:
                if chunk.chunk_id in existing_ids:
                    continue
                tokens = tokenize(chunk.text)
                self._chunks.append(chunk)
                self._term_freqs.append(Counter(tokens))
                self._doc_lens.append(len(tokens))
            self._rebuild_stats_unlocked()

    def remove_document(self, document_id: str) -> None:
        with self._lock:
            kept_chunks: list[Chunk] = []
            kept_tfs: list[Counter[str]] = []
            kept_lens: list[int] = []
            for chunk, tf, dlen in zip(self._chunks, self._term_freqs, self._doc_lens):
                if chunk.document_id != document_id:
                    kept_chunks.append(chunk)
                    kept_tfs.append(tf)
                    kept_lens.append(dlen)
            self._chunks = kept_chunks
            self._term_freqs = kept_tfs
            self._doc_lens = kept_lens
            self._rebuild_stats_unlocked()

    def search(
        self,
        query: str,
        top_k: int = 12,
        document_ids: list[str] | None = None,
    ) -> list[RetrievedChunk]:
        if document_ids is not None and len(document_ids) == 0:
            return []
        query_tokens = tokenize(query)
        if not query_tokens:
            return []

        allowed_ids = set(document_ids) if document_ids else None

        with self._lock:
            n_docs = len(self._chunks)
            if n_docs == 0 or self._avgdl == 0.0:
                return []

            scored_items: list[tuple[float, Chunk]] = []
            for chunk, tf, dlen in zip(self._chunks, self._term_freqs, self._doc_lens):
                if allowed_ids is not None and chunk.document_id not in allowed_ids:
                    continue
                if dlen == 0:
                    continue

                score = 0.0
                for term in query_tokens:
                    freq = tf.get(term, 0)
                    if freq == 0:
                        continue
                    df = self._doc_freqs.get(term, 0)
                    idf = math.log(1.0 + (n_docs - df + 0.5) / (df + 0.5))
                    denom = freq + self.k1 * (1.0 - self.b + self.b * (dlen / self._avgdl))
                    score += idf * ((freq * (self.k1 + 1.0)) / denom)

                if score > 0.0:
                    scored_items.append((score, chunk))

        scored_items.sort(key=lambda item: item[0], reverse=True)
        results: list[RetrievedChunk] = []
        for rank, (score, chunk) in enumerate(scored_items[:top_k], start=1):
            results.append(
                RetrievedChunk(
                    chunk_id=chunk.chunk_id,
                    document_id=chunk.document_id,
                    source_file=chunk.source_file,
                    page_number=chunk.page_number,
                    chunk_index=chunk.chunk_index,
                    text=chunk.text,
                    char_start=chunk.char_start,
                    char_end=chunk.char_end,
                    score=score,
                    bm25_rank=rank,
                    metadata=dict(chunk.metadata),
                )
            )
        return results

    def __len__(self) -> int:
        with self._lock:
            return len(self._chunks)
