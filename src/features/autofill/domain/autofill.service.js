import { showToast } from '../../../core/ui/toast.js';
import { createBackendClient } from '../data/backend-client.js';
import { handleToolCall } from './tool-handlers.js';

// Parsing is intentionally long-running: on an 8 GB Mac a full resume can take
// minutes, and the user explicitly wants it to keep going in the background.
const PARSE_TIMEOUT_MS = 20 * 60 * 1000;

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
 * Parse one resume in the background.
 *
 * The heavy work happens in the local Python backend; this function only relays
 * JSON over the WebSocket and keeps the side panel responsive. Resolves with
 * { ok: true } after the backend says "done", or { ok: false, error } on failure.
 */
export async function parseResume(resumeId) {
  const client = createBackendClient();
  const requestId = makeRequestId();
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
      showToast('Parsing is taking too long. Try again.', 'error');
      finish({ ok: false, error: { code: 'timeout' } });
    }, PARSE_TIMEOUT_MS);

    client.onJson(async (message) => {
      const type = message?.type;

      if (type === 'status') {
        const text = typeof message.message === 'string' ? message.message : '';
        if (text) showToast(text);
        return;
      }

      if (type === 'error') {
        const msg = typeof message.message === 'string' ? message.message : 'Backend error';
        showToast(msg, 'error');
        finish({ ok: false, error: message });
        return;
      }

      if (type === 'done') {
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
      client.sendJson({
        type: 'parse_resume',
        request_id: requestId,
        resume_id: resumeId,
        force_reparse: FORCE_REPARSE,
      });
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
