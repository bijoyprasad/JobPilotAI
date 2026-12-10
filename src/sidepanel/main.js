import { initThemeToggle } from '../features/theme/index.js';
import { initConnectionStatusUI } from '../features/ollama/index.js';
import { initUploadCard, createResumeListController, getAllResumes } from '../features/resume/index.js';
import { initReadPageButton } from '../features/page-reader/index.js';
import { runReadPageToolCall } from '../features/autofill/domain/autofill.service.js';
import { getSetting, removeSetting, setSetting } from '../core/storage/settings.js';
import { showToast } from '../core/ui/toast.js';
import { DevSchemaError } from '../core/db/indexeddb.js';

const SELECTED_KEY = 'selectedResumeId';

const state = {
  resumes: [],
  selectedId: null,
};

function getState() {
  return state;
}

function setSelectedId(id) {
  state.selectedId = id;
}

async function persistSelectedId(id) {
  if (id) {
    await setSetting(SELECTED_KEY, id);
  } else {
    await removeSetting(SELECTED_KEY);
  }
}

async function loadSelectedId() {
  const value = await getSetting(SELECTED_KEY);
  return typeof value === 'string' ? value : null;
}

function setupAutoFillButton() {
  const autoFillBtn = document.getElementById('autoFillBtn');
  if (!autoFillBtn) return;

  autoFillBtn.addEventListener('click', async () => {
    if (autoFillBtn.disabled) return;

    // Loading state while the tool call runs.
    const originalText = autoFillBtn.textContent;
    autoFillBtn.disabled = true;
    autoFillBtn.setAttribute('aria-busy', 'true');
    autoFillBtn.textContent = 'Reading page...';

    try {
      await runReadPageToolCall();
    } catch (err) {
      console.error('JobPilot AI: Auto Fill failed', err);
      const msg = err?.message || String(err);
      if (msg.toLowerCase().includes('server not running')) {
        showToast('Server not running', 'error');
      } else {
        showToast(msg || 'Auto Fill failed', 'error');
      }
    } finally {
      // Always restore the button.
      autoFillBtn.disabled = false;
      autoFillBtn.removeAttribute('aria-busy');
      autoFillBtn.textContent = originalText;
    }
  });
}

function handleInitError(err, resumeList) {
  console.error('JobPilot AI: init failed', err);
  if (err && (err.name === 'DevSchemaError' || err.code === 'DEV_SCHEMA_ERROR' || err instanceof DevSchemaError)) {
    showToast(err.message, 'error');
  } else {
    showToast('Could not load saved resumes.', 'error');
  }
  // Keep UI responsive even if DB is unavailable.
  try { resumeList.render(); } catch (_e) { /* ignore */ }
}

async function init() {
  await initThemeToggle();
  initConnectionStatusUI();

  const resumeList = createResumeListController({
    getState,
    setSelectedId,
    persistSelectedId,
  });

  initUploadCard({
    getResumes: () => state.resumes,
    onResumesAdded: async (added) => {
      // Newest first to match existing behavior.
      state.resumes.unshift(...added.sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0)));
      if (!state.selectedId && state.resumes.length > 0) {
        state.selectedId = state.resumes[0].id;
        await persistSelectedId(state.selectedId);
      }
      resumeList.render();
    },
  });

  initReadPageButton();
  setupAutoFillButton();

  try {
    const [resumes, selectedId] = await Promise.all([getAllResumes(), loadSelectedId()]);
    state.resumes = resumes;
    const exists = selectedId && state.resumes.some((r) => r.id === selectedId);
    state.selectedId = exists ? selectedId : null;
    if (selectedId && !exists) {
      await persistSelectedId(null);
    }
    resumeList.render();
  } catch (err) {
    handleInitError(err, resumeList);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  init().catch((err) => {
    console.error('JobPilot AI: init failed', err);
    if (err && (err.name === 'DevSchemaError' || err.code === 'DEV_SCHEMA_ERROR')) {
      showToast(err.message, 'error');
    }
  });
});
