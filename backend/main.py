"""
Local JobPilot AI backend (Part 2: resume parsing + cache).

What this server does:
- GET /health      -> {"status":"ok"}
- GET /ollama/status -> Ollama reachability for the side panel
- WS  /ws          -> accepts only chrome-extension:// origins, then:
    1. receives {"type":"parse_resume",...} or {"type":"start_autofill",...}
    2. runs backend.agent.pipeline.run_resume_parse / run_autofill as its own
       task, so tool_result messages keep arriving while it waits
    3. sends {"type":"done",...} when finished (autofill adds a summary)

Local only: binds to 127.0.0.1. No cloud APIs, no telemetry.
"""

from __future__ import annotations

import asyncio
from typing import Any
from urllib.request import urlopen

from fastapi import FastAPI, WebSocket, WebSocketDisconnect

from backend import config
from backend.agent.pipeline import run_autofill, run_resume_parse
from backend.protocol import (
    TYPE_ERROR,
    TYPE_PARSE_RESUME,
    TYPE_START_AUTOFILL,
    TYPE_TOOL_RESULT,
    make_message,
    validate_client_message,
)
from backend.tools.remote import RemoteToolExecutor

app = FastAPI(title="JobPilot AI Backend", version="0.1.0")

if not config.EXTENSION_ID:
    print(
        "[ws] WARNING: JOBPILOT_EXTENSION_ID is not set. "
        "Any Chrome extension can connect to this backend. "
        "Set it to your extension id before sharing/normal use."
    )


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
    return {"connected": connected, "model": config.PARSE_MODEL}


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

            if msg_type in (TYPE_START_AUTOFILL, TYPE_PARSE_RESUME):
                # IMPORTANT: handle in a separate task.
                # If we awaited the flow here, this receive loop could not receive
                # the tool_result messages the flow is waiting for.
                flow = run_autofill if msg_type == TYPE_START_AUTOFILL else run_resume_parse
                task = asyncio.create_task(flow(websocket.send_json, executor, message))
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
