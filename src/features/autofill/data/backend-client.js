const DEFAULT_BACKEND_WS_URL = 'ws://127.0.0.1:8765/ws';
const DEFAULT_CONNECT_TIMEOUT_MS = 3000;

/**
 * Small WebSocket client for the local JobPilot backend.
 *
 * - connect() opens ws://127.0.0.1:8765/ws
 * - sendJson() sends a plain JSON object
 * - onJson() registers a handler for incoming JSON objects
 * - close() closes the socket
 */
export class BackendClient {
  constructor({ url = DEFAULT_BACKEND_WS_URL, connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS } = {}) {
    this.url = url;
    this.connectTimeoutMs = connectTimeoutMs;
    this.ws = null;
    this._jsonHandlers = new Set();
    this._closeHandlers = new Set();
  }

  onJson(handler) {
    this._jsonHandlers.add(handler);
    // Return an unsubscribe function.
    return () => this._jsonHandlers.delete(handler);
  }

  // Fires only when a socket that had opened is closed (backend dropped).
  onClose(handler) {
    this._closeHandlers.add(handler);
    return () => this._closeHandlers.delete(handler);
  }

  _emitClose() {
    for (const handler of this._closeHandlers) {
      try {
        handler();
      } catch (err) {
        console.error('JobPilot AI: backend close handler failed', err);
      }
    }
  }

  _emitJson(message) {
    for (const handler of this._jsonHandlers) {
      try {
        handler(message);
      } catch (err) {
        console.error('JobPilot AI: backend JSON handler failed', err);
      }
    }
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.url);
      this.ws = ws;

      const finishResolve = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };

      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      };

      // Connection timeout: if the server is not running, fail clearly.
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch (_e) {
          // ignore
        }
        finishReject(new Error('Server not running'));
      }, this.connectTimeoutMs);

      let opened = false;

      ws.onopen = () => {
        opened = true;
        finishResolve();
      };

      ws.onmessage = (event) => {
        // JSON enters the extension here (string from server -> JS object).
        let message;
        try {
          message = JSON.parse(event.data);
        } catch (err) {
          console.warn('JobPilot AI: received non-JSON WS message', event.data);
          return;
        }
        this._emitJson(message);
      };

      ws.onerror = () => {
        // Browser gives little detail; we normalize to a clear message.
        // If the socket already opened, onclose follows and reports the drop there.
        if (!settled) {
          finishReject(new Error('Server not running'));
        }
      };

      ws.onclose = () => {
        if (!settled) {
          finishReject(new Error('Server not running'));
          return;
        }
        if (opened) {
          this._emitClose();
        }
      };
    });
  }

  sendJson(message) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Server not connected');
    }
    // JSON leaves the extension here (JS object -> JSON string over WebSocket).
    this.ws.send(message === undefined ? 'null' : JSON.stringify(message));
  }

  close() {
    if (!this.ws) return;
    try {
      this.ws.close();
    } catch (_e) {
      // ignore
    } finally {
      this.ws = null;
    }
  }
}

export function createBackendClient(options) {
  return new BackendClient(options);
}
