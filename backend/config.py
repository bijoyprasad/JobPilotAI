"""
Central configuration for the JobPilot AI local backend.

Local-only by design:
- binds to 127.0.0.1 (never 0.0.0.0)
- talks only to local Ollama
- no cloud APIs, no telemetry, no secrets
"""

# -----------------------------------------------------------------------------
# Server binding
# -----------------------------------------------------------------------------
# Bind to localhost only so other machines on your network cannot reach this server.
HOST = "127.0.0.1"
PORT = 8765

# -----------------------------------------------------------------------------
# Ollama / LLM settings
# -----------------------------------------------------------------------------
# Default model with good tool-calling/JSON behavior. Alternative: "llama3.1:8b".
OLLAMA_MODEL = "qwen2.5:7b"

# Explicit context window. Ollama's default context can be small and may silently
# truncate long resumes; setting num_ctx avoids losing resume text.
OLLAMA_NUM_CTX = 8192

# Deterministic output for extraction/mapping (we want JSON, not creative writing).
OLLAMA_TEMPERATURE = 0

# Max seconds to wait for an Ollama response before failing with a clear error.
OLLAMA_TIMEOUT_SECONDS = 120

# -----------------------------------------------------------------------------
# Resume parsing / cache settings
# -----------------------------------------------------------------------------
# Bump this manually when parsing prompt/schema/model logic changes.
# A cached parsed resume is only a hit when parser_version matches.
PARSER_VERSION = "1"

# If extracted text is too short, the file is likely scanned/image-only (OCR out of scope).
MIN_RESUME_TEXT_CHARS = 50

# Defense-in-depth size cap (extension already validates 5 MB on upload).
MAX_RESUME_BYTES = 5 * 1024 * 1024

# -----------------------------------------------------------------------------
# WebSocket / browser-tool settings
# -----------------------------------------------------------------------------
# Security check: only accept WebSocket connections from a Chrome extension origin.
# Example origin: chrome-extension://<extension-id>
ALLOWED_ORIGIN_PREFIX = "chrome-extension://"

# Optional hard lock to one extension id. Leave empty to allow any chrome-extension:// origin.
# If set, the Origin must be exactly: chrome-extension://<EXTENSION_ID>
EXTENSION_ID = ""

# How long Python waits for the extension to answer a browser tool_call over WebSocket.
WS_TOOL_TIMEOUT_SECONDS = 15

# -----------------------------------------------------------------------------
# Form-answering (Stage 1) settings
# -----------------------------------------------------------------------------
# If a page has many fields, batch them to reduce prompt size / JSON errors.
FIELD_BATCH_THRESHOLD = 40
FIELD_BATCH_SIZE = 25

# Retry once when the LLM returns invalid JSON (then fail with llm_invalid_json).
MAX_LLM_JSON_RETRIES = 1
