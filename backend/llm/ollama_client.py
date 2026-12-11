"""
Ollama JSON-mode client.

Only two things live here: the chat call (plain dict messages) and the check
that the answer is a non-empty JSON object, with ONE retry when it is not.
"""

from __future__ import annotations

import json
from typing import Any

import ollama

from backend import config

_client: ollama.AsyncClient | None = None


def _get_client() -> ollama.AsyncClient:
    # One client for the process lifetime; it holds the HTTP connection pool.
    global _client
    if _client is None:
        _client = ollama.AsyncClient(timeout=config.RESUME_TOOL_TIMEOUT_SECONDS)
    return _client


def _unreachable_message(exc: Exception, model: str) -> str:
    hint = f"run: ollama pull {model}"
    status_code = getattr(exc, "status_code", None)
    if status_code == 404:
        return f"ollama_unreachable: model {model} is not available. {hint}"
    # Some connection errors have an empty str(); include the class name so the
    # terminal always says what failed.
    detail = str(exc) or type(exc).__name__
    return (
        f"ollama_unreachable: cannot reach Ollama at 127.0.0.1:11434 ({detail}). "
        f"Start it with: ollama serve. {hint}"
    )


async def _chat_json(
    messages: list[dict[str, Any]],
    *,
    model: str,
    num_ctx: int,
    num_predict: int,
) -> str:
    """One JSON-mode chat completion, returned as the raw assistant text.

    Streams the answer on purpose: a slow model (7B on 8 GB) can take minutes,
    and a non-streamed request would hit the HTTP read timeout on the single
    big response. With streaming, the timeout applies between tokens instead.
    """
    parts: list[str] = []
    try:
        stream = await _get_client().chat(
            model=model,
            messages=messages,
            format="json",  # JSON mode, NOT a schema: keys stay free-form
            stream=True,
            keep_alive="15m",  # keep the model loaded between Auto Fill clicks
            options={
                "temperature": 0,  # deterministic extraction
                "num_ctx": num_ctx,  # see config.py: avoids silent truncation
                "num_predict": num_predict,  # stop runaway repetition
            },
        )
        async for chunk in stream:
            piece = chunk.message.content
            if isinstance(piece, str):
                parts.append(piece)
    except Exception as exc:
        # A connection error and a "model not found" response are the same
        # user problem: Ollama cannot serve this model right now.
        raise RuntimeError(_unreachable_message(exc, model)) from exc

    return "".join(parts)


def parse_json_object(raw: str) -> dict[str, Any]:
    """The ONLY validation: valid JSON, top level is an object, not empty."""
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError(
            f"not valid JSON ({exc.msg} at line {exc.lineno} column {exc.colno})"
        ) from exc
    if not isinstance(data, dict):
        raise ValueError(f"top level is {type(data).__name__}, not a JSON object")
    if not data:
        raise ValueError("the JSON object is empty")
    return data


async def complete_json(
    messages: list[dict[str, Any]],
    *,
    model: str,
    num_ctx: int,
    num_predict: int,
) -> dict[str, Any]:
    """Ask the model for a JSON object; retry once with the error as feedback."""
    conversation = list(messages)
    for attempt in (1, 2):
        raw = await _chat_json(
            conversation,
            model=model,
            num_ctx=num_ctx,
            num_predict=num_predict,
        )
        try:
            return parse_json_object(raw)
        except ValueError as exc:
            print(f"[llm] invalid answer on attempt {attempt}/2: {exc}")
            if attempt == 2:
                raise RuntimeError(f"llm_invalid_json: {exc}") from exc
            # Show the model its own answer plus what was wrong, then ask again.
            conversation = conversation + [
                {"role": "assistant", "content": raw},
                {
                    "role": "user",
                    "content": (
                        "Your previous answer was rejected: "
                        f"{exc}. Return ONLY one corrected non-empty JSON object."
                    ),
                },
            ]
    raise RuntimeError("llm_invalid_json: no answer")  # unreachable, keeps type checkers happy