import io

import pymupdf
import pytest
from docx import Document

from app.ingestion.chunker import chunk_pages, estimate_tokens
from app.ingestion.normalizer import normalize_text
from app.ingestion.parsers.docx_parser import parse_docx
from app.ingestion.parsers.pdf_parser import parse_pdf
from app.ingestion.parsers.router import parse_by_type
from app.ingestion.parsers.text_parser import parse_text
from app.ingestion.pipeline import ingest_document
from app.ingestion.validator import compute_sha256, validate_file
from app.models.document import ParsedPage


def _make_pdf_bytes(texts: list[str]) -> bytes:
    doc = pymupdf.open()
    for text in texts:
        page = doc.new_page()
        page.insert_text((72, 72), text)
    return doc.tobytes()


def _make_docx_bytes(paragraphs: list[str]) -> bytes:
    doc = Document()
    doc.add_heading("Project Overview", level=1)
    for para in paragraphs:
        doc.add_paragraph(para)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def test_validate_file_accepts_supported_types():
    assert validate_file("notes.TXT", b"hello") == "txt"
    assert validate_file("readme.md", b"# Title") == "md"
    assert validate_file("report.pdf", _make_pdf_bytes(["page 1"])) == "pdf"
    assert validate_file("spec.docx", _make_docx_bytes(["body"])) == "docx"


def test_validate_file_rejects_bad_inputs():
    with pytest.raises(ValueError, match="empty"):
        validate_file("empty.txt", b"")

    with pytest.raises(ValueError, match="Unsupported"):
        validate_file("malware.exe", b"MZ...")

    with pytest.raises(ValueError, match="valid PDF"):
        validate_file("fake.pdf", b"not actually a pdf")

    with pytest.raises(ValueError, match="too large"):
        validate_file("huge.txt", b"a" * (2 * 1024 * 1024), max_file_size_mb=1)


def test_sha256_is_deterministic_and_sensitive():
    h1 = compute_sha256(b"documind")
    h2 = compute_sha256(b"documind")
    h3 = compute_sha256(b"documind!")
    assert h1 == h2
    assert h1 != h3
    assert len(h1) == 64


def test_parsers_and_router():
    txt_pages = parse_text(b"\xef\xbb\xbf  Hello world  ")
    assert len(txt_pages) == 1
    assert txt_pages[0].text == "Hello world"

    pdf_pages = parse_pdf(_make_pdf_bytes(["Page one text", "", "Page three text"]))
    assert [p.page_number for p in pdf_pages] == [1, 3]
    assert "Page one text" in pdf_pages[0].text

    docx_pages = parse_docx(_make_docx_bytes(["Docx body sentence."]))
    assert len(docx_pages) == 1
    assert "## Project Overview" in docx_pages[0].text
    assert "Docx body sentence." in docx_pages[0].text

    routed = parse_by_type("md", b"# Heading\nContent")
    assert len(routed) == 1


def test_normalizer_cleans_pdf_artifacts():
    raw = "Intro-\nduction\r\nline two\n\n\n\n- bullet one\n- bullet two\x00"
    cleaned = normalize_text(raw)
    assert "Introduction line two" in cleaned
    assert "- bullet one\n- bullet two" in cleaned
    assert "\x00" not in cleaned
    assert "\n\n\n" not in cleaned


def test_recursive_chunker_preserves_provenance_and_overlap():
    paragraph = "DocuMind uses hybrid search combining dense vectors and BM25 lexical matching. "
    long_text = (paragraph * 30).strip()
    pages = [ParsedPage(page_number=2, text=long_text)]

    chunks = chunk_pages(
        pages,
        document_id="doc-123",
        source_file="rag.pdf",
        chunk_size=300,
        chunk_overlap=50,
    )
    assert len(chunks) > 2
    assert all(c.document_id == "doc-123" for c in chunks)
    assert all(c.source_file == "rag.pdf" for c in chunks)
    assert all(c.page_number == 2 for c in chunks)
    assert [c.chunk_index for c in chunks] == list(range(len(chunks)))
    assert all(c.char_end > c.char_start for c in chunks)
    assert all(c.token_estimate == estimate_tokens(c.text) for c in chunks)
    # Deterministic UUIDv5 chunk IDs on re-chunking
    chunks_again = chunk_pages(
        pages,
        document_id="doc-123",
        source_file="rag.pdf",
        chunk_size=300,
        chunk_overlap=50,
    )
    assert [c.chunk_id for c in chunks] == [c.chunk_id for c in chunks_again]


def test_full_ingestion_pipeline():
    pdf = _make_pdf_bytes(["First page content about embeddings.", "Second page about reranking."])
    result = ingest_document(filename="guide.pdf", content=pdf, document_id="guide-1")
    assert result.document.document_id == "guide-1"
    assert len(result.document.pages) == 2
    assert len(result.chunks) == 2
    assert result.chunks[0].page_number == 1
    assert result.chunks[1].page_number == 2
