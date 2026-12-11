"""
run_resume_parse: one parse_resume request (also used by start_autofill for now).

Parses one resume (cache -> extract text -> Ollama -> save) and prints the JSON.
Part 3 will add read_page + answering + filling around it.
"""

from __future__ import annotations

import json
import time
from typing import Any, Awaitable, Callable

from backend import config
from backend.protocol import (
    TYPE_DONE,
    TYPE_ERROR,
    TYPE_STATUS,
    make_done,
    make_message,
)
from backend.tools.get_parsed_resume import get_parsed_resume
from backend.tools.remote import RemoteToolExecutor

# send_json(payload) pushes one JSON message to the extension.
SendJson = Callable[[dict[str, Any]], Awaitable[None]]


async def _safe_send(send_json: SendJson, payload: dict[str, Any]) -> None:
    """Send JSON if the socket is still connected."""
    try:
        await send_json(payload)
    except Exception:
        pass


def _status_sender(send_json: SendJson) -> Callable[[str], Awaitable[None]]:
    async def notify(text: str) -> None:
        await _safe_send(send_json, make_message(TYPE_STATUS, message=text))

    return notify


async def run_resume_parse(
    send_json: SendJson,
    executor: RemoteToolExecutor,
    message: dict[str, Any],
) -> None:
    """Handle one parse_resume request (runs as its own asyncio task)."""
    request_id = message.get("request_id")
    resume_id = message.get("resume_id")
    force_reparse = message.get("force_reparse") is True
    started = time.monotonic()

    try:
        parsed = await get_parsed_resume(
            executor=executor,
            notify=_status_sender(send_json),
            resume_id=resume_id,
            force_reparse=force_reparse,
        )

        # The parsed JSON is printed locally, in the Python terminal only.
        print(json.dumps(parsed, indent=2, ensure_ascii=False))
        print(f"[parse] total {time.monotonic() - started:.1f}s")

        # Terminal message: the side panel shows "Resume ready" and closes the flow.
        await _safe_send(send_json, make_done(request_id))

    except TimeoutError as exc:
        # Executor timed out waiting for the browser's tool_result.
        await _send_error(send_json, "tool_timeout", str(exc), request_id)

    except RuntimeError as exc:
        # Our own errors are "code: message" (see text_extractor / ollama_client).
        text = str(exc)
        code, _, msg = text.partition(": ")
        await _send_error(send_json, code or "tool_error", msg or text, request_id)

    except Exception as exc:
        await _send_error(send_json, "server_error", str(exc), request_id)


async def _send_error(
    send_json: SendJson,
    code: str,
    message: str,
    request_id: Any,
) -> None:
    err = make_message(TYPE_ERROR, code=code, message=message, request_id=request_id)
    print(f"[error] {err}")
    await _safe_send(send_json, err)