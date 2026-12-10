# docs/

This folder is the default output location for the **Read Page** feature.

- File name: `last-read-page.md` (overwritten on every Read Page click).
- Folder: the extension asks you to pick a folder **named `docs`** and remembers it.
- Contents: page metadata (title, URL, capture timestamp, field count) and a table of detected form fields.
- These files are generated locally by the extension (using the File System Access API). No data is uploaded.
- The generated file is git-ignored: it contains the pages you read.

If Read Page cannot write here (missing permission or invalid folder handle), the extension will ask you to re-select the `docs` folder.
