import { BACKEND_BASE_URL, OLLAMA_CONFIG } from './ollama.config.js';

/**
 * Ask the local JobPilot backend whether Ollama is connected.
 *
 * The backend checks Ollama on localhost and returns plain JSON:
 *   { "connected": true|false, "model": "..." }
 *
 * If the backend is not reachable, we return connected:false (disconnected)
 * with the configured model name so the UI can still show the model.
 */
export async function checkOllamaConnection() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OLLAMA_CONFIG.timeoutMs);

  try {
    const response = await fetch(`${BACKEND_BASE_URL}/ollama/status`, {
      method: 'GET',
      signal: controller.signal,
      headers: { 'Accept': 'application/json' },
    });

    if (!response.ok) {
      return { connected: false, model: OLLAMA_CONFIG.model };
    }

    const data = await response.json();
    return {
      connected: data?.connected === true,
      model: typeof data?.model === 'string' && data.model.trim()
        ? data.model
        : OLLAMA_CONFIG.model,
    };
  } catch (_err) {
    // Backend not running / network error / timeout -> treat as disconnected.
    return { connected: false, model: OLLAMA_CONFIG.model };
  } finally {
    clearTimeout(timer);
  }
}
