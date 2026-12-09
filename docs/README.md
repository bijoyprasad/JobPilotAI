# doc/

This folder stores Markdown files generated from the **Read Page** feature.

- File naming: `<hostname>-<yyyyMMdd-HHmmss>.md`
- Contents: page metadata (title, URL, capture timestamp, field count) and a table of detected form fields.
- These files are generated locally by the extension (using the File System Access API). No data is uploaded.

If Read Page cannot write here (missing permission or invalid folder handle), the extension will ask the user to re-select the `JobPilotAI/doc` folder.
