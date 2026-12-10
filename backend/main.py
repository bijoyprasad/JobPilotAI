"""
Local JobPilot AI backend (Part 1 vertical slice).

What this server does:
- GET /health  -> {"status":"ok"}
- WS  /ws      -> accepts only chrome-extension:// origins, then:
    1. receives {"type":"start_autofill", ...}
    2. sends    {"type":"tool_call","name":"read_page", ...}
    3. waits for {"type":"tool_result", ...} from the extension
    4. prints the page JSON to the terminal

Local only: binds to 127.0.0.1. No cloud APIs, no telemetry.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any
from urllib.request import urlopen

from fastapi import FastAPI, WebSocket, WebSocketDisconnect

from backend import config
from backend.protocol import (
    TYPE_ERROR,
    TYPE_START_AUTOFILL,
    TYPE_STATUS,
    TYPE_TOOL_RESULT,
    make_message,
    validate_client_message,
)
from backend.tools.registry import get_tool
from backend.tools.remote import RemoteToolExecutor

app = FastAPI(title="JobPilot AI Backend", version="0.1.0")


@app.get("/health")
async def health() -> dict[str, str]:
    # Simple JSON health check (used by curl / manual verification).
    return {"status": "ok"}


@app.get("/ollama/status")
async def ollama_status() -> dict[str, Any]:
    """Check whether the local Ollama server is reachable.

    The side panel calls this to show connected/disconnected status.
    We check Ollama directly on localhost and report the configured model name.
    """
    def _check() -> bool:
        try:
            # Ollama's local API; a 200 response means the server is reachable.
            with urlopen("http://localhost:11434/api/tags", timeout=2) as response:
                return 200 <= getattr(response, "status", 200) < 300
        except Exception:
            return False

    # Run the blocking HTTP call in a thread so the async server stays responsive.
    connected = await asyncio.to_thread(_check)
    return {"connected": connected, "model": config.OLLAMA_MODEL}


def _origin_allowed(origin: str | None) -> bool:
    """Allow only Chrome extension origins (security check)."""
    if not origin:
        return False
    if not origin.startswith(config.ALLOWED_ORIGIN_PREFIX):
        return False
    # Optional exact lock to one extension id (empty = allow any extension).
    if config.EXTENSION_ID:
        return origin == f"chrome-extension://{config.EXTENSION_ID}"
    return True


async def _safe_send_json(websocket: WebSocket, payload: dict[str, Any]) -> None:
    """Send JSON if the socket is still connected."""
    try:
        await websocket.send_json(payload)
    except Exception:
        # Socket may already be closed; nothing useful to do.
        pass


async def _handle_start_autofill(
    websocket: WebSocket,
    executor: RemoteToolExecutor,
    message: dict[str, Any],
) -> None:
    """Handle one start_autofill request (runs as its own asyncio task)."""
    # request_id is a protocol key (validated earlier). We read it for logs/errors.
    request_id = message.get("request_id")

    try:
        # Tell the side panel what we're doing.
        await websocket.send_json(make_message(TYPE_STATUS, message="Reading page..."))

        # Confirm tool exists in our registry (clear error if misnamed).
        get_tool("read_page")

        # Ask the browser to run read_page. This SENDS a tool_call JSON and then
        # AWAITS the matching tool_result Future (resolved by the receive loop).
        result = await executor.call(
            "read_page",
            {},
            timeout=config.WS_TOOL_TIMEOUT_SECONDS,
        )

        # result is plain JSON (dict) returned by the extension.
        # Print the full JSON to the terminal so the developer can see it.
        print("\n=== read_page result ===")
        print(json.dumps(result, indent=2, ensure_ascii=False))

        # Compute a simple summary. We only read top-level keys for logging;
        # the field objects themselves remain opaque/free-form JSON.
        page = result.get("page") if isinstance(result.get("page"), dict) else {}
        url = page.get("url") if isinstance(page.get("url"), str) else ""
        fields = result.get("fields") if isinstance(result.get("fields"), list) else []
        print(f"read_page: {len(fields)} fields from {url}")
        print("=== end read_page result ===\n")

        await websocket.send_json(
            make_message(TYPE_STATUS, message=f"Page read: {len(fields)} fields")
        )

    except TimeoutError as exc:
        # Executor timed out waiting for the browser's tool_result.
        err = make_message(
            TYPE_ERROR,
            code="tool_timeout",
            message=str(exc),
            request_id=request_id,
        )
        print(f"[error] {err}")
        await _safe_send_json(websocket, err)

    except RuntimeError as exc:
        # Browser reported a tool failure (ok:false). Message is "code: text".
        text = str(exc)
        code, _, msg = text.partition(": ")
        err = make_message(
            TYPE_ERROR,
            code=code or "tool_error",
            message=msg or text,
            request_id=request_id,
        )
        print(f"[error] {err}")
        await _safe_send_json(websocket, err)

    except Exception as exc:
        # Unexpected server-side error.
        err = make_message(
            TYPE_ERROR,
            code="server_error",
            message=str(exc),
            request_id=request_id,
        )
        print(f"[error] {err}")
        await _safe_send_json(websocket, err)


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    # SECURITY: reject non-extension origins before accepting.
    origin = websocket.headers.get("origin")
    if not _origin_allowed(origin):
        print(f"[ws] rejected connection from origin={origin!r}")
        # Close without accepting. 1008 = policy violation.
        await websocket.close(code=1008)
        return

    await websocket.accept()
    print(f"[ws] connected origin={origin!r}")

    # The executor sends tool_call messages through this websocket.
    executor = RemoteToolExecutor(
        send_json=websocket.send_json,
        default_timeout=config.WS_TOOL_TIMEOUT_SECONDS,
    )

    # Keep references to background tasks so we can cancel them on disconnect.
    tasks: set[asyncio.Task[None]] = set()

    try:
        while True:
            # Receive one JSON message from the extension.
            # This loop must KEEP RUNNING even while a tool call is pending,
            # because the tool_result will arrive as another message here.
            data = await websocket.receive_json()

            # Basic protocol validation (type + required protocol keys only).
            try:
                message = validate_client_message(data)
            except ValueError as exc:
                err = make_message(TYPE_ERROR, code="bad_message", message=str(exc))
                print(f"[ws] bad message: {exc}")
                await _safe_send_json(websocket, err)
                continue

            msg_type = message["type"]

            if msg_type == TYPE_TOOL_RESULT:
                # This is the browser answering a tool_call.
                # resolve() completes the matching Future so executor.call() can return.
                matched = executor.resolve(message)
                if not matched:
                    print(f"[ws] tool_result for unknown call_id={message.get('call_id')!r}")
                continue

            if msg_type == TYPE_START_AUTOFILL:
                # IMPORTANT: handle in a separate task.
                # If we awaited handle_start_autofill() directly here, this receive
                # loop would be blocked waiting for read_page to finish — but the
                # tool_result can only be received by THIS loop. That would deadlock.
                # A task lets the handler await the tool call while this loop keeps
                # receiving messages (including the tool_result).
                task = asyncio.create_task(
                    _handle_start_autofill(websocket, executor, message)
                )
                tasks.add(task)
                task.add_done_callback(tasks.discard)
                continue

            # Should not happen because validate_client_message already filtered.
            print(f"[ws] ignored message type={msg_type!r}")

    except WebSocketDisconnect:
        print("[ws] disconnected")
    finally:
        # Cancel any in-flight handler tasks on disconnect.
        for task in tasks:
            task.cancel()
