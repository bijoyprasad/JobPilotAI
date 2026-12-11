"""
Parse a local resume file with Ollama, without the browser.

Usage:
  .venv/bin/python backend/scripts/test_parse.py /path/to/resume.pdf

Use it to tune the prompt: it runs exactly the same extraction + LLM code the
server uses, then prints the JSON.
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

# Allow "from backend..." imports when running this file directly.
ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.resume.resume_parser import parse_resume_text
from backend.resume.text_extractor import extract_text_async


async def run(path: Path) -> None:
    file_bytes = path.read_bytes()
    print(f"file: {path.name} ({len(file_bytes)} bytes)")

    text = await extract_text_async(file_bytes, path.name)
    print(f"extracted: {len(text)} characters")

    parsed = await parse_resume_text(text)

    # JSON leaves Python here, to your terminal only.
    print(json.dumps(parsed, indent=2, ensure_ascii=False))


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: .venv/bin/python backend/scripts/test_parse.py <resume.pdf|resume.docx>")
        return 2

    path = Path(sys.argv[1]).expanduser()
    if not path.is_file():
        print(f"error: file not found: {path}")
        return 2

    try:
        asyncio.run(run(path))
    except RuntimeError as exc:
        # Errors already carry "code: message" (unsupported_file_type, ...).
        print(f"error: {exc}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
