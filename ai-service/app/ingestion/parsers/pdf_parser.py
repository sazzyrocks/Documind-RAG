import pymupdf

from app.models.document import ParsedPage

MAX_PDF_PAGES = 500


def parse_pdf(content: bytes) -> list[ParsedPage]:
    pages: list[ParsedPage] = []

    with pymupdf.open(stream=content, filetype="pdf") as doc:
        if len(doc) > MAX_PDF_PAGES:
            raise ValueError(f"PDF has too many pages ({len(doc)}). Max allowed is {MAX_PDF_PAGES}.")
        for index, page in enumerate(doc):
            text = page.get_text("text").strip()
            if not text:
                continue

            pages.append(
                ParsedPage(
                    page_number=index + 1,
                    text=text,
                )
            )

    return pages
