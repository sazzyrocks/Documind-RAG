from app.models.rag import RetrievedChunk


def reciprocal_rank_fusion(
    dense_results: list[RetrievedChunk],
    bm25_results: list[RetrievedChunk],
    *,
    rrf_k: int = 60,
    top_k: int = 12,
    dense_weight: float = 1.0,
    bm25_weight: float = 1.0,
) -> list[RetrievedChunk]:
    """Merge dense semantic and BM25 lexical rankings using Reciprocal Rank Fusion (RRF).

    Score(d) = sum_r (weight_r / (rrf_k + rank_r(d)))
    """
    fused_scores: dict[str, float] = {}
    items_by_id: dict[str, RetrievedChunk] = {}

    for rank, item in enumerate(dense_results, start=1):
        fused_scores[item.chunk_id] = fused_scores.get(item.chunk_id, 0.0) + (
            dense_weight / (rrf_k + rank)
        )
        items_by_id[item.chunk_id] = item.model_copy(update={"dense_rank": rank})

    for rank, item in enumerate(bm25_results, start=1):
        fused_scores[item.chunk_id] = fused_scores.get(item.chunk_id, 0.0) + (
            bm25_weight / (rrf_k + rank)
        )
        if item.chunk_id in items_by_id:
            items_by_id[item.chunk_id] = items_by_id[item.chunk_id].model_copy(
                update={"bm25_rank": rank}
            )
        else:
            items_by_id[item.chunk_id] = item.model_copy(update={"bm25_rank": rank})

    ranked = sorted(
        items_by_id.values(),
        key=lambda chunk: fused_scores[chunk.chunk_id],
        reverse=True,
    )

    results: list[RetrievedChunk] = []
    for chunk in ranked[:top_k]:
        results.append(chunk.model_copy(update={"score": round(fused_scores[chunk.chunk_id], 6)}))
    return results
