import { showToast } from '../../../core/ui/toast.js';
import { createBackendClient } from '../data/backend-client.js';
import { handleToolCall } from './tool-handlers.js';

// Parsing is intentionally long-running: on an 8 GB Mac a full resume can take
// minutes, and the user explicitly wants it to keep going in the background.
const PARSE_TIMEOUT_MS = 20 * 60 * 1000;

// Auto Fill: read_page + answers (possibly a cold 7B model load) + fill_form.
const AUTOFILL_TIMEOUT_MS = 5 * 60 * 1000;

// No UI for this: the Parse button always asks for a fresh parse when the tile
// says "Not parsed", and reuses a valid cache record otherwise.
const FORCE_REPARSE = false;

function makeRequestId() {
  // crypto.randomUUID() is available in modern Chrome extension contexts.
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

/**
 * Shared one-shot WebSocket flow: connect, send one message, relay status,
 * route tool_call messages to the browser handlers, resolve on done.
 */
async function runFlow({ request, timeoutMs, timeoutMessage, onDone, onStatus }) {
  const client = createBackendClient();
  let finished = false;
  let overallTimer = null;

  return new Promise(async (resolve) => {
    const finish = (result) => {
      if (finished) return;
      finished = true;
      if (overallTimer) clearTimeout(overallTimer);
      try {
        client.close();
      } catch (_e) {
        // ignore
      }
      resolve(result);
    };

    // If the backend drops after connecting, nothing else would settle this promise.
    client.onClose(() => {
      if (finished) return;
      showToast('Backend connection closed', 'error');
      finish({ ok: false, error: { code: 'backend_closed' } });
    });

    overallTimer = setTimeout(() => {
      showToast(timeoutMessage, 'error');
      finish({ ok: false, error: { code: 'timeout' } });
    }, timeoutMs);

    client.onJson(async (message) => {
      const type = message?.type;

      if (type === 'status') {
        const text = typeof message.message === 'string' ? message.message : '';
        if (text) {
          showToast(text);
          if (typeof onStatus === 'function') onStatus(text);
        }
        return;
      }

      if (type === 'error') {
        const msg = typeof message.message === 'string' ? message.message : 'Backend error';
        showToast(msg, 'error');
        finish({ ok: false, error: message });
        return;
      }

      if (type === 'done') {
        if (onDone) onDone(message);
        finish({ ok: true });
        return;
      }

      if (type === 'tool_call') {
        // Python is asking the browser to run a tool. Route it locally.
        const callId = message?.call_id;
        try {
          const handled = await handleToolCall(message);
          client.sendJson({
            type: 'tool_result',
            call_id: callId,
            ok: handled.ok === true,
            result: handled.ok === true ? handled.result : undefined,
            error: handled.ok === true
              ? undefined
              : (handled.error || { code: 'tool_error', message: 'Tool failed' }),
          });
        } catch (err) {
          const errMessage = err?.message || String(err);
          try {
            client.sendJson({
              type: 'tool_result',
              call_id: callId,
              ok: false,
              error: { code: 'tool_error', message: errMessage },
            });
          } catch (_sendErr) {
            // If we can't send, surface the error locally.
          }
          showToast(errMessage, 'error');
          finish({ ok: false, error: err });
        }
        return;
      }

      // Ignore unknown message types (forward-compatible).
      console.warn('JobPilot AI: unknown backend message', message);
    });

    try {
      await client.connect();
      client.sendJson(request);
    } catch (err) {
      const msg = err?.message || String(err);
      if (msg.toLowerCase().includes('server not running') || msg.toLowerCase().includes('not connected')) {
        showToast('Server not running', 'error');
      } else {
        showToast(msg || 'Could not connect to backend', 'error');
      }
      finish({ ok: false, error: err });
    }
  });
}

/**
 * Parse one resume in the background.
 *
 * The heavy work happens in the local Python backend; this function only relays
 * JSON over the WebSocket and keeps the side panel responsive. Resolves with
 * { ok: true } after the backend says "done", or { ok: false, error } on failure.
 */
export function parseResume(resumeId, resumeName, onStatus) {
  return runFlow({
    request: {
      type: 'parse_resume',
      request_id: makeRequestId(),
      resume_id: resumeId,
      resume_name: typeof resumeName === 'string' ? resumeName : '',
      force_reparse: FORCE_REPARSE,
    },
    timeoutMs: PARSE_TIMEOUT_MS,
    timeoutMessage: 'Parsing is taking too long. Try again.',
    onStatus,
  });
}

/**
 * Auto Fill: the backend reads the page, answers the fields from the parsed
 * resume and calls fill_form. The final summary drives the toast.
 */
export function autoFill(resumeId, onStatus) {
  return runFlow({
    request: {
      type: 'start_autofill',
      request_id: makeRequestId(),
      resume_id: resumeId,
    },
    timeoutMs: AUTOFILL_TIMEOUT_MS,
    timeoutMessage: 'Auto Fill is taking too long. Try again.',
    onStatus,
    onDone: (message) => {
      const summary = message && typeof message.summary === 'object' ? message.summary : null;
      if (!summary) {
        showToast('Auto Fill finished');
        return;
      }
      const filled = Number(summary.filled) || 0;
      const review = Number(summary.low_confidence) || 0;
      const skipped = Number(summary.skipped) || 0;
      showToast(`Filled ${filled}, review ${review}, skipped ${skipped}`);
    },
  });
}
