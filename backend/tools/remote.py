"""
Remote browser tool executor (Part 1).

How it works (the important concept):
- Python wants the browser to do something (read_page).
- We send a JSON "tool_call" message over the WebSocket.
- The browser runs the tool and sends back a JSON "tool_result" message.
- These are TWO separate messages arriving at different times.

We use an asyncio.Future to connect them:
- call() creates a Future, stores it by call_id, sends tool_call, then AWAITS.
- The WebSocket receive loop (in main.py) receives tool_result later and calls
  resolve(), which completes that Future.
- When the Future completes, call() resumes and returns the result.

This is why the receive loop must keep running while call() is waiting.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any, Awaitable, Callable

from backend.protocol import (
    TYPE_TOOL_CALL,
    make_message,
    require_call_id,
    require_ok,
    validate_tool_call_message,
)

# A send function takes a plain JSON dict and sends it over the WebSocket.
SendJson = Callable[[dict[str, Any]], Awaitable[None]]


class RemoteToolExecutor:
    def __init__(self, send_json: SendJson, default_timeout: float = 15.0) -> None:
        # send_json is how we push a message to the browser (FastAPI's ws.send_json).
        self._send_json = send_json
        # Default seconds to wait for a tool_result before giving up.
        self._default_timeout = default_timeout
        # Pending Futures keyed by call_id. Each one represents an in-flight tool call.
        self._pending: dict[str, asyncio.Future[dict[str, Any]]] = {}

    async def call(
        self,
        name: str,
        arguments: dict[str, Any] | None = None,
        timeout: float | None = None,
    ) -> dict[str, Any]:
        """Send a tool_call to the browser and wait for its tool_result JSON."""
        if arguments is None:
            arguments = {}
        if not isinstance(arguments, dict):
            raise ValueError("arguments must be a JSON object")

        # Unique id so we can match the tool_result back to THIS call.
        call_id = str(uuid.uuid4())

        # A Future is a placeholder for a value that will arrive later.
        loop = asyncio.get_running_loop()
        future: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._pending[call_id] = future

        # Build and send the tool_call message (plain JSON dict).
        message = make_message(
            TYPE_TOOL_CALL,
            call_id=call_id,
            name=name,
            arguments=arguments,
        )
        validate_tool_call_message(message)  # small safety check on protocol keys
        await self._send_json(message)  # JSON leaves Python here -> browser

        # Wait until resolve() completes the Future, or until we time out.
        wait_seconds = self._default_timeout if timeout is None else timeout
        try:
            result = await asyncio.wait_for(future, timeout=wait_seconds)
            return result
        except asyncio.TimeoutError as exc:
            # The browser never answered in time.
            raise TimeoutError(f"Tool '{name}' timed out after {wait_seconds}s") from exc
        finally:
            # Always clean up so old Futures don't leak.
            self._pending.pop(call_id, None)

    def resolve(self, message: dict[str, Any]) -> bool:
        """Complete a pending Future from an incoming tool_result message.

        Returns True if a matching pending call was found, else False.
        """
        # We only trust protocol keys here: call_id and ok.
        call_id = require_call_id(message)
        ok = require_ok(message)

        future = self._pending.get(call_id)
        if future is None or future.done():
            # Unknown or already-finished call (late/duplicate result); ignore safely.
            return False

        if ok:
            # Success: give the result JSON back to the awaiting call().
            # result is plain JSON (opaque). Default to empty object if missing.
            result = message.get("result")
            if not isinstance(result, dict):
                result = {}
            future.set_result(result)
        else:
            # Failure: turn the browser's error into a Python exception.
            err = message.get("error")
            code = "tool_error"
            err_message = "Browser tool failed"
            if isinstance(err, dict):
                raw_code = err.get("code")
                raw_message = err.get("message")
                if isinstance(raw_code, str) and raw_code.strip():
                    code = raw_code
                if isinstance(raw_message, str) and raw_message.strip():
                    err_message = raw_message
            future.set_exception(RuntimeError(f"{code}: {err_message}"))

        return True