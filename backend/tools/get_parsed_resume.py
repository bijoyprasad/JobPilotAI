"""
get_parsed_resume: the resume step of the Auto Fill flow.

Cache rule (decision 3):
- lookup by resume id first, then by SHA-256 of the file bytes;
- a record is valid only if its parser_version equals config.PARSER_VERSION;
- on a hit we never send the file bytes and never call the LLM.
"""

from __future__ import annotations

import base64
import time
from typing import Any, Awaitable, Callable

from backend import config
from backend.resume.resume_parser import parse_resume_text
from backend.resume.text_extractor import extract_text_async
from backend.tools.remote import RemoteToolExecutor

# notify(text) sends a status message to the side panel.
Notify = Callable[[str], Awaitable[None]]


async def get_parsed_resume(
    executor: RemoteToolExecutor,
    notify: Notify,
    resume_id: str,
    force_reparse: bool = False,
) -> dict[str, Any]:
    """Return the parsed resume JSON for resume_id (cache hit or fresh parse)."""
    started = time.monotonic()

    # The lookup always runs: on force_reparse we still need the file + hash.
    lookup = await executor.call(
        "lookup_parsed_resume",
        {
            "resume_id": resume_id,
            "parser_version": config.PARSER_VERSION,
            "force_reparse": force_reparse,
        },
        timeout=config.RESUME_TOOL_TIMEOUT_SECONDS,
    )

    cached = lookup.get("parsed") if isinstance(lookup.get("parsed"), dict) else None
    if lookup.get("found") and cached and not force_reparse:
        await notify("Using saved resume data")
        print(
            f"[cache] hit resume_id={resume_id} "
            f"({time.monotonic() - started:.2f}s, no LLM call)"
        )
        return cached

    if lookup.get("found") and force_reparse:
        print(f"[cache] ignoring cached parse for resume_id={resume_id} (force_reparse)")

    file_b64 = lookup.get("file_base64")
    if not isinstance(file_b64, str) or not file_b64:
        raise RuntimeError(
            "resume_not_found: the resume file is missing. Select the resume again."
        )
    file_name = lookup.get("file_name") if isinstance(lookup.get("file_name"), str) else ""
    content_hash = (
        lookup.get("content_hash") if isinstance(lookup.get("content_hash"), str) else ""
    )
    if not content_hash:
        raise RuntimeError("server_error: the extension did not return content_hash")

    await notify("Parsing resume with AI...")

    try:
        file_bytes = base64.b64decode(file_b64, validate=True)
    except Exception as exc:
        raise RuntimeError(f"server_error: could not decode the resume file ({exc})") from exc

    text = await extract_text_async(file_bytes, file_name)
    parsed = await parse_resume_text(text)

    # A failed save must not lose a valid parse: report it and return the JSON.
    try:
        saved = await executor.call(
            "save_parsed_resume",
            {
                "resume_id": resume_id,
                "content_hash": content_hash,
                "parser_version": config.PARSER_VERSION,
                "model": config.OLLAMA_MODEL,
                "parsed": parsed,
            },
            timeout=config.RESUME_TOOL_TIMEOUT_SECONDS,
        )
        if saved.get("saved") is True:
            print(f"[cache] saved resume_id={resume_id} parser_version={config.PARSER_VERSION}")
        else:
            print(f"[warn] the extension could not store resume_id={resume_id}")
    except (RuntimeError, TimeoutError) as exc:
        print(f"[warn] could not save the parsed resume: {exc}")

    print(
        f"[done] resume_id={resume_id} parsed in {time.monotonic() - started:.1f}s "
        f"(model={config.OLLAMA_MODEL}, parser_version={config.PARSER_VERSION})"
    )
    return parsed