import math
import uuid

from app.models.document import Chunk, ParsedPage

DEFAULT_SEPARATORS = ("\n\n", "\n", ". ", "? ", "! ", "; ", " ", "")
_CHUNK_NAMESPACE = uuid.UUID("7f3b5b2a-3a41-4c2d-9f0e-8b6a2c4d9e10")


def estimate_tokens(text: str) -> int:
    """Fast heuristic (~4 chars/token for English) without tokenizer overhead."""
    if not text:
        return 0
    return max(1, math.ceil(len(text) / 4))


def _make_chunk_id(document_id: str, page_number: int, chunk_index: int) -> str:
    # Deterministic UUIDv5 so Qdrant point IDs are valid UUIDs and re-ingestion is idempotent
    return str(uuid.uuid5(_CHUNK_NAMESPACE, f"{document_id}:{page_number}:{chunk_index}"))


def _recursive_split(
    text: str,
    chunk_size: int,
    separators: tuple[str, ...] = DEFAULT_SEPARATORS,
) -> list[str]:
    text = text.strip()
    if not text:
        return []
    if len(text) <= chunk_size:
        return [text]

    sep = separators[0]
    rest_seps = separators[1:]

    if sep == "":
        return [text[i : i + chunk_size] for i in range(0, len(text), chunk_size)]

    if sep not in text:
        if rest_seps:
            return _recursive_split(text, chunk_size, rest_seps)
        return [text[i : i + chunk_size] for i in range(0, len(text), chunk_size)]

    parts = text.split(sep)
    # Re-attach punctuation separators so sentences stay readable
    keep_sep = sep in (". ", "? ", "! ", "; ")
    pieces: list[str] = []
    for idx, part in enumerate(parts):
        candidate = part.strip()
        if not candidate:
            continue
        if keep_sep and idx < len(parts) - 1:
            candidate = candidate + sep.rstrip()
        pieces.append(candidate)

    merged: list[str] = []
    current = ""
    joiner = "\n\n" if sep == "\n\n" else ("\n" if sep == "\n" else " ")

    for piece in pieces:
        if len(piece) > chunk_size:
            if current:
                merged.append(current)
                current = ""
            if rest_seps:
                merged.extend(_recursive_split(piece, chunk_size, rest_seps))
            else:
                merged.extend(piece[i : i + chunk_size] for i in range(0, len(piece), chunk_size))
            continue

        if not current:
            current = piece
        elif len(current) + len(joiner) + len(piece) <= chunk_size:
            current = f"{current}{joiner}{piece}"
        else:
            merged.append(current)
            current = piece

    if current:
        merged.append(current)

    return merged


def _apply_overlap(segments: list[str], chunk_overlap: int, max_size: int) -> list[str]:
    if chunk_overlap <= 0 or len(segments) <= 1:
        return segments

    overlapped: list[str] = [segments[0]]
    for prev, curr in zip(segments, segments[1:]):
        tail = prev[-chunk_overlap:].lstrip()
        # Snap overlap forward to a word boundary when possible
        space_pos = tail.find(" ")
        if 0 < space_pos < len(tail) - 1:
            tail = tail[space_pos + 1 :]
        combined = f"{tail} {curr}".strip() if tail else curr
        if len(combined) > max_size + chunk_overlap:
            combined = curr
        overlapped.append(combined)
    return overlapped


def chunk_pages(
    pages: list[ParsedPage],
    *,
    document_id: str,
    source_file: str,
    chunk_size: int = 1600,
    chunk_overlap: int = 240,
) -> list[Chunk]:
    if chunk_size < 100:
        raise ValueError("chunk_size must be at least 100 characters.")
    if chunk_overlap < 0 or chunk_overlap >= chunk_size:
        raise ValueError("chunk_overlap must be >= 0 and smaller than chunk_size.")

    chunks: list[Chunk] = []
    global_index = 0

    for page in pages:
        page_text = page.text.strip()
        if not page_text:
            continue

        raw_segments = _recursive_split(page_text, chunk_size)
        final_segments = _apply_overlap(raw_segments, chunk_overlap, chunk_size)

        search_cursor = 0
        for seg, raw_seg in zip(final_segments, raw_segments):
            pos = page_text.find(raw_seg, search_cursor)
            if pos == -1:
                pos = page_text.find(raw_seg[:40], max(0, search_cursor - chunk_overlap))
            if pos == -1:
                pos = search_cursor
            char_start = pos
            char_end = min(len(page_text), pos + len(raw_seg))
            search_cursor = char_end

            chunks.append(
                Chunk(
                    chunk_id=_make_chunk_id(document_id, page.page_number, global_index),
                    document_id=document_id,
                    source_file=source_file,
                    page_number=page.page_number,
                    chunk_index=global_index,
                    text=seg,
                    char_start=char_start,
                    char_end=char_end,
                    token_estimate=estimate_tokens(seg),
                    metadata=dict(page.metadata),
                )
            )
            global_index += 1

    return chunks
