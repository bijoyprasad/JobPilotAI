import { showToast } from '../../core/ui/toast.js';
import { buildMarkdown } from './domain/markdown-builder.js';
import { resolveDocFolderForWrite, writeMarkdownFile } from './data/markdown-writer.js';

const RESTRICTED_PROTOCOLS = [
  'chrome:',
  'chrome-extension:',
  'edge:',
  'about:',
  'devtools:',
  'view-source:',
];

const RESTRICTED_HOSTS = new Set([
  'chrome.google.com', // includes /webstore
  'chromewebstore.google.com',
]);

// Hard cap so a giant form can't send megabytes of JSON to the backend.
const MAX_FIELDS = 200;

function getRestrictedReason(url) {
  // Undefined/unknown URL must NOT be treated as restricted; caller should try injection.
  if (typeof url !== 'string' || !url.trim()) return null;

  const lower = url.toLowerCase();
  if (lower.startsWith('file:')) {
    return "Enable 'Allow access to file URLs' for this extension";
  }

  for (const protocol of RESTRICTED_PROTOCOLS) {
    if (lower.startsWith(protocol)) {
      return "This page can't be read";
    }
  }

  try {
    const parsed = new URL(url);
    if (RESTRICTED_HOSTS.has(parsed.hostname)) {
      // chrome.google.com/webstore and chromewebstore.google.com
      if (parsed.hostname === 'chromewebstore.google.com' || parsed.pathname.startsWith('/webstore')) {
        return "This page can't be read";
      }
    }
  } catch (_err) {
    // If URL can't be parsed but is present, don't guess; let injection try.
    return null;
  }

  return null;
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = tabs && tabs[0];
  if (!tab || typeof tab.id !== 'number') {
    return null;
  }
  return tab;
}

function flattenFrameResults(injectionResults) {
  const frames = [];
  for (const item of injectionResults || []) {
    if (!item || item.error) continue;
    const result = item.result;
    if (!result || !Array.isArray(result.fields)) continue;
    frames.push({
      frameId: item.frameId,
      frameUrl: result.url || '',
      title: result.title || '',
      url: result.url || '',
      fields: result.fields,
    });
  }
  return frames;
}

export function mergeFrameFields(frames) {
  const all = [];
  const seen = new Set();
  let dropped = 0;

  for (const frame of frames) {
    for (const field of frame.fields || []) {
      // Ensure frame URL/id are present on field. frameId is needed later so the
      // autofill handler can target the right frame (filler will use frame_id + selector).
      const withFrame = {
        ...field,
        frameId: frame.frameId,
        frameUrl: field.frameUrl || frame.frameUrl || '',
      };
      // Deduplicate across frames (rare but safe): frameUrl + selector + name + id + type + groupKey
      const key = [
        withFrame.frameUrl,
        withFrame.groupKey || '',
        withFrame.selector || '',
        withFrame.name || '',
        withFrame.id || '',
        withFrame.type || '',
        withFrame.title || '',
      ].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      if (all.length >= MAX_FIELDS) {
        dropped += 1;
        continue;
      }
      all.push(withFrame);
    }
  }

  if (dropped > 0) {
    console.warn(`JobPilot AI: page has more than ${MAX_FIELDS} fields; dropped ${dropped}.`);
  }
  return all;
}

function pickBestPageMeta(frames, activeTabUrl) {
  // Prefer top-level-like frame (frameId 0) or URL matching active tab.
  const byTop = frames.find((f) => f.frameId === 0);
  if (byTop) return { title: byTop.title || '', url: byTop.url || activeTabUrl || '' };
  const byUrl = frames.find((f) => f.url && activeTabUrl && f.url === activeTabUrl);
  if (byUrl) return { title: byUrl.title || '', url: byUrl.url || activeTabUrl || '' };
  if (frames[0]) return { title: frames[0].title || '', url: frames[0].url || activeTabUrl || '' };
  return { title: '', url: activeTabUrl || '' };
}

async function injectPageReader(tabId) {
  const script = { files: ['src/features/page-reader/content/page-reader.content.js'] };

  // Try all frames first. If one frame fails, the whole call can reject; retry main frame only.
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      ...script,
    });
    return { results, mode: 'allFrames' };
  } catch (allFramesError) {
    console.warn('JobPilot AI: Read Page allFrames injection failed, retrying main frame only.', allFramesError);
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        ...script,
      });
      return { results, mode: 'mainFrame', fallbackFrom: allFramesError };
    } catch (mainFrameError) {
      // Preserve the original all-frames error context but throw the actionable one.
      mainFrameError.cause = mainFrameError.cause || allFramesError;
      throw mainFrameError;
    }
  }
}

