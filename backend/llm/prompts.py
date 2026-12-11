"""Prompts. Bump config.PARSER_VERSION whenever you change one of these."""

from __future__ import annotations

# Keep the answer SHORT and FLAT: on small machines (8 GB, no discrete GPU)
# every extra generated token costs seconds, and open-ended lists make small
# models repeat text until they hit the output cap.
RESUME_PARSE_SYSTEM_PROMPT = """\
You are a resume parser. The user message is the raw text of ONE resume.
Return ONE JSON object and nothing else.

Rules:
- snake_case keys, grouped logically. The object must not be empty.
- contact: full_name, email, phone, location, links.
- summary: ONE short sentence, only if present.
- experience: array of {company, title, start_date, end_date, location}.
  No bullets, no descriptions, no technologies.
- education: array of {institution, degree, field, start_date, end_date}.
- skills: ONE flat array of short strings. No nested objects, no long comma lists.
- projects, certifications: at most 6 short items each, only if present.
- languages: spoken languages only, never programming languages.
- Every string value must be under 100 characters.
- Never repeat information. Copy dates exactly as written. Never invent.
  Omit keys that are not present in the resume.
"""
