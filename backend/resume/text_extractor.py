"""
Extract plain text from a resume file (PDF or DOCX).

Errors are RuntimeError with the same "code: message" convention the browser
tools already use, so the pipeline can forward them to the side panel unchanged.
"""

from __future__ import annotations

import asyncio
import io
from pathlib import Path

from backend import config


def extract_text(file_bytes: bytes, file_name: str) -> str:
    """Synchronous extraction. Call it through extract_text_async()."""
    ext = Path(file_name).suffix.lower().lstrip(".")
    if ext == "pdf":
        text = _pdf_text(file_bytes)
    elif ext == "docx":
        text = _docx_text(file_bytes)
    elif ext == "doc":
        raise RuntimeError(
            "unsupported_file_type: .doc is not supported. "
            "Save the file as .docx or PDF and upload it again."
        )
    else:
        raise RuntimeError(
            f"unsupported_file_type: {ext or 'unknown'} files are not supported. "
            "Use PDF or DOCX."
        )

    text = text.strip()
    if len(text) < config.MIN_TEXT_CHARS:
        raise RuntimeError(
            f"no_text_found: only {len(text)} characters of text were extracted. "
            "A scanned or image-only file has no text layer."
        )
    return text


async def extract_text_async(file_bytes: bytes, file_name: str) -> str:
    """Run the blocking PDF/DOCX work in a thread so the WebSocket loop stays free."""
    return await asyncio.to_thread(extract_text, file_bytes, file_name)


def _pdf_text(file_bytes: bytes) -> str:
    from pypdf import PdfReader  # imported lazily: only needed for PDFs

    try:
        reader = PdfReader(io.BytesIO(file_bytes))
        pages = [(page.extract_text() or "") for page in reader.pages]
    except Exception as exc:
        raise RuntimeError(f"text_extraction_failed: could not read the PDF ({exc})") from exc
    return "\n".join(pages)


def _docx_text(file_bytes: bytes) -> str:
    from docx import Document  # imported lazily: only needed for DOCX

    try:
        document = Document(io.BytesIO(file_bytes))
        parts = [paragraph.text for paragraph in document.paragraphs]
        # Resumes often put content in tables (two-column layouts).
        for table in document.tables:
            for row in table.rows:
                for cell in row.cells:
                    parts.append(cell.text)
    except Exception as exc:
        raise RuntimeError(f"text_extraction_failed: could not read the DOCX ({exc})") from exc
    return "\n".join(part for part in parts if part and part.strip())

    