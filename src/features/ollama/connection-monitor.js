import { checkOllamaConnection } from './ollama.client.js';

/**
 * Check Ollama connection on demand (used on panel open and on status click).
 */
export async function checkConnection() {
  return checkOllamaConnection();
}
