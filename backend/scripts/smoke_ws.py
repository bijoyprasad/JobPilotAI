"""
Smoke test the REAL backend over a real WebSocket, pretending to be the extension.

This replaces manual clicking while debugging: it runs the same two tools the
extension runs (lookup_parsed_resume / save_parsed_resume), so you can see the
full parse flow work before the extension is updated.

Usage:
  # terminal 1
  .venv/bin/uvicorn backend.main:app --host 127.0.0.1 --port 8765
  # terminal 2
  .venv/bin/python backend/scripts/smoke_ws.py /path/to/resume.pdf

It clicks Auto Fill twice:
  1) cache miss -> real PDF -> Ollama -> JSON saved (in this script's memory)
  2) cache hit  -> same JSON, no Ollama call
"""

from __future__ import annotations

import base64
import hashlib
import json
import sys
import time
from pathlib import Path

WS_URL = "ws://127.0.0.1:8765/ws"
ORIGIN = "chrome-extension://smoke-test"
RESUME_ID = "smoke-resume"


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: .venv/bin/python backend/scripts/smoke_ws.py <resume.pdf|resume.docx>")
        return 2
    path = Path(sys.argv[1]).expanduser()
    if not path.is_file():
        print(f"error: file not found: {path}")
        return 2

    from websockets.sync.client import connect

    file_bytes = path.read_bytes()
    content_hash = hashlib.sha256(file_bytes).hexdigest()
    stored = {}  # this script's fake IndexedDB: resume_id -> {parsed, ...}

    try:
        ws = connect(WS_URL, origin=ORIGIN, proxy=None, max_size=None, open_timeout=5)
    except Exception as exc:
        print(f"error: cannot connect to {WS_URL} ({exc}). Is uvicorn running?")
        return 1

    with ws:
        for run in (1, 2):
            started = time.monotonic()
            print(f"\n=== Parse run {run} ===")
            ws.send(
                json.dumps(
                    {
                        "type": "parse_resume",
                        "request_id": f"smoke-{run}",
                        "resume_id": RESUME_ID,
                        "force_reparse": False,
                    }
                )
            )

            while True:
                message = json.loads(ws.recv())
                kind = message.get("type")

                if kind == "status":
                    print(f"[status] {message.get('message')}")

                elif kind == "error":
                    print(f"[error] {message.get('code')}: {message.get('message')}")
                    return 1

                elif kind == "tool_call":
                    name = message["name"]
                    args = message["arguments"]
                    call_id = message["call_id"]

                    if name == "lookup_parsed_resume":
                        record = stored.get(args["resume_id"])
                        if record:
                            result = {
                                "found": True,
                                "resume_id": args["resume_id"],
                                "content_hash": record["content_hash"],
                                "parser_version": record["parser_version"],
                                "model": record["model"],
                                "parsed": record["parsed"],
                            }
                            print("[browser] cache hit (no file bytes sent)")
                        else:
                            result = {
                                "found": False,
                                "resume_id": args["resume_id"],
                                "file_name": path.name,
                                "file_type": path.suffix.lstrip(".").lower(),
                                "content_hash": content_hash,
                                "file_base64": base64.b64encode(file_bytes).decode("ascii"),
                            }
                            print(
                                f"[browser] cache miss -> sending {len(file_bytes)} bytes "
                                f"as base64"
                            )
                    elif name == "save_parsed_resume":
                        stored[args["resume_id"]] = {
                            "content_hash": args["content_hash"],
                            "parser_version": args["parser_version"],
                            "model": args["model"],
                            "parsed": args["parsed"],
                        }
                        result = {"saved": True}
                        print("[browser] saved the parsed record")
                    else:
                        result = {"error": f"unknown tool {name}"}

                    ws.send(
                        json.dumps(
                            {"type": "tool_result", "call_id": call_id, "ok": True, "result": result}
                        )
                    )

                elif kind == "done":
                    print(f"[done] request {message.get('request_id')} in {time.monotonic() - started:.1f}s")
                    break

                else:
                    print(f"[?] {message}")

    print("\nsmoke ok")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
