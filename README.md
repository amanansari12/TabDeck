# TabDeck — Custom New Tab Lists (Chrome Extension)

A minimalist Manifest V3 Chrome extension that replaces the default New Tab page with a full-canvas, dark-mode **4 to 5 column** workspace where each column holds independent, variable-height bookmark lists.

## Features
- **Clean Slate & Hover-Only `+` Slots:** Empty slots remain invisible against Chrome's dark background until you hover over a column or directly beneath an existing list.
- **Heading-First Lists:** Click `+` to create a heading (e.g., `Job Search`, `Education`), then add links underneath it.
- **Variable Rows per Column:** Lists stack independently inside each column (4–5 columns), eliminating wasted vertical gaps.
- **No Search Bar:** Uses Chrome's built-in address bar so the entire tab space stays dedicated to your links.
- **Drag & Drop:** Reorder links within a list, move links across headings, or drag headings between columns.
- **Quick-Save Toolbar Popup:** Click the TabDeck icon in Chrome's toolbar on any website to save it directly under an existing or new heading.
- **Synced Storage & JSON Backup:** Stores data in `chrome.storage.sync` (with `chrome.storage.local` fallback) and includes Export/Import JSON in the discreet bottom-right settings button.

## How to Load in Chrome
1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked**.
4. Select this folder: `D:\Project-Main\Extension\tabdeck-extension`.
5. Open a new tab (`Ctrl + T`) — hover anywhere in a column and click `+` to create your first heading!
