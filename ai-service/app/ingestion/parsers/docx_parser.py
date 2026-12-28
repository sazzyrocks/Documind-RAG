import io

from docx import Document

from app.models.document import ParsedPage


def parse_docx(content: bytes) -> list[ParsedPage]:
    """Parse DOCX paragraphs and tables into logical pages."""
    doc = Document(io.BytesIO(content))
    blocks: list[str] = []

    for para in doc.paragraphs:
        text = para.text.strip()
        if not text:
            continue
        style_name = (para.style.name or "").lower() if para.style else ""
        if "heading" in style_name:
            blocks.append(f"## {text}")
        else:
            blocks.append(text)

    for table in doc.tables:
        for row in table.rows:
            cells = [cell.text.strip().replace("\n", " ") for cell in row.cells]
            if any(cells):
                blocks.append(" | ".join(cells))

    combined = "\n\n".join(blocks).strip()
    if not combined:
        return []

    return [ParsedPage(page_number=1, text=combined)]
