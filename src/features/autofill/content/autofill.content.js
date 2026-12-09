// Phase 3 content-script entry (thin loader / orchestrator). Injected on demand.
(() => {
  if (window.__JOBPILOT_AUTOFILL_LOADED__) return;
  window.__JOBPILOT_AUTOFILL_LOADED__ = true;
  // Real implementation added in Phase 3.
})();
