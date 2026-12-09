// Background service worker for JobPilot AI.
// - Opens the side panel on toolbar click.
// - Message routing will be expanded in later phases.

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error('JobPilot AI: sidePanel setup failed', error));

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  // Phase 2+ will handle typed messages here.
  if (message.type === 'PING') {
    sendResponse({ ok: true, result: 'pong' });
    return false;
  }

  return false;
});
