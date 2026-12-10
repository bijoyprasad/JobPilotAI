"""
Part A test: simulate the Chrome extension side of the read_page tool call.

Run (server does NOT need to be running; this uses TestClient in-process):
  cd /Users/inceptorytech/Documents/iTechProjects/AiProject/JobPilotAI
  .venv/bin/python backend/scripts/fake_extension.py

Expected:
- prints the messages received from the server (status, tool_call, status)
- server prints the pretty JSON result and "read_page: 2 fields from ..."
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

    # Connect like the extension would (chrome-extension:// origin is allowed).
    with client.websocket_connect("/ws", headers=origin) as ws:
        # 1) Extension -> server: start the autofill (plain JSON object).
        ws.send_json({"type": "start_autofill", "request_id": "req-1", "resume_id": None})

        # 2) Server -> extension: progress status.
        msg1 = ws.receive_json()
        print("recv:", msg1)
        assert msg1["type"] == "status"
        assert msg1["message"] == "Reading page..."

        # 3) Server -> extension: tool_call asking the browser to run read_page.
        #    This is the "AI/tool-call" moment: Python asks, browser must do the work.
        tool_call = ws.receive_json()
        print("recv:", tool_call)
        assert tool_call["type"] == "tool_call"
        assert tool_call["name"] == "read_page"
        assert tool_call["arguments"] == {}  # read_page takes no arguments
        call_id = tool_call["call_id"]       # protocol key we must echo back
        assert isinstance(call_id, str) and call_id

        # 4) Extension -> server: tool_result (plain JSON). This simulates what the
        #    real content script will return. Note: no field "value" / no passwords.
        fake_result = {
            "page": {"url": "https://example.com/jobs/1", "title": "Job Application"},
            "fields": [
                {"field_id": "f1", "frame_id": 0, "title": "First name", "type": "text"},
                {"field_id": "f2", "frame_id": 0, "title": "Email", "type": "email"},
            ],
        }
        ws.send_json(
            {
                "type": "tool_result",
                "call_id": call_id,   # must match the tool_call's call_id
                "ok": True,
                "result": fake_result,
            }
        )

        # 5) Server -> extension: final status after it prints the JSON.
        msg3 = ws.receive_json()
        print("recv:", msg3)
        assert msg3["type"] == "status"
        assert "2 fields" in msg3["message"]

    print("part A ok")


if __name__ == "__main__":
    main()