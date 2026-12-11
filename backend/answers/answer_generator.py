"""
Turn read_page fields + the parsed resume into fill_form answers.

Plain dicts only: no Pydantic, no dataclass, no TypedDict. The LLM sees the
resume JSON plus a batch of fields and returns
{"answers":[{"field_id","source_path","value","confidence","reason"}]}.
Python resolves source_path against the stored resume, so the model can copy
data without retyping it (and without inventing it).
"""

from __future__ import annotations

import json
from typing import Any, Awaitable, Callable

from backend import config
from backend.llm.ollama_client import complete_json
from backend.llm.prompts import ANSWER_SYSTEM_PROMPT

# notify(text) sends a status message to the side panel.
Notify = Callable[[str], Awaitable[None]]

# Called with each normalized batch as soon as the LLM produces it.
BatchHandler = Callable[[list[dict[str, Any]]], Awaitable[None]]

_MISSING = object()

# Metadata the model actually needs; selectors/frame info would only add noise.
_FIELD_KEYS = (
    "field_id",
    "title",
    "type",
    "required",
    "name",
    "id",
    "placeholder",
    "autocomplete",
    "options",
)

# Sensitive questions (visa, salary, health, ...) are matched on these keys.
_SENSITIVE_KEYS = ("title", "name", "id", "placeholder", "autocomplete")


def is_sensitive(field: dict[str, Any]) -> bool:
    text = " ".join(str(field.get(key) or "") for key in _SENSITIVE_KEYS).lower()
    return any(keyword in text for keyword in config.SENSITIVE_KEYWORDS)


def _is_free_text(field: dict[str, Any]) -> bool:
    return field.get("type") in ("textarea", "rich-text")


def _is_unsupported(field: dict[str, Any]) -> bool:
    return field.get("type") in ("password", "file")


def resolve_path(data: Any, path: str) -> Any:
    """Resolve "contact.email" / "experience.0.company" in plain JSON.

    Returns the internal _MISSING marker when the path does not exist.
    """
    if not isinstance(path, str) or not path.strip():
        return _MISSING
    node = data
    for part in path.strip().split("."):
        if isinstance(node, dict) and part in node:
            node = node[part]
        elif isinstance(node, list) and part.isdigit() and int(part) < len(node):
            node = node[int(part)]
        else:
            return _MISSING
    return node


def _clean_value(value: Any) -> Any:
    """Only values the filler can set: scalars or a flat list of scalars."""
    if isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, list):
        return [item for item in value if isinstance(item, (str, int, float))]
    return _MISSING


def _clean_confidence(value: Any) -> str:
    return value if value in ("high", "medium", "low") else "low"


def _normalize_answer(
    raw: Any,
    field: dict[str, Any],
    parsed: dict[str, Any],
) -> dict[str, Any]:
    """Apply the source_path-first rule to one model answer."""
    data = raw if isinstance(raw, dict) else {}
    value: Any = _MISSING
    source = ""

    path = data.get("source_path")
    if isinstance(path, str) and path.strip():
        found = _clean_value(resolve_path(parsed, path))
        if found is not _MISSING and found not in ("", []):
            value = found
            source = "resume"

    if value is _MISSING:
        derived = _clean_value(data.get("value"))
        if derived is not _MISSING and derived not in ("", []):
            value = derived
            source = "derived"

    answer: dict[str, Any] = {
        "field_id": field.get("field_id"),
        "value": None if value is _MISSING else value,
        "confidence": _clean_confidence(data.get("confidence")),
    }
    if source:
        answer["source"] = source
    reason = data.get("reason")
    if isinstance(reason, str) and reason.strip():
        answer["reason"] = reason.strip()[:200]
    return answer


def _slim(field: dict[str, Any]) -> dict[str, Any]:
    return {key: field[key] for key in _FIELD_KEYS if key in field}


async def build_answers(
    parsed: dict[str, Any],
    fields: list[dict[str, Any]],
    notify: Notify,
    on_batch: BatchHandler | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    """Return (answers for fill_form, fields skipped in Python).

    Skipped reasons: "sensitive", "unsupported_type", "free_text_skipped".
    """
    candidates: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []

    for field in fields:
        if not isinstance(field, dict):
            continue
        field_id = field.get("field_id")
        if not isinstance(field_id, str) or not field_id:
            continue
        if is_sensitive(field):
            skipped.append({"field_id": field_id, "reason": "sensitive"})
        elif _is_unsupported(field):
            skipped.append({"field_id": field_id, "reason": "unsupported_type"})
        else:
            candidates.append(field)

    if not candidates:
        return [], skipped

    await notify("Answering form fields with AI...")

    batch_size = max(1, config.ANSWER_BATCH_SIZE)
    answers: list[dict[str, Any]] = []

    for start in range(0, len(candidates), batch_size):
        batch = candidates[start:start + batch_size]
        content = json.dumps(
            {"resume": parsed, "fields": [_slim(field) for field in batch]},
            ensure_ascii=False,
        )
        reply = await complete_json(
            [
                {"role": "system", "content": ANSWER_SYSTEM_PROMPT},
                {"role": "user", "content": content},
            ],
            model=config.ANSWER_MODEL,
            num_ctx=config.ANSWER_NUM_CTX,
            num_predict=config.ANSWER_MAX_OUTPUT_TOKENS,
        )
        raw_answers = reply.get("answers")
        if not isinstance(raw_answers, list):
            raise RuntimeError(
                "llm_invalid_answers: the model did not return an answers list"
            )
        raw_by_id = {
            item.get("field_id"): item
            for item in raw_answers
            if isinstance(item, dict) and isinstance(item.get("field_id"), str)
        }

        batch_answers: list[dict[str, Any]] = []
        for field in batch:
            answer = _normalize_answer(raw_by_id.get(field["field_id"]), field, parsed)
            # Free text is only ever copied verbatim from the resume: never generated.
            if _is_free_text(field) and not (
                answer.get("source") == "resume"
                and isinstance(answer.get("value"), (str, int, float))
            ):
                skipped.append(
                    {"field_id": field["field_id"], "reason": "free_text_skipped"}
                )
                continue
            batch_answers.append(answer)

        # Stream this batch to the page now instead of waiting for every field.
        if on_batch is not None and batch_answers:
            await on_batch(batch_answers)
        answers.extend(batch_answers)

    return answers, skipped