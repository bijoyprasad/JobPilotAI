/**
 * Read Page content-script entry (thin loader). Injected on demand via chrome.scripting.executeScript.
 * It reads the current frame and returns the result.
 */
(async () => {
  if (window.__JOBPILOT_PAGE_READER_RUNNING__) return null;
  window.__JOBPILOT_PAGE_READER_RUNNING__ = true;
  try {
    const base = chrome.runtime.getURL('src/features/page-reader/content/');
    const { collectPageFields } = await import(base + 'field-extractor.js');

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const maxWaitMs = 3000;
    const intervalMs = 300;
    const started = Date.now();

    let result = collectPageFields(document);
    while (result && Array.isArray(result.fields) && result.fields.length === 0 && (Date.now() - started) < maxWaitMs) {
      await sleep(intervalMs);
      result = collectPageFields(document);
    }
    return result;
  } finally {
    window.__JOBPILOT_PAGE_READER_RUNNING__ = false;
  }
})();
