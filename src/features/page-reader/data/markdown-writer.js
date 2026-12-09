import { clearDocFolderHandle, getDocFolderHandle, saveDocFolderHandle } from './doc-folder.repository.js';

const FILE_NAME = 'last-read-page.md';
// Fixed output location (per user request). User should pick this folder once.
const PREFERRED_FOLDER_NAME = 'docs';

function isPickerCanceled(err) {
  return err && (err.name === 'AbortError' || err.name === 'NotAllowedError' && /aborted|cancel/i.test(err.message || ''));
}

async function queryReadWritePermission(handle) {
  if (!handle || typeof handle.queryPermission !== 'function') return 'denied';
  try {
    return await handle.queryPermission({ mode: 'readwrite' });
  } catch (_err) {
    return 'prompt';
  }
}

async function requestReadWritePermission(handle) {
  if (!handle || typeof handle.requestPermission !== 'function') return 'denied';
  try {
    return await handle.requestPermission({ mode: 'readwrite' });
  } catch (err) {
    if (isPickerCanceled(err)) return 'denied';
    return 'denied';
  }
}

async function pickFolder() {
  if (typeof window.showDirectoryPicker !== 'function') {
    throw new Error('Folder picker is not supported in this browser context.');
  }
  // Must be triggered by the Read Page click (user activation).
  const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'jobpilot-docs' });
  return handle;
}

function isPreferredDocsHandle(handle) {
  return Boolean(handle && handle.name === PREFERRED_FOLDER_NAME);
}

async function getOrRequestFolderHandle() {
  let handle = await getDocFolderHandle();

  if (handle) {
    // Enforce fixed output folder name ("docs"). If an old handle points elsewhere, re-pick.
    if (!isPreferredDocsHandle(handle)) {
      await clearDocFolderHandle();
      handle = null;
    } else {
      let perm = await queryReadWritePermission(handle);
      if (perm === 'granted') return handle;

      // requestPermission must be called during user activation (click handler).
      perm = await requestReadWritePermission(handle);
      if (perm === 'granted') return handle;

      await clearDocFolderHandle();
      handle = null;
    }
  }

  try {
    const picked = await pickFolder();
    if (!isPreferredDocsHandle(picked)) {
      const err = new Error(`Please select the "${PREFERRED_FOLDER_NAME}" folder (${PREFERRED_FOLDER_NAME}/last-read-page.md).`);
      err.code = 'WRONG_FOLDER_SELECTED';
      throw err;
    }
    await saveDocFolderHandle(picked);
    return picked;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      const cancelError = new Error('No folder selected');
      cancelError.code = 'FOLDER_PICK_CANCELED';
      throw cancelError;
    }
    if (err && err.name === 'NotAllowedError') {
      const denied = new Error('Folder access was not granted.');
      denied.code = 'FOLDER_PERMISSION_DENIED';
      throw denied;
    }
    throw err;
  }
}

/**
 * Resolve folder handle (must be called from Read Page click handler for user activation).
 */
export async function resolveDocFolderForWrite() {
  return getOrRequestFolderHandle();
}

export async function writeMarkdownFile({ folderHandle, content }) {
  const handle = folderHandle || await getOrRequestFolderHandle();
  const fileHandle = await handle.getFileHandle(FILE_NAME, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(content);
  } finally {
    await writable.close();
  }
  return {
    fileName: FILE_NAME,
    folderName: handle.name || PREFERRED_FOLDER_NAME,
  };
}

export { FILE_NAME as READ_PAGE_FILE_NAME };
