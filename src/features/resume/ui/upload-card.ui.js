import { showToast } from '../../../core/ui/toast.js';
import { makeId } from '../../../core/utils/id.js';
import { createResumeRecord } from '../domain/resume.model.js';
import { isDuplicateResume, validateResumeFile } from '../domain/resume-validator.js';
import { saveResume } from '../data/resume.repository.js';

export function initUploadCard({ getResumes, onResumesAdded }) {
  const uploadBtn = document.getElementById('uploadBtn');
  const fileInput = document.getElementById('fileInput');
  const dropZone = document.getElementById('dropZone');

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const existing = getResumes();
    const added = [];

    for (const file of files) {
      const validation = validateResumeFile(file);
      if (!validation.ok) {
        showToast(`"${file.name}": ${validation.reason}`, 'error');
        continue;
      }

      if (isDuplicateResume(file, existing.concat(added))) {
        // Ignore exact duplicates (same name and size) silently per spec.
        continue;
      }

      const record = createResumeRecord({ id: makeId('resume'), file });
      try {
        await saveResume(record);
        // Keep only metadata in UI state; the blob stays in IndexedDB.
        const { blob: _blob, ...meta } = record;
        added.push(meta);
      } catch (err) {
        console.error('JobPilot AI: save failed', err);
        showToast(`"${file.name}": Could not save the file.`, 'error');
      }
    }

    if (added.length > 0) {
      await onResumesAdded(added);
    }
  }

  if (uploadBtn && fileInput) {
    uploadBtn.addEventListener('click', (e) => {
      e.preventDefault();
      fileInput.click();
    });
  }

  if (fileInput) {
    fileInput.addEventListener('change', async () => {
      await handleFiles(fileInput.files);
      fileInput.value = '';
    });
  }

  if (dropZone) {
    ['dragenter', 'dragover'].forEach((eventName) => {
      dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'dragend'].forEach((eventName) => {
      dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (eventName === 'dragleave' && dropZone.contains(e.relatedTarget)) return;
        dropZone.classList.remove('drag-over');
      });
    });

    dropZone.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.remove('drag-over');
      await handleFiles(e.dataTransfer ? e.dataTransfer.files : null);
    });
  }
}
