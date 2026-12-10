"""
Tool registry (Part 1).

Plain JSON/dict definitions only (no Pydantic, no data-shape classes).
This is the list of tools Python can ask the browser to run.
"""

from __future__ import annotations

# TOOLS is a plain dict: tool name -> definition dict.
# - "description": human-readable text (useful for logs / later LLM tool use)
# - "parameters": JSON-schema-like plain dict describing ARGUMENTS only.
#   We do NOT describe the result shape here (page/fields are free-form JSON).
TOOLS: dict[str, dict] = {
    "read_page": {
        "description": "Read the active tab's page info and form fields.",
        "parameters": {
            "type": "object",
            "properties": {},
        },
    }
}


def get_tool(name: str) -> dict:
    """Return the tool definition or raise a clear error."""
    tool = TOOLS.get(name)
    if tool is None:
        raise KeyError(f"Unknown tool: {name!r}")
    return tool