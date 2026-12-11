import { initThemeToggle } from '../features/theme/index.js';
import { initConnectionStatusUI } from '../features/ollama/index.js';
import {
  initUploadCard,
  createResumeListController,
  getAllResumes,
  getAllParsedResumes,
  getParsedResume,
  deleteParsedResume,
  PARSER_VERSION,
} from '../features/resume/index.js';
import { initNextActionButton, refreshNextAction } from '../features/page-action/index.js';
import { autoFill, parseResume } from '../features/autofill/domain/autofill.service.js';
import { initDebugTools } from '../features/autofill/dev/debug-tools.js';
import { getSetting, removeSetting, setSetting } from '../core/storage/settings.js';
import { showToast } from '../core/ui/toast.js';
import { DevSchemaError } from '../core/db/indexeddb.js';

const SELECTED_KEY = 'selectedResumeId';

let autoFillRunning = false;

// LLM timer: next to "Connected", visible only while an AI call runs, then
// stays for a minute so the user can read the final time.
const LLM_TIMER_LINGER_MS = 60 * 1000;

let llmTimerInterval = null;
let llmTimerHideTimeout = null;
let llmStartedAt = 0;
let llmRunning = false;

function renderLlmTimer(ms) {
  const el = document.getElementById('llmTimer');
  if (!el) return;
  const seconds = Math.round(ms / 100) / 10;
  if (!seconds) {
    // 0.0s is not worth showing.
    el.hidden = true;
    return;
  }
  el.textContent = `${seconds.toFixed(1)}s`;
  el.hidden = false;
}

function startLlmTimer() {
  if (llmTimerHideTimeout) {
    clearTimeout(llmTimerHideTimeout);
    llmTimerHideTimeout = null;
  }
  clearInterval(llmTimerInterval);
  llmRunning = true;
  llmStartedAt = performance.now();
  renderLlmTimer(0);
  llmTimerInterval = setInterval(() => {
    renderLlmTimer(performance.now() - llmStartedAt);
  }, 100);
}

function stopLlmTimer() {
  if (!llmRunning) return;
  llmRunning = false;
  clearInterval(llmTimerInterval);
  llmTimerInterval = null;
  renderLlmTimer(performance.now() - llmStartedAt);
  if (llmTimerHideTimeout) clearTimeout(llmTimerHideTimeout);
  llmTimerHideTimeout = setTimeout(() => {
    const el = document.getElementById('llmTimer');
    if (el) el.hidden = true;
    llmTimerHideTimeout = null;
  }, LLM_TIMER_LINGER_MS);
}

// The backend sends these only when it actually calls the LLM (a cached parse
// sends "Using saved resume data" instead, so no timer appears).
const LLM_STATUS_MESSAGES = new Set([
  'Parsing resume with AI...',
  'Answering form fields with AI...',
]);

function onLlmStatus(text) {
  if (LLM_STATUS_MESSAGES.has(text)) startLlmTimer();
}

const state = {
  resumes: [],
  selectedId: null,
  parsedIds: new Set(),
  parsingIds: new Set(),
  failedIds: new Set(),
  expandedIds: new Set(),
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

function syncAutoFillButton() {
  const btn = document.getElementById('autoFillBtn');
  if (!btn) return;
  const parsing = state.parsingIds.size > 0;
  btn.classList.toggle('is-loading', autoFillRunning);
  btn.disabled = autoFillRunning || parsing;
  btn.setAttribute('aria-busy', autoFillRunning ? 'true' : 'false');
  btn.title = !autoFillRunning && parsing ? 'Wait for parsing to finish' : '';
}

function setupAutoFillButton() {
  const autoFillBtn = document.getElementById('autoFillBtn');
  if (!autoFillBtn) return;

  autoFillBtn.addEventListener('click', () => {
    if (autoFillBtn.disabled) return;

    const { resumes, selectedId, parsedIds, parsingIds } = state;
    if (!selectedId || !resumes.some((r) => r.id === selectedId)) {
      showToast('Select a resume first', 'error');
      return;
    }
    if (parsingIds.has(selectedId)) {
      showToast('Wait for this resume to finish parsing', 'error');
      return;
    }
    // Auto Fill never parses: the resume must be parsed from its tile first.
    if (!parsedIds.has(selectedId)) {
      showToast('Parse this resume first', 'error');
      return;
    }
    void runAutoFill(selectedId);
  });

  syncAutoFillButton();
}

async function runAutoFill(resumeId) {
  if (autoFillRunning) return;
  autoFillRunning = true;
  syncAutoFillButton();
  try {
    await autoFill(resumeId, onLlmStatus);
  } finally {
    autoFillRunning = false;
    stopLlmTimer();
    syncAutoFillButton();
    // The page may have moved to new fields after a fill.
    void refreshNextAction();
  }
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
    onParseResume: (id) => {
      void handleParseResume(id);
    },
  });

  async function handleParseResume(id) {
    const resume = state.resumes.find((r) => r.id === id);
    if (state.parsingIds.size > 0 || !resume) return;

    state.failedIds.delete(id);
    state.parsingIds.add(id);
    resumeList.render();
    syncAutoFillButton();

    const result = await parseResume(id, resume.name, onLlmStatus);
    stopLlmTimer();

    state.parsingIds.delete(id);
    const stillExists = state.resumes.some((r) => r.id === id);
    if (result.ok && stillExists) {
      // Confirm the record exists: a parse the browser could not store is not
      // "Parsed", even though the backend finished.
      const stored = await getParsedResume(id).catch(() => null);
      if (stored && stored.parserVersion === PARSER_VERSION) {
        state.parsedIds.add(id);
        state.failedIds.delete(id);
        showToast('Resume parsed and saved.');
      } else {
        state.failedIds.add(id);
        showToast('Resume parsed but could not be saved. Try again.', 'error');
      }
    } else if (result.ok) {
      // Deleted mid-parse: do not keep parsed data for a resume that is gone.
      await deleteParsedResume(id);
    } else {
      state.failedIds.add(id);
    }
    resumeList.render();
    syncAutoFillButton();
  }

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

  initNextActionButton();
  setupAutoFillButton();
  initDebugTools();

  try {
    const [resumes, selectedId, parsed] = await Promise.all([
      getAllResumes(),
      loadSelectedId(),
      getAllParsedResumes(),
    ]);
    state.resumes = resumes;
    state.parsedIds = new Set(
      parsed
        .filter((record) => record.parserVersion === PARSER_VERSION)
        .map((record) => record.resumeId)
    );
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
