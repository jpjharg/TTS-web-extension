# Phase 3a spec: side panel, settings, shortcut, faster start

Dec 16, 2026 · from the Phase 3a interview. First half of Phase 3 in `docs/PLAN.md`; 3b (highlighting and the right-click menu) gets its own spec. Builds on Phase 2 (`docs/specs/phase-2.md`), whose behaviour still holds unless this spec changes it.

## Goal
A side panel with the reading controls, voice and speed that are remembered, a keyboard shortcut for play/pause, and a start that no longer takes about 10 seconds every time.

## Behaviour

### Toolbar button and shortcut
- **The toolbar button opens the side panel** (changed from Phase 2's start/pause). The badge keeps working as in Phase 2.
- **Shortcut `Alt+Shift+R`** does what the toolbar click did in Phase 2: start on this tab, pause, resume, or switch to this tab (Phase 2's click table). It works with the panel closed. You can change it at `chrome://extensions/shortcuts`.

### The side panel
One panel per window, beside the page. It shows:

| Part | What it does |
| --- | --- |
| **Title and progress** | The article being read and "sentence 12 of 80", plus the status: downloading %, loading, reading, paused, error (with the message). "Nothing playing" when idle. |
| **Play / pause** | Pauses or resumes **the current reading, whichever tab it's on.** With no reading, starts reading the tab beside the panel. |
| **Read this tab** | Shown only when a reading exists on a *different* tab: stops it and reads this tab from the top. |
| **Previous / next** | Jump one sentence back or forward. Works while playing (plays the new sentence straight away) and while paused (moves there and stays paused). Previous at the first sentence restarts it; next at the last one ends the reading. |
| **Speed** | Slider, 0.5× to 2.0× in steps of 0.1, default 1.0×. |
| **Voice** | The 15 voices graded C or better on the model card, grouped American / British, best first. Default `af_heart`. |

**Voice and speed changes** apply from the **next sentence**: the current one finishes, the sentences already prepared ahead are thrown away and made again with the new setting. Expect a short pause while it catches up.

**Settings** (voice, speed) are saved in `chrome.storage.sync`, so they survive restarts and follow your Chrome profile.

### Page access
Panel clicks don't give the extension access to a tab (only the toolbar button, the shortcut and, in 3b, the right-click menu do). So the **first time the panel needs to read a tab it hasn't been given**, the panel asks Chrome for access to **all sites**: one Chrome prompt, revocable at `chrome://extensions`. This is an *optional* permission, requested only then.
- **If you grant it:** the panel can read any normal tab from then on.
- **If you decline:** the panel says "Press Alt+Shift+R (or allow access) to read this tab", and the shortcut still works.

### Faster start
1. **Measure first.** Log, in the offscreen console, how long each step takes: creating the player, loading the model (`from_pretrained`), and making the first sentence. Report the numbers before changing anything else.
2. **Preload.** Opening the side panel starts loading the model in the background, so it's ready, or nearly, by the time you press play.
3. **Keep it loaded for 5 minutes.** The player (and the model in it) closes after **5 minutes** with nothing playing (paused, ended, or only preloaded), instead of 30 seconds. So a pause of under 5 minutes resumes instantly, mid-sentence.
4. If the measurements show something cheap to fix in the load itself, propose it. Don't make that change without asking.

## Architecture changes

| Piece | File | Change |
| --- | --- | --- |
| Manifest | `src/manifest.json` | Add `side_panel` (`sidepanel.html`), `sidePanel` permission, `commands` (`toggle-reading`, `Alt+Shift+R`), `optional_host_permissions: ["<all_urls>"]` |
| Side panel (new) | `src/sidepanel/sidepanel.html` + `index.ts` + CSS | Chrome shows it when the toolbar button is clicked. Talks only to the service worker: sends commands, receives state |
| Service worker | `src/background/index.ts` | Opens the panel on toolbar click (`sidePanel.setPanelBehavior`); handles the shortcut and panel commands; broadcasts state to the panel; starts preloading when asked |
| Offscreen document | `src/offscreen/index.ts` | Prev/next, voice/speed per sentence, preload, 5-minute idle, timing logs |
| TTS worker | `src/offscreen/tts-worker.ts` | `generate` takes `speed` |
| Shared | `src/shared/voices.ts` (new), `settings.ts` (new), `messages.ts`, `reading.ts` | Voice list; settings defaults and validation; new message types; reading gets `total` (sentence count) |

**New messages** (all defined in `src/shared/messages.ts`):

| Type | From → to | Carries |
| --- | --- | --- |
| `panel-command` | side panel → service worker | `{command: "play-pause" \| "read-this-tab" \| "prev" \| "next", tabId}` |
| `panel-get-state` | side panel → service worker | nothing; reply is the current `PanelState` |
| `state-changed` | service worker → side panel | `PanelState`: the reading (title, index, total, status, progress, message, tabId) or none |
| `preload` | side panel → service worker → offscreen | nothing; opens the player and loads the model if not already |
| `tts-seek` | service worker → offscreen | `{index}`: jump to that sentence (prev/next) |
| `tts-settings` | service worker → offscreen | `{voice, speed}`: use from the next sentence |
| `tts-status` (changed) | offscreen → service worker | also carries `total` |

Settings live in `chrome.storage.sync`; the service worker reads them when starting a reading and sends them with `tts-start`; the panel writes them and the service worker forwards changes with `tts-settings`.

**State stays where it is:** the reading record in `chrome.storage.session`, live audio in the offscreen document, nothing kept in the service worker's variables. The panel holds no state of its own beyond what it's shown; it asks for the state when it opens.

## Checks
`npm run check` must pass, with new tests:
- **Unit:** voice list (15 voices, grade C or better, `af_heart` first); settings validation (speed clamped to 0.5–2.0 and rounded to 0.1, unknown voice falls back to `af_heart`); prev/next index rules (start, end, middle; playing vs paused).
- **End-to-end** (fake TTS; the panel page is opened in a tab to drive it):
  - the panel shows "Nothing playing", then title, "sentence n of m" and status during a reading;
  - play/pause from the panel; the shortcut's handler does the Phase 2 click table;
  - prev/next while playing and while paused;
  - "Read this tab" appears only for another tab, and switches;
  - a voice/speed change reaches the worker for the next sentence (the fake worker records the voice and speed it was asked for);
  - settings survive a panel reload;
  - preload: opening the panel opens the player and loads the model before any play;
  - idle close after the (test-build) idle time, and not before.
- All Phase 2 tests still pass, adjusted for the toolbar opening the panel.

## Done means
1. `npm run check` passes; show the output.
2. **The timing numbers** from the measurement step, reported to you before any change aimed at the load itself.
3. **You** load `dist/` and check: the panel opens from the toolbar; play/pause, prev/next, voice and speed work by ear; Alt+Shift+R works with the panel closed; the start after opening the panel is noticeably faster than 10 s; a 2-minute pause resumes instantly; the access prompt appears once.
4. A subagent reviews the diff against this spec and reports gaps.
5. Choices logged in `docs/DECISIONS.md`; `CLAUDE.md` updated.

## Not in 3a
Highlighting, scroll-into-view, right-click "Read selection" / "Read from this paragraph" (all 3b), text normalisation (Phase 4), showing the current sentence's text in the panel (you chose not to).
