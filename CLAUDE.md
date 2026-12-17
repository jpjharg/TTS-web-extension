# Project
A Chrome (Manifest V3) extension that reads web pages aloud with Kokoro-82M running locally in the browser.
- The plan, architecture and build phases are in docs/PLAN.md. Read it before planning any phase.
- How we work together is in docs/WORKFLOW.md.

# Current phase
Phase 5: audio cache, icon, a zip to share, README. The spec is SPEC.md (earlier specs: docs/specs/).
(Update this line at the start of each phase.)

# Commands
- Build: `npm run build` (writes dist/; load dist/ as the unpacked extension).
- Shareable zip: `npm run package` (writes release/read-aloud-<version>.zip with INSTALL.txt).
- Icons: `node scripts/make-icons.mjs` remakes src/icons/ from speaker_icon.png.
- Everything works: `npm run check` (build, `tsc --noEmit`, Vitest unit tests, Playwright end-to-end tests on the fake-TTS build in dist-test/; about 2 minutes).
- One end-to-end file: `npm run build:test && npx playwright test test/e2e/panel.spec.ts`
- One unit test file: `npx vitest run test/unit/sentences.test.ts`
- Phase 1 spike (reference only): `npm run spike`, then open http://localhost:3000.
- Normalisation listening test: `npm run spike`, then open http://localhost:3000/listen.html.

# Rules
- Pieces talk only via chrome.runtime / chrome.tabs messages; every message type is defined in src/shared/messages.ts. Every extension page hears every chrome.runtime message, so each carries a `target`; messages to the offscreen document must be confirmed (`{received: true}`). Keep no state in the service worker: Chrome kills it when idle.
- TTS code lives only in src/offscreen/ (the model itself only in tts-worker.ts).
- Never edit eval/gold/ (hand-labelled ground truth), once it exists.
- I'm new to extensions and front-end code. When you add a file or a message type, say in one line what runs it and what it talks to.
- When you choose between design options, append the choice, the alternative and why to docs/DECISIONS.md.
