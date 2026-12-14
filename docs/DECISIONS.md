# Decisions

## 2026-12-14 · Phase 0 · How content.js gets into pages
- **Choice:** Declare it in the manifest's `content_scripts` with `"matches": ["<all_urls>"]`, so Chrome injects it into every page automatically.
- **Alternative:** `activeTab` + `scripting` permissions, with background.js injecting content.js via `chrome.scripting.executeScript` only when the toolbar button is clicked.
- **Why:** It's the simplest way to see the manifest wiring files together, and it matches PLAN.md's description of the content script. Costs: a broad "read and change all your data on all websites" permission warning, and tabs open before a (re)load have no content script until refreshed. Revisit if we publish (narrower permissions review better) or the refresh step gets annoying.

## 2026-12-14 · Phase 0 · How the red border is drawn
- **Choice:** A fixed-position overlay `<div>` (inset 0, red border, `pointer-events: none`, top z-index) added to the page and removed on the next click.
- **Alternative:** An inset `outline` on the page's `<html>` element (the first version).
- **Why:** The outline didn't show on Wikipedia even though the code set it. The overlay doesn't depend on the site's CSS, stays in view while scrolling, and clicks pass through it. The same approach will suit the Phase 3 reading highlight.