/**
 * Read the active page's form fields as JSON (no folder picker, no markdown file).
 * Uses the SAME injection/detection/merge code as Read Page.
 *
 * Returns:
 * - { ok: true, page: { url, title }, fields: [...], tabId, mode }
 * - { ok: false, code, message, tab? }
 */
export async function readActivePageFields() {
  // 1) Find active tab (last focused window; side panel has its own window context).
  const tab = await getActiveTab();
  if (!tab) {
    return { ok: false, code: 'no_active_tab', message: 'No active tab found' };
  }

  const tabUrl = typeof tab.url === 'string' ? tab.url : '';
  const restrictedReason = getRestrictedReason(tabUrl);
  if (restrictedReason) {
    return { ok: false, code: 'restricted_page', message: restrictedReason, tab };
  }

  // 2) Inject content script (same as Read Page). If tab.url was undefined, we still try.
  let injection;
  try {
    injection = await injectPageReader(tab.id);
  } catch (err) {
    console.error('JobPilot AI: page read injection failed', {
      message: err?.message,
      stack: err?.stack,
      tabId: tab.id,
      tabUrl: tab.url,
    });
    const msg = err?.message || String(err);
    return { ok: false, code: 'page_unreadable', message: `Couldn't read this page: ${msg}`, tab, error: err };
  }

  const frames = flattenFrameResults(injection.results);
  if (frames.length === 0) {
    // Every frame errored or returned nothing. Do not report success with 0 fields —
    // that would overwrite the last good capture with an empty file.
    console.error('JobPilot AI: page read returned no usable frames', injection.results);
    return {
      ok: false,
      code: 'page_unreadable',
      message: "Couldn't read this page: no frames responded",
      tab,
    };
  }
  const mergedFields = mergeFrameFields(frames);
  const meta = pickBestPageMeta(frames, tabUrl);

  // Plain JSON result (no markdown, no file write).
  return {
    ok: true,
    page: {
      url: meta.url || tabUrl,
      title: meta.title || tab.title || '',
    },
    fields: mergedFields,
    tabId: tab.id,
    mode: injection.mode,
  };
}

export async function readActivePageToMarkdown() {
  // 1) Resolve output folder FIRST (user activation context from click).
  let folderHandle;
  try {
    folderHandle = await resolveDocFolderForWrite();
  } catch (err) {
    if (err && err.code === 'FOLDER_PICK_CANCELED') {
      showToast('No folder selected');
      return { ok: false, canceled: true };
    }
    if (err && err.code === 'WRONG_FOLDER_SELECTED') {
      showToast(err.message, 'error');
      return { ok: false, wrongFolder: true };
    }
    throw err;
  }

  // 2) Read active page fields using the same detection code as the autofill tool.
  const readResult = await readActivePageFields();

  if (!readResult.ok) {
    if (readResult.code === 'no_active_tab') {
      showToast('No active tab found');
      return { ok: false, noTab: true };
    }
    if (readResult.code === 'restricted_page') {
      showToast(readResult.message);
      return { ok: false, restricted: true };
    }
    // Injection/read failure: keep the same toast style as before.
    const msg = readResult.message || "Couldn't read this page.";
    showToast(msg, 'error');
    return { ok: false, error: readResult.error || new Error(msg) };
  }

  const { page, fields, mode } = readResult;

  // 3) Build markdown and overwrite last-read-page.md.
  const markdown = buildMarkdown({
    title: page.title || '',
    url: page.url || '',
    capturedAt: new Date(),
    fields,
  });

  const writeResult = await writeMarkdownFile({ folderHandle, content: markdown });

  // 5) Toast summary.
  const count = fields.length;
  showToast(`Saved ${count} field${count === 1 ? '' : 's'} to ${writeResult.folderName}/${writeResult.fileName}`);
  return { ok: true, count, fileName: writeResult.fileName, folderName: writeResult.folderName, mode };
}

export function initReadPageButton() {
  const btn = document.getElementById('readPageBtn');
  if (!btn) return;

  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      await readActivePageToMarkdown();
    } catch (err) {
      console.error('JobPilot AI: Read Page failed', err);
      const msg = err?.message || String(err) || 'Could not read this page.';
      showToast(`Couldn't read this page: ${msg}`, 'error');
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  });
}
