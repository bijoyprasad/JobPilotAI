/**
 * Typed message helpers for panel <-> background <-> content scripts.
 */

export function sendRuntimeMessage(type, payload = {}) {
  return chrome.runtime.sendMessage({ type, payload });
}

export async function sendMessageToActiveTab(type, payload = {}) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || typeof tab.id !== 'number') {
    throw new Error('No active tab found.');
  }
  return chrome.tabs.sendMessage(tab.id, { type, payload });
}

export function addRuntimeMessageListener(handlers) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const type = message && message.type;
    const handler = handlers[type];
    if (!handler) return false;

    Promise.resolve(handler(message.payload || {}, sender))
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({
        ok: false,
        error: { message: error?.message || String(error), code: error?.code },
      }));
    return true; // async response
  });
}
