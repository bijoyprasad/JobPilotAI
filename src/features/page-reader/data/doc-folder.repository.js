import { deleteByKey, getByKey, putValue } from '../../../core/db/indexeddb.js';

const STORE_NAME = 'settings';
const DOC_DIR_HANDLE_KEY = 'docDirHandle';

export async function getDocFolderHandle() {
  const record = await getByKey(STORE_NAME, DOC_DIR_HANDLE_KEY);
  if (!record) return null;
  // Stored as { key, handle }.
  return record.handle || null;
}

export async function saveDocFolderHandle(handle) {
  await putValue(STORE_NAME, { key: DOC_DIR_HANDLE_KEY, handle });
}

export async function clearDocFolderHandle() {
  await deleteByKey(STORE_NAME, DOC_DIR_HANDLE_KEY);
}
