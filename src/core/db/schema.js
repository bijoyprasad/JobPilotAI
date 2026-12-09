// Dev stage: version stays 1, no migrations. Add migrations here before the first production release.

export const DB_NAME = 'jobpilot';
export const DB_VERSION = 1;

export const STORES = {
  resumes: {
    keyPath: 'id',
    indexes: [
      { name: 'uploadedAt', keyPath: 'uploadedAt', options: { unique: false } },
    ],
  },
  parsedResumes: {
    keyPath: 'resumeId',
    indexes: [],
  },
  settings: {
    keyPath: 'key',
    indexes: [],
  },
};
