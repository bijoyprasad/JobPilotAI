import { deleteByKey, getAll, getByKey, putValue } from '../../../core/db/indexeddb.js';

const STORE_NAME = 'resumes';

export async function getAllResumes() {
  const items = await getAll(STORE_NAME);
  // The list UI only needs metadata; never hold every resume file in memory.
  // The blob is fetched on demand by getResume(id) when opening a file.
  return items
    .map(({ blob: _blob, ...meta }) => meta)
    .sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
}

export async function getResume(id) {
  return getByKey(STORE_NAME, id);
}

export async function saveResume(record) {
  return putValue(STORE_NAME, record);
}

export async function deleteResume(id) {
  // Also drop the cached parse so deleted resumes leave no data behind.
  await deleteByKey('parsedResumes', id);
  return deleteByKey(STORE_NAME, id);
}
