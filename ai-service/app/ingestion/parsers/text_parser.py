from app.models.document import ParsedPage

def parse_text(content: bytes)->list[ParsedPage]:
    text=content.decode("utf-8-sig",errors="replace").strip()
    if not text:
        return []

    return [ParsedPage(page_number=1,text=text)]