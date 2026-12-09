export const MAX_RESUME_SIZE = 5 * 1024 * 1024; // 5 MB
export const ACCEPTED_EXTENSIONS = ['pdf', 'doc', 'docx'];

export function getResumeExtension(name) {
  const parts = String(name || '').toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() : '';
}

export function validateResumeFile(file) {
  const ext = getResumeExtension(file.name);
  if (!ACCEPTED_EXTENSIONS.includes(ext)) {
    return { ok: false, reason: 'Unsupported file type. Use PDF, DOC, or DOCX.' };
  }
  if (file.size > MAX_RESUME_SIZE) {
    return { ok: false, reason: 'File is larger than 5 MB.' };
  }
  return { ok: true, ext };
}

export function isDuplicateResume(file, existingResumes) {
  return existingResumes.some((r) => r.name === file.name && r.size === file.size);
}
