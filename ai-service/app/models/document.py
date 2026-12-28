from typing import Any
from pydantic import BaseModel, Field

class ParsedPage(BaseModel):
    page_number: int
    text: str
    metadata: dict[str,Any]=Field(default_factory=dict)


class ParsedDocument(BaseModel):
    document_id: str
    filename: str
    file_type: str
    content_hash: str
    pages: list[ParsedPage]

class Chunk(BaseModel):
    chunk_id: str
    document_id: str
    source_file: str
    page_number: int
    chunk_index: int
    text: str
    char_start: int
    char_end: int
    token_estimate: int
    metadata: dict[str, Any] = Field(default_factory=dict)