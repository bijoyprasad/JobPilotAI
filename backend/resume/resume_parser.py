"""Resume text -> parsed JSON (plain dict). No schema, no classes."""

from __future__ import annotations

import re
from typing import Any

from backend import config
from backend.llm.ollama_client import complete_json
from backend.llm.prompts import RESUME_PARSE_SYSTEM_PROMPT


def approx_tokens(text: str) -> int:
    # shortcut: ~4 characters per token is a rough estimate, enough to warn
    # about num_ctx truncation. Upgrade to a real tokenizer only if needed.
    return len(text) // 4


_PHONE_RE = re.compile(r"^\s*(\+\d{1,3})[\s\-().]*([\d\s\-().]{6,})\s*$")


def _normalize_phone(parsed: dict[str, Any]) -> None:
    """Split "+91 9038878750" into country_code/phone when the model missed it."""
    contact = parsed.get("contact")
    if not isinstance(contact, dict):
        return
    phone = contact.get("phone")
    if not isinstance(phone, str):
        return
    match = _PHONE_RE.match(phone)
    if not match:
        return
    national = re.sub(r"\D", "", match.group(2))
    if not national:
        return
    contact["country_code"] = match.group(1)
    contact["phone"] = national


# A company ending in ", <country>" is almost always a city/country leftover.
_COUNTRY_NAMES = {
    "india",
    "usa",
    "us",
    "united states",
    "uk",
    "united kingdom",
    "canada",
    "germany",
    "australia",
    "singapore",
    "uae",
    "united arab emirates",
    "france",
    "netherlands",
    "ireland",
    "poland",
    "spain",
    "italy",
    "brazil",
    "mexico",
    "japan",
    "china",
    "south korea",
    "new zealand",
    "south africa",
}


def _norm_text(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.lower().split())


def _looks_like_location(company: str, contact_location: str) -> bool:
    if not company:
        return False
    if company == contact_location:
        return True
    if "," not in company:
        return False
    tail = company.rsplit(",", 1)[1].strip()
    return tail in _COUNTRY_NAMES


def _normalize_experience(parsed: dict[str, Any]) -> None:
    """Drop bad experience rows (location/education leaks) and location field."""
    items = parsed.get("experience")
    if not isinstance(items, list):
        return

    contact = parsed.get("contact") if isinstance(parsed.get("contact"), dict) else {}
    contact_location = _norm_text(contact.get("location"))

    edu_names = set()
    for edu in parsed.get("education") or []:
        if isinstance(edu, dict):
            name = _norm_text(edu.get("institution"))
            if name:
                edu_names.add(name)

    cleaned = []
    seen = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        item.pop("location", None)

        company = _norm_text(item.get("company"))
        title = _norm_text(item.get("title"))
        start = _norm_text(item.get("start_date"))
        end = _norm_text(item.get("end_date"))

        # Education rows sometimes leak into experience.
        if company in edu_names or title == "student":
            continue
        # A city/country is not an employer.
        if _looks_like_location(company, contact_location):
            continue
        # Duplicate row (same company/title/dates) — keep the first.
        key = (company, title, start, end)
        if key in seen:
            continue
        seen.add(key)

        cleaned.append(item)
    parsed["experience"] = cleaned


def normalize_parsed_resume(parsed: dict[str, Any]) -> dict[str, Any]:
    _normalize_phone(parsed)
    _normalize_experience(parsed)
    return parsed


async def parse_resume_text(text: str) -> dict[str, Any]:
    """Send the resume text to the local model and return its JSON object."""
    approx = approx_tokens(text)
    print(f"[parse] extracted text: {len(text)} chars (~{approx} tokens)")

    limit = int(config.PARSE_NUM_CTX * 0.75)
    if approx > limit:
        print(
            f"[parse] WARNING: ~{approx} tokens is close to or above num_ctx="
            f"{config.PARSE_NUM_CTX}. Ollama may silently truncate the text, "
            "so the end of the resume can be missing from the JSON. "
            "Raise PARSE_NUM_CTX in backend/config.py for long resumes."
        )

    messages = [
        {"role": "system", "content": RESUME_PARSE_SYSTEM_PROMPT},
        {"role": "user", "content": text},
    ]
    parsed = await complete_json(
        messages,
        model=config.PARSE_MODEL,
        num_ctx=config.PARSE_NUM_CTX,
        num_predict=config.RESUME_MAX_OUTPUT_TOKENS,
    )
    parsed = normalize_parsed_resume(parsed)
    print(f"[parse] model returned a JSON object with {len(parsed)} top-level keys")
    return parsed