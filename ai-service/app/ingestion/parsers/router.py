from collections.abc import Callable

from app.ingestion.parsers.docx_parser import parse_docx
from app.ingestion.parsers.pdf_parser import parse_pdf
from app.ingestion.parsers.text_parser import parse_text
from app.models.document import ParsedPage

ParserFn = Callable[[bytes], list[ParsedPage]]

PARSER_REGISTRY: dict[str, ParserFn] = {
    "txt": parse_text,
    "md": parse_text,
    "pdf": parse_pdf,
    "docx": parse_docx,
}


def parse_by_type(file_type: str, content: bytes) -> list[ParsedPage]:
    parser = PARSER_REGISTRY.get(file_type.lower())
    if parser is None:
        raise ValueError(
            f"No parser registered for file type '{file_type}'. "
            f"Supported: {sorted(PARSER_REGISTRY)}"
        )
    return parser(content)
