""""
Quick manual check: /ws must reject non-extension origins.

Run:
  .venv/bin/python backend/scripts/check_origin.py

Expected: prints "origin rejected as expected".
"""

from __future__ import annotations

import sys
from pathlib import Path

# When run as "python backend/scripts/check_origin.py", Python puts this script's
# folder on sys.path (not the project root). Add the project root so "backend" can be imported.
ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient

from backend.main import app


def main() -> None:
    client = TestClient(app)

    # 1) No Origin header -> should be rejected (server closes with code 1008).
    try:
        with client.websocket_connect("/ws") as ws:
            # If we got here, the server wrongly accepted. Try to read close.
            ws.receive_text()
        raise SystemExit("ERROR: connection without Origin was accepted")
    except Exception as exc:
        print("no-origin rejected:", type(exc).__name__)

    # 2) Bad Origin -> should be rejected.
    try:
        with client.websocket_connect("/ws", headers={"origin": "https://evil.example"}) as ws:
            ws.receive_text()
        raise SystemExit("ERROR: connection with bad Origin was accepted")
    except Exception as exc:
        print("bad-origin rejected:", type(exc).__name__)

    # 3) chrome-extension:// Origin -> should be accepted.
    with client.websocket_connect("/ws", headers={"origin": "chrome-extension://test-extension-id"}) as ws:
        # Accepted means handshake succeeded. Close politely.
        ws.close()

    print("origin rejected as expected")


if __name__ == "__main__":
    main()