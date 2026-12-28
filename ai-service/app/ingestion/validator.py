import hashlib
import io
import re
import zipfile
from pathlib import Path

ALLOWED_EXTENSIONS = {".pdf", ".txt", ".md", ".docx"}
DEFAULT_MAX_FILE_SIZE_MB = 20
MAX_DOCX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
MAX_DOCX_ENTRIES = 500

PDF_MAGIC_BYTES = b"%PDF-"
ZIP_MAGIC_BYTES = b"PK\x03\x04"

_UNSAFE_FILENAME_CHARS_RE = re.compile(r"[\x00-\x1f\x7f<>:\"|?*]+")


def compute_sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def sanitize_filename(filename: str) -> str:
    """Strip directory traversal segments and control chars from uploaded filenames."""
    base = Path(filename.replace("\\", "/")).name
    cleaned = _UNSAFE_FILENAME_CHARS_RE.sub("_", base).strip().strip(".")
    if not cleaned:
        return "document"
    return cleaned[:200]


def _check_docx_archive_safety(content: bytes) -> None:
    """Reject malformed or zip-bomb DOCX archives before parsing."""
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            infos = archive.infolist()
            if len(infos) > MAX_DOCX_ENTRIES:
                raise ValueError("DOCX archive contains too many entries.")
            total_uncompressed = sum(info.file_size for info in infos)
            if total_uncompressed > MAX_DOCX_UNCOMPRESSED_BYTES:
                raise ValueError("DOCX archive expands beyond the allowed safety limit.")
    except zipfile.BadZipFile as exc:
        raise ValueError("File content is not a valid DOCX archive.") from exc


def validate_file(
    filename: str,
    content: bytes,
    max_file_size_mb: int = DEFAULT_MAX_FILE_SIZE_MB,
) -> str:
    if not filename or not filename.strip():
        raise ValueError("Filename is required.")

    if not content:
        raise ValueError("File is empty.")

    max_bytes = max_file_size_mb * 1024 * 1024
    if len(content) > max_bytes:
        raise ValueError(f"File too large. Max size allowed is {max_file_size_mb} MB.")

    safe_name = sanitize_filename(filename)
    extension = Path(safe_name).suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        raise ValueError(
            f"Unsupported file type '{extension}'. Allowed: {sorted(ALLOWED_EXTENSIONS)}"
        )

    # Verify binary magic bytes to prevent spoofed file extensions
    if extension == ".pdf" and not content.lstrip()[:16].startswith(PDF_MAGIC_BYTES):
        raise ValueError("File content does not match a valid PDF header.")
    if extension == ".docx":
        if not content.startswith(ZIP_MAGIC_BYTES):
            raise ValueError("File content does not match a valid DOCX archive header.")
        _check_docx_archive_safety(content)

    return extension.lstrip(".")
