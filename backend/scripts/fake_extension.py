"""
Part A test: simulate the Chrome extension side of the resume flow (cache hit).

Run (no server process and no Ollama needed; TestClient runs the app in-process):
  cd /Users/inceptorytech/Documents/iTechProjects/AiProject/JobPilotAI
  .venv/bin/python backend/scripts/fake_extension.py

Expected:
- server sends tool_call lookup_parsed_resume
- we answer ok:true with found:true and a small parsed object
- server prints the JSON and sends {"type":"done"}
- ends with "part A ok"
"""

from __future__ import annotations

import sys
from pathlib import Path

# Allow "from backend..." imports when running this file directly.
ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient

from backend.main import app


def main() -> None:
    client = TestClient(app)
    origin = {"origin": "chrome-extension://test-extension-id"}
    fake_parsed = {
        "contact": {"full_name": "Test Person", "email": "test@example.com"},
        "skills": ["Python"],
    }

    with client.websocket_connect("/ws", headers=origin) as ws:
        # 1) Extension -> server: start parsing the selected resume.
        ws.send_json(
            {
                "type": "parse_resume",
                "request_id": "req-1",
                "resume_id": "test-resume",
                "force_reparse": False,
            }
        )

        # 2) Server -> extension: the cache lookup call.
        tool_call = ws.receive_json()
        print("recv:", tool_call)
        assert tool_call["type"] == "tool_call"
        assert tool_call["name"] == "lookup_parsed_resume"
        assert tool_call["arguments"] == {
            "resume_id": "test-resume",
            "parser_version": "3",
            "force_reparse": False,
        }
        call_id = tool_call["call_id"]

        # 3) Extension -> server: a valid cache record (no file bytes needed).
        ws.send_json(
            {
                "type": "tool_result",
                "call_id": call_id,
                "ok": True,
                "result": {
                    "found": True,
                    "resume_id": "test-resume",
                    "content_hash": "deadbeef",
                    "parser_version": "3",
                    "model": "llama3.2:latest",
                    "parsed": fake_parsed,
                },
            }
        )

        # 4) Server -> extension: hit status, then the terminal done message.
        status = ws.receive_json()
        print("recv:", status)
        assert status["type"] == "status"
        assert status["message"] == "Using saved resume data"

        done = ws.receive_json()
        print("recv:", done)
        assert done == {"type": "done", "request_id": "req-1"}

    print("part A ok")


if __name__ == "__main__":
    main()