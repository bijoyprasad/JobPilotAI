"""
Tool registry (Part 2).

Plain JSON/dict definitions only (no Pydantic, no data-shape classes).
"where" says who executes the tool: "browser" tools are sent to the extension
as tool_call messages, "python" tools run inside this backend.
"""

from __future__ import annotations

# TOOLS is a plain dict: tool name -> definition dict.
# - "description": human-readable text (used in logs / later LLM tool use)
# - "where": "browser" (extension) or "python" (this server)
# - "parameters": JSON-schema-like plain dict describing ARGUMENTS only.
#   We do NOT describe the result shape here (results are free-form JSON).
TOOLS: dict[str, dict] = {
    "read_page": {
        "description": "Read the active tab's page info and form fields.",
        "where": "browser",
        "parameters": {
            "type": "object",
            "properties": {},
        },
    },
    "lookup_parsed_resume": {
        "description": (
            "Find a cached parse for this resume (by resume id, then by file "
            "content hash). On a miss, return the resume file as base64."
        ),
        "where": "browser",
        "parameters": {
            "type": "object",
            "properties": {
                "resume_id": {"type": "string"},
                "parser_version": {"type": "string"},
            },
            "required": ["resume_id", "parser_version"],
        },
    },
    "save_parsed_resume": {
        "description": "Store the parsed resume JSON in the extension's IndexedDB.",
        "where": "browser",
        "parameters": {
            "type": "object",
            "properties": {
                "resume_id": {"type": "string"},
                "content_hash": {"type": "string"},
                "parser_version": {"type": "string"},
                "model": {"type": "string"},
                "parsed": {"type": "object"},
            },
            "required": [
                "resume_id",
                "content_hash",
                "parser_version",
                "model",
                "parsed",
            ],
        },
    },
    "get_parsed_resume": {
        "description": (
            "Return the parsed JSON for the selected resume: from cache when "
            "valid, otherwise by parsing the file with the local LLM."
        ),
        "where": "python",
        "parameters": {
            "type": "object",
            "properties": {
                "resume_id": {"type": "string"},
                "force_reparse": {"type": "boolean"},
            },
            "required": ["resume_id"],
        },
    },
}


def get_tool(name: str) -> dict:
    """Return the tool definition or raise a clear error."""
    tool = TOOLS.get(name)
    if tool is None:
        raise KeyError(f"Unknown tool: {name!r}")
    return tool