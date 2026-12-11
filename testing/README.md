# Testing

Serve this folder over HTTP from the project root:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000/testing/test-form.html> with the extension's side panel open.

Why not `file://`: Chrome does not let `chrome.scripting` inject content scripts into
`file://` pages unless you manually enable "Allow access to file URLs" for the extension,
and the extension's host permissions do not cover the `file:` scheme. Serving over
`http://localhost` uses the normal `http://*/*` permission path, so Read Page and Auto Fill
behave like on a real site.

Reload the extension at `chrome://extensions` first, since content scripts are injected
from the updated files.
