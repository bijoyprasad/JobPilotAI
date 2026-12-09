/**
 * chrome.storage.local wrapper for small settings (theme, selected resume id, etc.).
 * File System Access handles are stored in IndexedDB (not here) because they are not JSON-cloneable.
 */

export async function getSetting(key) {
  try {
    const result = await chrome.storage.local.get(key);
    return result ? result[key] : undefined;
  } catch (_err) {
    return undefined;
  }
}

export async function setSetting(key, value) {
  try {
    await chrome.storage.local.set({ [key]: value });
  } catch (_err) {
    // Ignore storage write failures; caller can continue with in-memory state.
  }
}

export async function removeSetting(key) {
  try {
    await chrome.storage.local.remove(key);
  } catch (_err) {
    // Ignore.
  }
}
