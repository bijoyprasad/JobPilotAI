"""
Central configuration for the JobPilot AI local backend.

Local-only by design:
- binds to 127.0.0.1 (never 0.0.0.0)
- talks only to local Ollama
- no cloud APIs, no telemetry, no secrets
"""

import os

# -----------------------------------------------------------------------------
# Server binding
# -----------------------------------------------------------------------------
# Bind to localhost only so other machines on your network cannot reach this server.
HOST = "127.0.0.1"
PORT = 8765

# -----------------------------------------------------------------------------
# Ollama / LLM settings
# -----------------------------------------------------------------------------
# Model name reported by /ollama/status (the status check itself does not use a model).
OLLAMA_MODEL = "qwen2.5:7b"

# -----------------------------------------------------------------------------
# WebSocket / browser-tool settings
# -----------------------------------------------------------------------------
# Security check: only accept WebSocket connections from a Chrome extension origin.
# Example origin: chrome-extension://<extension-id>
ALLOWED_ORIGIN_PREFIX = "chrome-extension://"

# Optional hard lock to one extension id. Leave empty to allow any chrome-extension:// origin.
# If set, the Origin must be exactly: chrome-extension://<EXTENSION_ID>
# Set JOBPILOT_EXTENSION_ID (e.g. in your shell) to lock the backend to your extension.
# With it unset, any installed Chrome extension can connect — dev-only.
EXTENSION_ID = os.environ.get("JOBPILOT_EXTENSION_ID", "")

# How long Python waits for the extension to answer a browser tool_call over WebSocket.
WS_TOOL_TIMEOUT_SECONDS = 15
