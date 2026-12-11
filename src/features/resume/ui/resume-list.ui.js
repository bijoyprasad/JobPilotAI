import { escapeHtml } from '../../../core/ui/dom.js';
import { showToast } from '../../../core/ui/toast.js';
import { formatBytes, formatDate, getExtension } from '../../../core/utils/format.js';
import { deleteResume, getResume } from '../data/resume.repository.js';

const CLICK_DELAY = 220;

export function createResumeListController({
  getState,
  setSelectedId,
  persistSelectedId,
  onSelectionChange,
  onParseResume,
}) {
  let clickTimer = null;
  let focusExpandId = null;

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
      getState().expandedIds.delete(id);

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

  function parseStateMarkup(resume, { isParsed, isParsing, isFailed, parseBusy }) {
    if (isParsing) {
      return `
        <div class="resume-status parsing">
          <span class="spinner spinner-sm" aria-hidden="true"></span>
          <span class="resume-status-label">Parsing…</span>
        </div>
      `;
    }

    if (isParsed) {
      return `
        <div class="resume-status parsed">
          <span class="resume-status-dot" aria-hidden="true"></span>
          <span class="resume-status-label">Parsed</span>
        </div>
      `;
    }

    const action = isFailed ? 'Retry' : 'Parse';
    const label = isFailed ? 'Parse failed' : 'Not parsed';
    const disabled = parseBusy
      ? ' disabled title="Wait for the current resume to finish parsing"'
      : '';
    const ariaLabel = isFailed
      ? `Retry parsing ${resume.name}`
      : `Parse resume ${resume.name}`;

    return `
      <div class="resume-status${isFailed ? ' failed' : ''}">
        <span class="resume-status-dot" aria-hidden="true"></span>
        <span class="resume-status-label">${label}</span>
        <button class="resume-parse" type="button" aria-label="${escapeHtml(ariaLabel)}"${disabled}>${action}</button>
      </div>
    `;
  }

  function toggleExpanded(id) {
    const { expandedIds } = getState();
    if (expandedIds.has(id)) {
      expandedIds.delete(id);
    } else {
      expandedIds.add(id);
    }
    focusExpandId = id;
    render();
  }

  function render() {
    const section = document.getElementById('resumesSection');
    const list = document.getElementById('resumeList');
    if (!section || !list) return;

    const {
      resumes,
      selectedId,
      parsedIds = new Set(),
      parsingIds = new Set(),
      failedIds = new Set(),
      expandedIds = new Set(),
    } = getState();
    const parseBusy = parsingIds.size > 0;
    list.innerHTML = '';

    if (!resumes.length) {
      section.hidden = true;
      focusExpandId = null;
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
      const isParsing = parsingIds.has(resume.id);
      const isExpanded = expandedIds.has(resume.id);
      const detailsId = `resume-details-${resume.id}`;
      const toggleLabel = `${isExpanded ? 'Collapse' : 'Expand'} actions for ${resume.name}`;
      const status = parseStateMarkup(resume, {
        isParsed: parsedIds.has(resume.id),
        isParsing,
        isFailed: failedIds.has(resume.id),
        parseBusy,
      });

      card.innerHTML = `
        <div class="resume-badge" aria-hidden="true">${escapeHtml(ext)}</div>
        <div class="resume-info">
          <div class="resume-name" title="${escapeHtml(resume.name)}">${escapeHtml(resume.name)}</div>
          <div class="resume-meta-row">
            <div class="resume-meta">${escapeHtml(meta)}</div>
            <button class="resume-expand" type="button" aria-expanded="${isExpanded ? 'true' : 'false'}" aria-controls="${escapeHtml(detailsId)}" aria-label="${escapeHtml(toggleLabel)}" title="${escapeHtml(toggleLabel)}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="m6 9 6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </button>
          </div>
          <div class="resume-details" id="${escapeHtml(detailsId)}"${isExpanded ? '' : ' hidden'}>
            <div class="resume-details-main">${status}</div>
            <button class="resume-delete-text" type="button" aria-label="Delete ${escapeHtml(resume.name)}">Delete</button>
          </div>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('.resume-expand, .resume-details')) return;
        scheduleSelect(resume.id);
      });

      card.addEventListener('dblclick', (e) => {
        if (e.target.closest('.resume-expand, .resume-details')) return;
        cancelScheduledSelect();
        handleOpenResume(resume.id);
      });

      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target.closest('.resume-expand, .resume-details')) return;
          e.preventDefault();
          scheduleSelect(resume.id);
        }
      });

      const expandBtn = card.querySelector('.resume-expand');
      expandBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        cancelScheduledSelect();
        toggleExpanded(resume.id);
      });
      expandBtn.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        e.preventDefault();
      });

      const deleteBtn = card.querySelector('.resume-delete-text');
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

      const parseBtn = card.querySelector('.resume-parse');
      if (parseBtn) {
        parseBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          cancelScheduledSelect();
          if (onParseResume) onParseResume(resume.id);
        });
        parseBtn.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          e.preventDefault();
        });
      }

      list.appendChild(card);
    }

    // Re-rendering replaces the chevron, so keep keyboard focus on it.
    if (focusExpandId) {
      const focusedCard = list.querySelector(
        `.resume-card[data-id="${CSS.escape(focusExpandId)}"]`
      );
      const focusedBtn = focusedCard ? focusedCard.querySelector('.resume-expand') : null;
      focusExpandId = null;
      if (focusedBtn) focusedBtn.focus();
    }

    updateActionsVisibility();
  }

  return { render, updateSelectionUI, updateActionsVisibility, selectResume };
}
