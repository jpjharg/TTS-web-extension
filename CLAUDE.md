# Project
A Chrome (Manifest V3) extension that reads web pages aloud with Kokoro-82M running locally in the browser.
- The plan, architecture and build phases are in docs/PLAN.md. Read it before planning any phase.
- How we work together is in docs/WORKFLOW.md.

# Current phase
Phase 1: Kokoro speed spike in a plain web page (spike/), not part of the extension.
(Update this line at the start of each phase.)

# Commands
- Phase 1 spike: `npm run spike` (bundles spike/src/main.js into spike/dist/ with esbuild, then serves spike/ at http://localhost:3000). Build only: `npm run spike:build`.
- (Add `npm run check` here once Phase 2 creates it.)

# Rules
- Pieces talk only via chrome.runtime / chrome.tabs messages. Keep no state in the service worker: Chrome kills it when idle.
- TTS code lives only in the offscreen document.
- Never edit eval/gold/ (hand-labelled ground truth), once it exists.
- I'm new to extensions and front-end code. When you add a file or a message type, say in one line what runs it and what it talks to.
- When you choose between design options, append the choice, the alternative and why to docs/DECISIONS.md.
