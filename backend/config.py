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
# Resume parsing: 3B is the largest that parses a full resume in about a minute
# on an 8 GB Mac; the 7B model loops for 10+ minutes there.
PARSE_MODEL = "llama3.2:latest"
# Form answering: 7B follows the "copy from resume, never invent" rules much
# better. A cold load is slow on 8 GB, hence the long Auto Fill timeout.
ANSWER_MODEL = "qwen2.5:7b"

# Context window for resume parsing. Ollama's default is small (a few thousand
# tokens) and silently drops the end of a long resume. qwen2.5 supports much
# more, so we ask for 8192.
PARSE_NUM_CTX = 8192
# Context window for form answering: the resume JSON plus one batch of fields.
ANSWER_NUM_CTX = 8192

# Version of the resume parsing prompt + model combination.
# BUMP THIS whenever you edit the prompt or change the model: every cached
# parse from the old version is then ignored and the resume is parsed again.
PARSER_VERSION = "4"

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

# -----------------------------------------------------------------------------
# Resume parsing
# -----------------------------------------------------------------------------
# Fewer extracted characters than this means the file had no usable text
# (for example a scanned PDF that is only images).
MIN_TEXT_CHARS = 50

# Seconds Python waits for the extension during resume steps. Much longer than
# WS_TOOL_TIMEOUT_SECONDS because the LLM call may take a while, especially on
# the first parse when Ollama loads the model into memory.
RESUME_TOOL_TIMEOUT_SECONDS = 180

# Filling one page: the combobox path waits up to 1.5 s per field.
FILL_TOOL_TIMEOUT_SECONDS = 120

# Hard cap on generated tokens for one resume parse.
# Without a cap, a small model can repeat itself for 10+ minutes (seen on 8 GB
# machines). 1600 is enough for the compact JSON the prompt asks for.
RESUME_MAX_OUTPUT_TOKENS = 1600

# Hard cap on generated tokens for one batch of form answers.
ANSWER_MAX_OUTPUT_TOKENS = 1200

# Fields sent to the LLM per request. Small batches keep a 7B model on 8 GB
# inside its context window and make one bad batch cheap to retry.
ANSWER_BATCH_SIZE = 20

# -----------------------------------------------------------------------------
# Sensitive questions
# -----------------------------------------------------------------------------
# Questions the extension must never answer, even if the resume contains the
# data. Matched case-insensitively against title/name/id/placeholder/autocomplete.
SENSITIVE_KEYWORDS = (
    "authorized to work",
    "work authorization",
    "visa",
    "sponsorship",
    "sponsor",
    "citizen",
    "citizenship",
    "security clearance",
    "clearance",
    "criminal",
    "felony",
    "conviction",
    "disability",
    "disabled",
    "veteran",
    "race",
    "ethnicity",
    "gender",
    "sexual orientation",
    "religion",
    "marital status",
    "date of birth",
    "birth date",
    "social security",
    "ssn",
    "salary",
    "compensation",
    "expected pay",
    "desired pay",
    "passport",
    "national id",
)