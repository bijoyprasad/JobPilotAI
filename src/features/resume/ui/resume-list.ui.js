import { escapeHtml } from '../../../core/ui/dom.js';
import { showToast } from '../../../core/ui/toast.js';
import { formatBytes, formatDate, getExtension } from '../../../core/utils/format.js';
import { deleteResume, getResume } from '../data/resume.repository.js';

const CLICK_DELAY = 220;

export function createResumeListController({ getState, setSelectedId, persistSelectedId, onSelectionChange }) {
  let clickTimer = null;

  function cancelScheduledSelect() {
    if (clickTimer) {
      clearTimeout(clickTimer);
      clickTimer = null;
    }
  }

  function scheduleSelect(id) {
    cancelScheduledSelect();
    clickTimer = setTimeout(async () => {
      await selectResume(id);
      clickTimer = null;
    }, CLICK_DELAY);
  }

  function updateActionsVisibility() {
    const autoFillBtn = document.getElementById('autoFillBtn');
    const { resumes, selectedId } = getState();
    const hasSelection = Boolean(selectedId && resumes.some((r) => r.id === selectedId));
    // Read Page works without a resume, so the action row is always visible;
    // only Auto Fill waits for a selected resume.
    if (autoFillBtn) autoFillBtn.style.display = hasSelection ? '' : 'none';
    document.body.classList.add('has-actions');
  }

  function updateSelectionUI() {
    const { selectedId } = getState();
    const cards = document.querySelectorAll('.resume-card');
    cards.forEach((card) => {
      const isSelected = card.dataset.id === selectedId;
      card.classList.toggle('selected', isSelected);
      card.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    });
    updateActionsVisibility();
  }

  async function selectResume(id) {
    setSelectedId(id);
    updateSelectionUI();
    await persistSelectedId(id);
    if (onSelectionChange) onSelectionChange(id);
  }

  async function handleDeleteResume(id) {
    const { resumes } = getState();
    const target = resumes.find((r) => r.id === id);
    try {
      await deleteResume(id);
      const next = resumes.filter((r) => r.id !== id);
      getState().resumes = next;

      if (getState().selectedId === id) {
        setSelectedId(null);
        await persistSelectedId(null);
      }

      render();
      if (target) showToast(`Deleted "${target.name}".`);
    } catch (err) {
      console.error('JobPilot AI: delete failed', err);
      showToast('Could not delete the resume. Please try again.', 'error');
    }
  }

  function openPdfInNewTab(blob) {
    const url = URL.createObjectURL(blob);
    chrome.tabs.create({ url }, () => {
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'resume';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleOpenResume(id) {
    await selectResume(id);
    const { resumes } = getState();
    const resume = resumes.find((r) => r.id === id);
    if (!resume) return;
    const ext = getExtension(resume.name);

    try {
      const record = await getResume(id);
      const blob = record && record.blob ? record.blob : null;
      if (!blob) {
        showToast('Could not open this file. The stored data is missing.', 'error');
        return;
      }

      if (ext === 'pdf') {
        openPdfInNewTab(blob);
      } else if (ext === 'doc' || ext === 'docx') {
        downloadBlob(blob, resume.name);
        showToast("Word files can't be previewed, downloaded instead");
      } else {
        downloadBlob(blob, resume.name);
      }
    } catch (err) {
      console.error('JobPilot AI: open failed', err);
      showToast('Could not open the file. Please try again.', 'error');
    }
  }

  function render() {
    const section = document.getElementById('resumesSection');
    const list = document.getElementById('resumeList');
    if (!section || !list) return;

    const { resumes, selectedId } = getState();
    list.innerHTML = '';

    if (!resumes.length) {
      section.hidden = true;
      updateActionsVisibility();
      return;
    }

    section.hidden = false;

    for (const resume of resumes) {
      const card = document.createElement('div');
      card.className = 'resume-card' + (resume.id === selectedId ? ' selected' : '');
      card.dataset.id = resume.id;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', `Select resume ${resume.name}`);
      card.setAttribute('aria-pressed', resume.id === selectedId ? 'true' : 'false');

      const ext = getExtension(resume.name) || 'file';
      const meta = `${formatDate(resume.uploadedAt)} · ${formatBytes(resume.size)}`;

      card.innerHTML = `
        <div class="resume-badge" aria-hidden="true">${escapeHtml(ext)}</div>
        <div class="resume-info">
          <div class="resume-name" title="${escapeHtml(resume.name)}">${escapeHtml(resume.name)}</div>
          <div class="resume-meta">${escapeHtml(meta)}</div>
        </div>
        <button class="resume-delete" type="button" aria-label="Delete ${escapeHtml(resume.name)}" title="Delete">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
          </svg>
        </button>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('.resume-delete')) return;
        scheduleSelect(resume.id);
      });

      card.addEventListener('dblclick', (e) => {
        if (e.target.closest('.resume-delete')) return;
        cancelScheduledSelect();
        handleOpenResume(resume.id);
      });

      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target.closest('.resume-delete')) return;
          e.preventDefault();
          scheduleSelect(resume.id);
        }
      });

      const deleteBtn = card.querySelector('.resume-delete');
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        cancelScheduledSelect();
        handleDeleteResume(resume.id);
      });
      deleteBtn.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        e.preventDefault();
      });

      list.appendChild(card);
    }

    updateActionsVisibility();
  }

  return { render, updateSelectionUI, updateActionsVisibility, selectResume };
}
