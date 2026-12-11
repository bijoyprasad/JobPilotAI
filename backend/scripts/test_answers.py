"""
Exercise the Auto Fill answer step without the browser.

  .venv/bin/python backend/scripts/test_answers.py          # pure checks only
  .venv/bin/python backend/scripts/test_answers.py --llm    # + local model call

Reads backend/samples/resume.json and backend/samples/fields.json.
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import Any

# Allow "from backend..." imports when running this file directly.
ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.answers.answer_generator import (
    _MISSING,
    build_answers,
    is_sensitive,
    resolve_path,
)

SAMPLES = ROOT / "backend" / "samples"


def load(name: str) -> Any:
    with (SAMPLES / name).open(encoding="utf-8") as handle:
        return json.load(handle)


def check_pure() -> None:
    resume = load("resume.json")
    assert resolve_path(resume, "contact.email") == resume["contact"]["email"]
    assert resolve_path(resume, "experience.0.company") == resume["experience"][0]["company"]
    assert resolve_path(resume, "contact.missing") is _MISSING
    assert is_sensitive({"title": "Are you authorized to work in the United States?"})
    assert is_sensitive({"title": "Desired salary"})
    assert not is_sensitive({"title": "Email"})
    print("pure checks ok")


async def check_llm() -> None:
    resume = load("resume.json")
    fields = load("fields.json")

    async def notify(text: str) -> None:
        print(f"status: {text}")

    answers, skipped = await build_answers(resume, fields, notify)
    print(json.dumps({"answers": answers, "skipped": skipped}, indent=2, ensure_ascii=False))

    by_id = {answer["field_id"]: answer for answer in answers}
    skipped_ids = {item["field_id"]: item["reason"] for item in skipped}

    # Python-side skips: sensitive and file fields never reach the LLM.
    assert "fmain_7" not in by_id and skipped_ids.get("fmain_7") == "sensitive"
    assert "fmain_8" not in by_id and skipped_ids.get("fmain_8") == "unsupported_type"
    assert "fmain_9" not in by_id and skipped_ids.get("fmain_9") == "sensitive"

    # The email must equal the resume value (source_path or a copied value).
    email = by_id.get("fmain_2")
    assert email is not None, "the model returned no answer for Email"
    assert email["value"] == resume["contact"]["email"]

    # Free text is only allowed when copied verbatim from the resume.
    summary = by_id.get("fmain_6")
    if summary is None:
        assert skipped_ids.get("fmain_6") == "free_text_skipped"
    else:
        assert summary.get("source") == "resume"
        assert isinstance(summary.get("value"), str)

    for answer in answers:
        assert answer["confidence"] in ("high", "medium", "low")
        assert not isinstance(answer.get("value"), dict)

    assert sum(1 for answer in answers if answer.get("value") is not None) >= 3
    print("llm checks ok")


def main() -> None:
    check_pure()
    if "--llm" not in sys.argv:
        print("skipping the LLM call (pass --llm to run it)")
        return
    asyncio.run(check_llm())


if __name__ == "__main__":
    main()