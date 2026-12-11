"""
Protocol helpers for JobPilot AI (Part 1: read_page vertical slice).

JSON-ONLY rules:
- All data is plain JSON (dict/list). No Pydantic, no dataclass, no TypedDict,
  no classes describing data, no fixed JSON schema for page data.
- Only protocol keys are checked with tiny plain functions:
  "type", "call_id", "request_id", "ok".
- The page/fields payload is treated as opaque JSON and is never inspected here.
"""

from __future__ import annotations

from typing import Any

# -----------------------------------------------------------------------------
# Message type constants (protocol-level only)
# -----------------------------------------------------------------------------
TYPE_START_AUTOFILL = "start_autofill"
TYPE_PARSE_RESUME = "parse_resume"
TYPE_TOOL_RESULT = "tool_result"
TYPE_TOOL_CALL = "tool_call"
TYPE_STATUS = "status"
TYPE_ERROR = "error"
TYPE_DONE = "done"

CLIENT_MESSAGE_TYPES = (TYPE_START_AUTOFILL, TYPE_PARSE_RESUME, TYPE_TOOL_RESULT)
SERVER_MESSAGE_TYPES = (TYPE_STATUS, TYPE_ERROR, TYPE_TOOL_CALL, TYPE_DONE)


# -----------------------------------------------------------------------------
# Tiny protocol-key checks (plain functions, no data classes)
# -----------------------------------------------------------------------------
def _is_non_empty_str(value: Any) -> bool:
    """True only for a real string with content (not empty/whitespace)."""
    return isinstance(value, str) and value.strip() != ""


def _require_dict(value: Any, name: str) -> dict[str, Any]:
    """JSON object == Python dict. Used for message envelopes."""
    if not isinstance(value, dict):
        raise ValueError(f"{name} must be a JSON object")
    return value


def require_type(message: dict[str, Any]) -> str:
    """Check protocol key: type."""
    msg_type = message.get("type")
    if not _is_non_empty_str(msg_type):
        raise ValueError("type must be a non-empty string")
    return msg_type  # type: ignore[return-value]


def require_request_id(message: dict[str, Any]) -> str:
    """Check protocol key: request_id."""
    request_id = message.get("request_id")
    if not _is_non_empty_str(request_id):
        raise ValueError("request_id must be a non-empty string")
    return request_id  # type: ignore[return-value]


def require_call_id(message: dict[str, Any]) -> str:
    """Check protocol key: call_id."""
    call_id = message.get("call_id")
    if not _is_non_empty_str(call_id):
        raise ValueError("call_id must be a non-empty string")
    return call_id  # type: ignore[return-value]


def require_resume_id(message: dict[str, Any]) -> str:
    """Check protocol key: resume_id."""
    resume_id = message.get("resume_id")
    if not _is_non_empty_str(resume_id):
        raise ValueError("resume_id must be a non-empty string")
    return resume_id  # type: ignore[return-value]


def require_ok(message: dict[str, Any]) -> bool:
    """Check protocol key: ok (must be a boolean)."""
    ok = message.get("ok")
    if not isinstance(ok, bool):
        raise ValueError("ok must be a boolean")
    return ok


# -----------------------------------------------------------------------------
# Message builder
# -----------------------------------------------------------------------------
def make_message(msg_type: str, **fields: Any) -> dict[str, Any]:
    """Build a plain JSON message dict.

    Example: make_message("status", message="Reading page...")
    -> {"type": "status", "message": "Reading page..."}
    """
    if not _is_non_empty_str(msg_type):
        raise ValueError("type must be a non-empty string")
    message: dict[str, Any] = {"type": msg_type}
    message.update(fields)  # add protocol/data fields as-is (plain JSON)
    return message


def make_done(request_id: str) -> dict[str, Any]:
    """Build the terminal success message: {"type":"done","request_id":...}."""
    if not _is_non_empty_str(request_id):
        raise ValueError("request_id must be a non-empty string")
    return {"type": TYPE_DONE, "request_id": request_id}


# -----------------------------------------------------------------------------
# Minimal envelope validators (protocol keys only)
# -----------------------------------------------------------------------------
def validate_client_message(data: Any) -> dict[str, Any]:
    """Validate an incoming client->server message.

    Checks only protocol keys required by the message type:
    - start_autofill / parse_resume: type, request_id, resume_id
    - tool_result:      type, call_id, ok
    """
    message = _require_dict(data, "message")
    msg_type = require_type(message)

    if msg_type in (TYPE_START_AUTOFILL, TYPE_PARSE_RESUME):
        require_request_id(message)
        require_resume_id(message)
        # Optional: must be a real boolean when present.
        if "force_reparse" in message and not isinstance(message["force_reparse"], bool):
            raise ValueError("force_reparse must be a boolean")
        return message

    if msg_type == TYPE_TOOL_RESULT:
        require_call_id(message)
        require_ok(message)
        return message

    raise ValueError(
        f"Unsupported client message type: {msg_type!r}. "
        f"Expected one of: {', '.join(CLIENT_MESSAGE_TYPES)}"
    )


def validate_tool_call_message(message: dict[str, Any]) -> dict[str, Any]:
    """Validate an outgoing/incoming tool_call envelope (protocol keys only)."""
    _require_dict(message, "message")
    require_type(message)
    require_call_id(message)
    name = message.get("name")
    if not _is_non_empty_str(name):
        raise ValueError("name must be a non-empty string")
    args = message.get("arguments")
    if not isinstance(args, dict):
        raise ValueError("arguments must be a JSON object")
    return message