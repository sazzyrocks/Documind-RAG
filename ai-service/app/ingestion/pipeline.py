import uuid
from dataclasses import dataclass

from app.ingestion.chunker import chunk_pages
from app.ingestion.normalizer import normalize_text
from app.ingestion.parsers.router import parse_by_type
from app.ingestion.validator import compute_sha256, sanitize_filename, validate_file
from app.models.document import Chunk, ParsedDocument, ParsedPage


@dataclass(frozen=True)
class IngestionResult:
    document: ParsedDocument
    chunks: list[Chunk]


def ingest_document(
    *,
    filename: str,
    content: bytes,
    document_id: str | None = None,
    max_file_size_mb: int = 20,
    chunk_size: int = 1600,
    chunk_overlap: int = 240,
) -> IngestionResult:
    """Run the full pure-Python ingestion pipeline: validate -> parse -> normalize -> chunk."""
    safe_filename = sanitize_filename(filename)
    file_type = validate_file(safe_filename, content, max_file_size_mb=max_file_size_mb)
    content_hash = compute_sha256(content)
    doc_id = document_id or str(uuid.uuid4())

    raw_pages = parse_by_type(file_type, content)
    normalized_pages: list[ParsedPage] = []
    for page in raw_pages:
        cleaned = normalize_text(page.text)
        if not cleaned:
            continue
        normalized_pages.append(
            ParsedPage(
                page_number=page.page_number,
                text=cleaned,
                metadata=dict(page.metadata),
            )
        )

    if not normalized_pages:
        raise ValueError("No extractable text found in document.")

    parsed_doc = ParsedDocument(
        document_id=doc_id,
        filename=safe_filename,
        file_type=file_type,
        content_hash=content_hash,
        pages=normalized_pages,
    )

    chunks = chunk_pages(
        normalized_pages,
        document_id=doc_id,
        source_file=safe_filename,
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
    )

    if not chunks:
        raise ValueError("Document produced zero chunks after normalization.")

    return IngestionResult(document=parsed_doc, chunks=chunks)
