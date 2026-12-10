import { showToast } from '../../../core/ui/toast.js';
import { createBackendClient } from '../data/backend-client.js';
import { handleToolCall } from './tool-handlers.js';

// Whole flow cap: page read (up to 3s) + backend round-trips must finish well before this.
const OVERALL_TIMEOUT_MS = 20000;

function makeRequestId() {
  // crypto.randomUUID() is available in modern Chrome extension contexts.
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

/**
 * Run the Part 1 vertical slice:
 * - connect to local backend
 * - send start_autofill
 * - answer tool_call(read_page)
 * - show status/error toasts
 */
export async function runReadPageToolCall() {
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
      showToast('Backend did not answer in time', 'error');
      finish({ ok: false, error: { code: 'timeout' } });
    }, OVERALL_TIMEOUT_MS);

    client.onJson(async (message) => {
      // message is plain JSON received from Python.
      const type = message?.type;

      if (type === 'status') {
        const text = typeof message.message === 'string' ? message.message : '';
        if (text) showToast(text);
        // When the server says the page was read, we can close this Part 1 flow.
        if (text.toLowerCase().startsWith('page read:')) {
          finish({ ok: true });
        }
        return;
      }

      if (type === 'error') {
        const msg = typeof message.message === 'string' ? message.message : 'Backend error';
        showToast(msg, 'error');
        finish({ ok: false, error: message });
        return;
      }

      if (type === 'tool_call') {
        // Python is asking the browser to run a tool. Route it locally.
        const callId = message?.call_id;
        try {
          const handled = await handleToolCall(message);

          // Send tool_result back to Python (JSON leaves extension here).
          if (handled.ok) {
            client.sendJson({
              type: 'tool_result',
              call_id: callId,
              ok: true,
              result: handled.result,
            });
          } else {
            client.sendJson({
              type: 'tool_result',
              call_id: callId,
              ok: false,
              error: handled.error || { code: 'page_unreadable', message: 'Tool failed' },
            });
          }
        } catch (err) {
          const errMessage = err?.message || String(err);
          try {
            client.sendJson({
              type: 'tool_result',
              call_id: callId,
              ok: false,
              error: { code: 'page_unreadable', message: errMessage },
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
      // 1) Open WebSocket to local backend.
      await client.connect();

      // 2) Send start_autofill (plain JSON). resume_id is null for Part 1.
      client.sendJson({
        type: 'start_autofill',
        request_id: requestId,
        resume_id: null,
      });
    } catch (err) {
      const msg = err?.message || String(err);
      // Required by plan: clear message when server is not running.
      if (msg.toLowerCase().includes('server not running') || msg.toLowerCase().includes('not connected')) {
        showToast('Server not running', 'error');
      } else {
        showToast(msg || 'Could not connect to backend', 'error');
      }
      finish({ ok: false, error: err });
    }
  });
}
