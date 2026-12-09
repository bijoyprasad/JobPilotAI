export function createResumeRecord({ id, file }) {
  return {
    id,
    name: file.name,
    type: file.type || '',
    size: file.size,
    uploadedAt: Date.now(),
    blob: file,
  };
}
