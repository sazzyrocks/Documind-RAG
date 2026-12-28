import re

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_HYPHEN_LINEBREAK_RE = re.compile(r"([A-Za-z0-9])-\n([a-z])")
_MULTI_SPACE_RE = re.compile(r"[ \t\f\v]+")
_MULTI_NEWLINE_RE = re.compile(r"\n{3,}")
_SINGLE_NEWLINE_RE = re.compile(r"(?<!\n)\n(?!\n)")
_BULLET_LINE_RE = re.compile(r"\n(?=[ \t]*(?:[-*•]|\d+[.)])[ \t]+)")


def normalize_text(raw_text: str) -> str:
    """Clean extraction artifacts while keeping paragraph and list structure."""
    if not raw_text:
        return ""

    # Standardize line endings and strip invisible control chars
    text = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\u00a0", " ")
    text = _CONTROL_CHARS_RE.sub("", text)

    # Fix words broken across PDF lines (e.g. "docu-\nment" -> "document")
    text = _HYPHEN_LINEBREAK_RE.sub(r"\1\2", text)

    # Collapse horizontal whitespace per line
    lines = [_MULTI_SPACE_RE.sub(" ", line).strip() for line in text.split("\n")]
    text = "\n".join(lines)

    # Collapse excessive blank lines into a single paragraph separator
    text = _MULTI_NEWLINE_RE.sub("\n\n", text)

    # Protect list/bullet line breaks and Markdown headings while joining soft PDF wraps
    protected_blocks: list[str] = []
    for paragraph in text.split("\n\n"):
        p = paragraph.strip()
        if not p:
            continue
        is_heading_or_list = (
            p.startswith("#")
            or p.startswith("```")
            or bool(_BULLET_LINE_RE.search("\n" + p))
        )
        if is_heading_or_list:
            protected_blocks.append(p)
        else:
            protected_blocks.append(_SINGLE_NEWLINE_RE.sub(" ", p))

    return "\n\n".join(protected_blocks).strip()
