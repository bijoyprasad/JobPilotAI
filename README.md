# JobPilot AI

JobPilot AI is a Chrome Manifest V3 side-panel extension (plain HTML/CSS/vanilla JS ES modules, no bundler) that helps manage resumes locally and (in later phases) read job pages and assist with autofill using a local Ollama instance.

## Current status (Phase 1 complete)
- Existing UI/behavior preserved after restructure: theme toggle (light/dark, persisted), resume upload (button + drag/drop), validation (PDF/DOC/DOCX, 5 MB max), duplicate ignore (same name+size), IndexedDB storage, resume list, select, delete, double-click open (PDF in new tab, DOC/DOCX download).
- "Read Page" and "Auto Fill" remain placeholders (toasts) in this phase.
- Ollama status remains a static placeholder in this phase (real check comes in Phase 2).
- Dev stage DB rule: IndexedDB schema stays at version 1 (no version-upgrade code). If schema changes during development, delete the local `jobpilot` DB and reload the extension.

## Architecture (feature-based, layered)

```text
JobPilotAI/
  manifest.json
  src/
    background/                 # service worker (side panel open + message routing)
    sidepanel/                  # side panel UI shell + bootstrap
      styles/                   # tokens/base/components/themes
    features/                   # feature modules (public API via index.js)
      resume/                   # upload/list/select/delete/open + storage
      page-reader/              # (Phase 2) field detection + markdown export
      autofill/                 # (Phase 3) mapping/filling (may depend on others)
      ollama/                   # (Phase 2) local Ollama status + client
      theme/                    # theme toggle/persistence
    core/                       # shared infrastructure (no feature deps)
      db/                       # IndexedDB open + schema (dev stage, version 1)
      storage/                  # chrome.storage.local wrapper
      ui/                       # toast/dom helpers
      utils/                    # format/id helpers
  assets/icons/                 # extension icons
  lib/                          # vendored third-party libs (Phase 3, pinned)
  docs/                         # generated Read Page markdown output (git-ignored)
  README.md
```

## Architecture rules (must follow)
- **Dependency direction:** `ui -> domain -> data -> core`. `core` depends on nothing.
- **Feature boundaries:** a feature must not import another feature's internal files; import only that feature's `index.js`.
- **Exception:** only `autofill` may depend on `resume`, `ollama`, and `page-reader` (via their public APIs).
- **One responsibility per file.** Naming: kebab-case with role suffixes (`.service.js`, `.repository.js`, `.ui.js`, `.model.js`, `.content.js`).
- **No business logic in HTML.** No inline scripts or inline event handlers (extension CSP).
- **Content scripts:** injected on demand with `chrome.scripting.executeScript` (permissions: `activeTab`, `scripting`), never declared for all pages. Because content scripts cannot be ES modules via manifest, each `*.content.js` is a thin loader/orchestrator and only required module paths are exposed via `web_accessible_resources`.
- **IndexedDB:** DB name stays `jobpilot`. Schema is defined in `src/core/db/schema.js` (dev stage: version stays at 1, no version-upgrade code).

## Permissions
- `sidePanel`, `storage`, `activeTab`, `scripting`
- `host_permissions`: `http://*/*` and `https://*/*` for Read Page content-script injection on normal pages (development stage; covers the local backend on `127.0.0.1`).
<!-- Before production, replace host_permissions with optional_host_permissions requested via chrome.permissions.request from the Read Page click. -->

## How to load the extension (unpacked)
1. Open Chrome and go to `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked**.
4. Select this project folder: `JobPilotAI/` (the folder containing `manifest.json`).
5. Click the **JobPilot AI** toolbar icon to open the side panel.

## Running the backend
```bash
.venv/bin/uvicorn backend.main:app --host 127.0.0.1 --port 8765
# Lock the WebSocket to your extension (recommended; read the id from chrome://extensions):
JOBPILOT_EXTENSION_ID=<your-extension-id> .venv/bin/uvicorn backend.main:app --host 127.0.0.1 --port 8765
```

## Automated tests
```bash
node --test tests/*.test.mjs                                   # field rules, field cap/dedupe
.venv/bin/python -m unittest discover -s backend/tests -t .    # protocol, origin gate
```

## Database (dev stage)
- IndexedDB version is permanently **1** during development (no version-upgrade code).
- Schema source of truth: `src/core/db/schema.js` (`DB_NAME`, `DB_VERSION`, `STORES`).
- When adding a new store/index in development: edit `schema.js` only, then manually delete the `jobpilot` DB in DevTools (Application > IndexedDB) or remove/reload the unpacked extension, and reopen the side panel.
- The app never deletes IndexedDB data automatically. If the schema is missing stores, it shows a `DevSchemaError` toast and logs the same message in the console.

## Manual smoke test (Phase 1)
- Panel opens with no extension errors.
- Theme toggle works and persists after reload.
- Upload PDF/DOC/DOCX by button and drag-drop; invalid type/>5MB shows toast.
- Resume list renders, select works, delete works.
- Double-click PDF opens in a new tab; double-click DOC/DOCX downloads.
- With a fresh DB, the panel opens and resumes can be uploaded/listed/deleted normally.
- With an old/broken local DB missing a store, the panel shows the DevSchemaError toast and logs the same message (no silent crash, no auto-delete).

## Notes / assumptions (Phase 1)
- The side panel HTML was renamed/moved to `src/sidepanel/index.html` (manifest updated) to match the target structure; behavior and UI were preserved.
- `lib/` is present but intentionally minimal for now; pdf.js/mammoth will be vendored in Phase 3.
- Development-stage DB reset is manual by design (no auto-delete logic).
