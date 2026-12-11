"""
Auto Fill pipelines.

run_resume_parse: cache -> extract text -> Ollama -> save -> print JSON.
run_autofill:     read_page -> parsed resume -> LLM answers -> fill_form.

Both are started as their own asyncio task by main.py so the WebSocket receive
loop stays free to deliver tool_result messages.
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any, Awaitable, Callable

from backend import config
from backend.answers.answer_generator import build_answers
from backend.protocol import (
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


def _safe_resume_stem(name: str) -> str:
    """Turn an uploaded file name into a safe docs/<stem>.md name."""
    stem = name.strip().rsplit(".", 1)[0] if "." in name.strip() else name.strip()
    stem = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", stem).strip(" .")
    return stem[:120] or "resume"


def _write_resume_markdown(parsed: dict[str, Any], resume_name: Any) -> Path | None:
    """Write the parsed resume JSON to docs/<resume name>.md (overwrites)."""
    if not isinstance(resume_name, str) or not resume_name.strip():
        return None
    docs = Path(__file__).resolve().parents[2] / "docs"
    docs.mkdir(parents=True, exist_ok=True)
    path = docs / f"{_safe_resume_stem(resume_name)}.md"
    path.write_text(json.dumps(parsed, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path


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
        # Parse click only (Auto Fill never gets here): keep a copy in docs/.
        written = _write_resume_markdown(parsed, message.get("resume_name"))
        if written is not None:
            print(f"[parse] saved {written}")
        else:
            print("[parse] no resume_name in request; skipped docs copy")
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


async def run_autofill(
    send_json: SendJson,
    executor: RemoteToolExecutor,
    message: dict[str, Any],
) -> None:
    """Handle one start_autofill request: read -> resume -> answers -> fill."""
    request_id = message.get("request_id")
    resume_id = message.get("resume_id")
    started = time.monotonic()

    try:
        notify = _status_sender(send_json)

        await notify("Reading page...")
        page = await executor.call(
            "read_page",
            {},
            timeout=config.WS_TOOL_TIMEOUT_SECONDS,
        )
        fields = page.get("fields") if isinstance(page.get("fields"), list) else []
        if not fields:
            await _send_error(
                send_json,
                "no_fields",
                "No fillable fields found on this page.",
                request_id,
            )
            return

        # Auto Fill never parses: the side panel only starts it for a parsed
        # resume, so this is a cache hit. get_parsed_resume keeps that rule.
        parsed = await get_parsed_resume(
            executor=executor,
            notify=notify,
            resume_id=resume_id,
            force_reparse=False,
        )

        # Fill each answer batch as soon as it is ready, so the page updates
        # progressively instead of staying empty until the whole LLM run ends.
        report: dict[str, list[Any]] = {
            "filled": [],
            "low_confidence": [],
            "skipped": [],
            "failed": [],
        }
        first_batch = True

        async def fill_batch(batch: list[dict[str, Any]]) -> None:
            nonlocal first_batch
            if first_batch:
                await notify("Filling form...")
                first_batch = False
            part = await executor.call(
                "fill_form",
                {"answers": batch},
                timeout=config.FILL_TOOL_TIMEOUT_SECONDS,
            )
            for key in ("filled", "low_confidence", "skipped", "failed"):
                items = part.get(key)
                if isinstance(items, list):
                    report[key].extend(items)

        _answers, skipped = await build_answers(
            parsed,
            fields,
            notify,
            on_batch=fill_batch,
        )

        filled = [item for item in report["filled"] if isinstance(item, str)]
        low_confidence = [
            item for item in report["low_confidence"] if isinstance(item, str)
        ]
        failed = [item for item in report["failed"] if isinstance(item, dict)]
        skipped = skipped + [
            item for item in report["skipped"] if isinstance(item, dict)
        ]

        summary = {
            "filled": len(filled),
            "low_confidence": len(low_confidence),
            "skipped": len(skipped),
            "failed": len(failed),
        }

        # Field ids only: no values are ever logged.
        print(
            json.dumps(
                {
                    "summary": summary,
                    "low_confidence": low_confidence,
                    "skipped": skipped,
                    "failed": failed,
                },
                ensure_ascii=False,
            )
        )
        print(f"[autofill] total {time.monotonic() - started:.1f}s")

        done = make_done(request_id)
        done["summary"] = summary
        await _safe_send(send_json, done)

    except TimeoutError as exc:
        await _send_error(send_json, "tool_timeout", str(exc), request_id)

    except RuntimeError as exc:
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