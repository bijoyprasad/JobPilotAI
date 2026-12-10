"""
Automated checks for the WebSocket origin/extension-id gate.

Replaces the old scripts/check_origin.py, which caught every exception and therefore
passed even when the route or the app was broken.

Run:
  .venv/bin/python -m unittest discover -s backend/tests -t .
"""

from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend import config
from backend.main import app, _origin_allowed


class OriginGateTest(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        self.origin = {"origin": "chrome-extension://test-extension-id"}

    def assert_rejected(self, headers: dict[str, str] | None, label: str) -> None:
        with self.assertRaises(WebSocketDisconnect) as ctx:
            with self.client.websocket_connect("/ws", headers=headers) as ws:
                ws.receive_text()
        self.assertEqual(ctx.exception.code, 1008, f"{label}: expected close 1008")

    def test_rejects_missing_origin(self) -> None:
        self.assert_rejected({}, "missing origin")

    def test_rejects_web_origin(self) -> None:
        self.assert_rejected({"origin": "https://evil.example"}, "web origin")

    def test_accepts_extension_origin(self) -> None:
        with self.client.websocket_connect("/ws", headers=self.origin) as ws:
            ws.close()

    def test_rejects_other_extension_when_id_is_locked(self) -> None:
        with patch.object(config, "EXTENSION_ID", "real-extension-id"):
            self.assertFalse(_origin_allowed("chrome-extension://other-extension"))
            self.assertTrue(_origin_allowed("chrome-extension://real-extension-id"))

    def test_accepts_any_extension_when_id_is_empty(self) -> None:
        with patch.object(config, "EXTENSION_ID", ""):
            self.assertTrue(_origin_allowed("chrome-extension://a"))
            self.assertTrue(_origin_allowed("chrome-extension://b"))


if __name__ == "__main__":
    unittest.main()
