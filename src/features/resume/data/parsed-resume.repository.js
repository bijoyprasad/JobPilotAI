import { deleteByKey, getAll, getByKey, putValue } from '../../../core/db/indexeddb.js';

const STORE_NAME = 'parsedResumes';

/** All parse records. The panel is small; loading them is cheaper than N+1 reads. */
export async function getAllParsedResumes() {
  return getAll(STORE_NAME);
}

export async function getParsedResume(resumeId) {
  return getByKey(STORE_NAME, resumeId);
}

export async function saveParsedResume(record) {
  return putValue(STORE_NAME, record);
}

export async function deleteParsedResume(resumeId) {
  return deleteByKey(STORE_NAME, resumeId);
}
