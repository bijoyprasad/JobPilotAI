import { OLLAMA_CONFIG } from './ollama.config.js';
import { checkConnection } from './connection-monitor.js';

function setStatusUI({ connected, model }) {
  const dot = document.getElementById('ollamaStatusDot');
  const text = document.getElementById('ollamaStatusText');
  const modelEl = document.getElementById('ollamaModelName');
  const row = document.getElementById('ollamaStatus');

  const isConnected = connected === true;
  const modelName = typeof model === 'string' && model.trim() ? model : OLLAMA_CONFIG.model;

  if (dot) {
    dot.style.background = isConnected ? '#22c55e' : '#e05a5a';
    dot.style.boxShadow = isConnected
      ? '0 0 0 3px rgba(34, 197, 94, 0.14)'
      : '0 0 0 3px rgba(224, 90, 90, 0.12)';
  }

  if (text) {
    // UI labels requested: "Connected" / "Disconnected"
    text.textContent = isConnected ? 'Connected' : 'Disconnected';
  }

  if (modelEl) {
    // Show the model actually used (from backend config via status endpoint).
    modelEl.textContent = modelName;
  }

  if (row) {
    row.title = isConnected
      ? `Ollama connected (${modelName}). Click to refresh.`
      : 'Ollama disconnected. Click to retry.';
  }
}

/**
 * Renders Ollama connection status in footer.
 * - checks on panel open
 * - re-checks on click / Enter / Space
 */
export function initConnectionStatusUI() {
  const row = document.getElementById('ollamaStatus');
  if (!row) return;

  let checking = false;

  const refresh = async () => {
    if (checking) return;
    checking = true;
    row.setAttribute('aria-busy', 'true');
    try {
      const status = await checkConnection();
      setStatusUI(status);
    } catch (_err) {
      // Defensive fallback; checkConnection() already normalizes errors.
      setStatusUI({ connected: false, model: OLLAMA_CONFIG.model });
    } finally {
      checking = false;
      row.removeAttribute('aria-busy');
    }
  };

  row.addEventListener('click', () => {
    void refresh();
  });

  row.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      void refresh();
    }
  });

  // Initial check when side panel opens.
  void refresh();
}
