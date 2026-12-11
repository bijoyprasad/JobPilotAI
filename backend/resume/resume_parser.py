"""Resume text -> parsed JSON (plain dict). No schema, no classes."""

from __future__ import annotations

from typing import Any

from backend import config
from backend.llm.ollama_client import complete_json
from backend.llm.prompts import RESUME_PARSE_SYSTEM_PROMPT


def approx_tokens(text: str) -> int:
    # shortcut: ~4 characters per token is a rough estimate, enough to warn
    # about num_ctx truncation. Upgrade to a real tokenizer only if needed.
    return len(text) // 4


async def parse_resume_text(text: str) -> dict[str, Any]:
    """Send the resume text to the local model and return its JSON object."""
    approx = approx_tokens(text)
    print(f"[parse] extracted text: {len(text)} chars (~{approx} tokens)")

    limit = int(config.OLLAMA_NUM_CTX * 0.75)
    if approx > limit:
        print(
            f"[parse] WARNING: ~{approx} tokens is close to or above num_ctx="
            f"{config.OLLAMA_NUM_CTX}. Ollama may silently truncate the text, "
            "so the end of the resume can be missing from the JSON. "
            "Raise OLLAMA_NUM_CTX in backend/config.py for long resumes."
        )

    messages = [
        {"role": "system", "content": RESUME_PARSE_SYSTEM_PROMPT},
        {"role": "user", "content": text},
    ]
    parsed = await complete_json(messages)
    print(f"[parse] model returned a JSON object with {len(parsed)} top-level keys")
    return parsed