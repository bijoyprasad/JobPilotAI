import { getByKey, putValue } from '../../../core/db/indexeddb.js';

const STORE_NAME = 'parsedResumes';

export async function getParsedResume(resumeId) {
  return getByKey(STORE_NAME, resumeId);
}

export async function saveParsedResume(resumeId, data) {
  return putValue(STORE_NAME, { resumeId, data, updatedAt: Date.now() });
}
