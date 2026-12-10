// Background service worker for JobPilot AI.
// - Opens the side panel on toolbar click.
// - Message routing will be expanded in later phases.

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error('JobPilot AI: sidePanel setup failed', error));
