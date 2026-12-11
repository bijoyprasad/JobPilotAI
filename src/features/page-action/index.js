import { getActiveTab } from '../page-reader/index.js';

// The page's own Next/Submit button, mirrored in the side panel.
const REFRESH_AFTER_CLICK_MS = 1000;

let current = null; // { tabId, frameId, label }
let refreshing = false;

/**
 * Injected into the page: find the primary forward action, optionally click it.
 * Self-contained on purpose (executeScript serializes this function).
 */
function pageAction(options) {
  const click = !!(options && options.click);
  const wantLabel = options && typeof options.label === 'string' ? options.label : '';

  const NEXT_WORDS = ['next', 'continue', 'proceed', 'save and continue', 'save & continue'];
  const SUBMIT_WORDS = ['submit', 'apply', 'send application', 'finish', 'complete'];

  function isVisible(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  }

  function labelOf(el) {
    const raw = el.tagName === 'INPUT' ? el.value : el.innerText;
    return String(raw || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
  }

  const candidates = [];
  const nodes = document.querySelectorAll(
    'button, input[type="submit"], input[type="button"], [role="button"], a[href]'
  );
  for (const el of nodes) {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || !isVisible(el)) continue;
    const label = labelOf(el);
    if (!label) continue;
    const lower = label.toLowerCase();
    const nextHit = NEXT_WORDS.some((word) => lower.includes(word));
    const submitHit = SUBMIT_WORDS.some((word) => lower.includes(word));
    if (!nextHit && !submitHit) continue;
    const score =
      (submitHit ? 2 : 0) +
      (nextHit ? 1 : 0) +
      (el.closest('form') ? 1 : 0) +
      (String(el.type).toLowerCase() === 'submit' ? 1 : 0);
    candidates.push({ el, label, score });
  }

  if (!candidates.length) return null;

  // An exact label match wins: the panel saw this text a moment ago.
  const exact = wantLabel ? candidates.filter((item) => item.label === wantLabel) : [];
  const pool = exact.length ? exact : candidates;
  let best = pool[0];
  for (const item of pool) {
    if (item.score >= best.score) best = item;
  }

  if (click) best.el.click();
  return { label: best.label, score: best.score };
}

function setButton(label) {
  const btn = document.getElementById('nextActionBtn');
  const text = document.getElementById('nextActionLabel');
  if (!btn || !text) return;
  btn.disabled = false;
  if (!label) {
    btn.hidden = true;
    return;
  }
  text.textContent = label;
  btn.hidden = false;
}

export async function refreshNextAction() {
  if (refreshing) return;
  refreshing = true;
  try {
    const tab = await getActiveTab();
    if (!tab) {
      current = null;
      setButton('');
      return;
    }

    let results;
    try {
      results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: pageAction,
        args: [{ click: false }],
      });
    } catch (_allFramesError) {
      // One frame refusing injection must not hide an action in another frame.
      results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: pageAction,
        args: [{ click: false }],
      });
    }

    let best = null;
    for (const item of results || []) {
      if (!item || item.error || !item.result) continue;
      if (!best || item.result.score > best.result.score) {
        best = { frameId: item.frameId, result: item.result };
      }
    }

    current = best
      ? { tabId: tab.id, frameId: best.frameId, label: best.result.label }
      : null;
    setButton(current ? current.label : '');
  } catch (_err) {
    // Restricted pages, no tab, revoked permission: just hide the button.
    current = null;
    setButton('');
  } finally {
    refreshing = false;
  }
}

async function clickNextAction() {
  if (!current) return;
  const { tabId, frameId, label } = current;
  const btn = document.getElementById('nextActionBtn');
  if (btn) btn.disabled = true;

  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: pageAction,
      args: [{ click: true, label }],
    });
  } catch (err) {
    console.error('JobPilot AI: next action click failed', err);
    await refreshNextAction();
    return;
  }

  setTimeout(() => {
    void refreshNextAction();
  }, REFRESH_AFTER_CLICK_MS);
}

export function initNextActionButton() {
  const btn = document.getElementById('nextActionBtn');
  if (!btn) return;

  btn.addEventListener('click', () => {
    void clickNextAction();
  });

  void refreshNextAction();
  chrome.tabs.onActivated.addListener(() => {
    void refreshNextAction();
  });
  chrome.tabs.onUpdated.addListener((_tabId, info) => {
    if (info.status === 'complete') void refreshNextAction();
  });
}
