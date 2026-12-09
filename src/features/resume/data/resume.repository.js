import { deleteByKey, getAll, getByKey, putValue } from '../../../core/db/indexeddb.js';

const STORE_NAME = 'resumes';

export async function getAllResumes() {
  const items = await getAll(STORE_NAME);
  return items.sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
}

export async function getResume(id) {
  return getByKey(STORE_NAME, id);
}

export async function saveResume(record) {
  return putValue(STORE_NAME, record);
}

export async function deleteResume(id) {
  return deleteByKey(STORE_NAME, id);
}
