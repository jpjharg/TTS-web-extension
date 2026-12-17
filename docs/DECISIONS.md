# Decisions

## 2026-12-14 · Phase 0 · How content.js gets into pages
- **Choice:** Declare it in the manifest's `content_scripts` with `"matches": ["<all_urls>"]`, so Chrome injects it into every page automatically.
- **Alternative:** `activeTab` + `scripting` permissions, with background.js injecting content.js via `chrome.scripting.executeScript` only when the toolbar button is clicked.
- **Why:** It's the simplest way to see the manifest wiring files together, and it matches PLAN.md's description of the content script. Costs: a broad "read and change all your data on all websites" permission warning, and tabs open before a (re)load have no content script until refreshed. Revisit if we publish (narrower permissions review better) or the refresh step gets annoying.

## 2026-12-14 · Phase 0 · How the red border is drawn
- **Choice:** A fixed-position overlay `<div>` (inset 0, red border, `pointer-events: none`, top z-index) added to the page and removed on the next click.
- **Alternative:** An inset `outline` on the page's `<html>` element (the first version).
- **Why:** The outline didn't show on Wikipedia even though the code set it. The overlay doesn't depend on the site's CSS, stays in view while scrolling, and clicks pass through it. The same approach will suit the Phase 3 reading highlight.

## 2026-12-14 · Phase 1 · Where the onnxruntime `.wasm` files come from in the spike
- **Choice:** The spike page lets Transformers.js fetch its ONNX Runtime `.wasm` files from the CDN (its default).
- **Alternative:** Copy them from `node_modules` into `spike/` and point `env.wasmPaths` at them, as the extension will have to.
- **Why:** A plain web page may load remote code, and the spike is throwaway, so the default keeps it small. **Phase 2 must bundle them:** Manifest V3 extensions can't load code from the internet (see PLAN.md, Known gotchas).

## 2026-12-14 · Phase 1 · Run Kokoro in a Web Worker, not on the page's main thread
- **Choice:** The spike runs Kokoro in a Web Worker (`spike/src/worker.js`), with a fresh worker per benchmark config that is terminated afterwards.
- **Alternative:** Call `kokoro-js` directly from the page script (the first version).
- **Why:** On the main thread, each WASM `generate()` blocks the page for the whole paragraph, and the benchmark froze until the page had to be refreshed. A worker keeps the page responsive, and terminating it frees the model for certain. For Phase 2: the offscreen document has the same issue, so it should run the model in a worker too.

## 2026-12-16 · Phase 1 result · Run TTS on WebGPU + fp32, in the browser
- **Choice:** Kokoro-82M on `device: "webgpu"`, `dtype: "fp32"`, voice `af_heart`. TTS stays in the browser; no local server.
- **Alternatives:** `wasm` + `q8` or `q4` (CPU); the local FastAPI server from PLAN.md's escape hatch.
- **Why:** Steady real-time factor (generation time / audio length) on this machine: **webgpu+fp32 0.42**, wasm+q4 2.2, wasm+q8 2.65. Only WebGPU is faster than playback, by about 2.4×, which leaves room for sentence-by-sentence playback without gaps. The wasm runs were single-threaded (the page wasn't cross-origin isolated), so they are a lower bound; multi-threaded wasm is the fallback to try for machines without WebGPU, not needed now. The model loads fast enough once cached.
- **For Phase 2:** verify first that WebGPU works inside the offscreen document (PLAN.md, Known gotchas); if not, run TTS in the side panel page instead. Run the model in a worker there, as in the spike.

## 2026-12-16 · Phase 2 · Interview choices (see docs/specs/phase-2.md)
- **Toolbar button: start / pause / resume** (alternative: start / stop). You asked for pause; the 30-second offscreen close is handled by saving the sentence index in `chrome.storage.session` and restarting that sentence.
- **Content script injected only on click** (`activeTab` + `scripting`), replacing Phase 0's `<all_urls>` content script. Narrower permission, and no "refresh the tab" step after reloading the extension.
- **No WebGPU → clear error, no wasm fallback.** wasm was 2–3× slower than real time on this machine.
- **No article → read the visible text** (alternative: error badge).
- **The tab closes, reloads or navigates → stop and forget** (alternatives: pause and keep the position; keep reading in the background).
- **End-to-end test uses a fake TTS engine** (alternative: real model on wasm). Headless Chromium has no WebGPU, and a fake keeps the check to about a minute. The real voice is checked by ear.

## 2026-12-16 · Phase 2 · TypeScript, with a type check in `npm run check`
- **Choice:** Write `src/` in TypeScript; esbuild strips the types, `tsc --noEmit` checks them.
- **Alternative:** Plain JavaScript (as in Phases 0–1).
- **Why:** Message shapes are defined once in `src/shared/messages.ts`, and the checker catches a sender and receiver that disagree. It already caught one bug during the build.

## 2026-12-16 · Phase 2 · Use `isProbablyReaderable` before Readability
- **Choice:** Run Readability only if its `isProbablyReaderable(document)` test passes; otherwise read the visible text.
- **Alternative:** Run Readability and fall back only if it returns nothing.
- **Why:** The unit test showed Readability returns *something* even on a page with no article, so the fallback never fired. `isProbablyReaderable` is the check Firefox uses to decide whether to show the Reader View icon.

## 2026-12-16 · Phase 2 · How the test build differs from the real one
- **Choice:** `npm run build:test` builds `dist-test/` with (a) the fake TTS worker, (b) a `__TEST__` flag that exposes the click handler and a status log to the test, and (c) host access to `http://127.0.0.1/*`. `dist/` contains none of these; esbuild deletes the `if (__TEST__)` code.
- **Alternative:** Test the real build by simulating a real toolbar click.
- **Why:** Playwright can't click an extension's toolbar button, and only a real click grants `activeTab`. Keeping the differences to a build flag means the test runs the same service worker, content script and offscreen code as the real extension.

## 2026-12-16 · Phase 2 · The player closes itself after 30 s idle, instead of Chrome closing it
- **Choice:** Create the offscreen document with reasons `AUDIO_PLAYBACK` **and** `WORKERS`, so Chrome doesn't close it after 30 s of silence. The document closes itself instead: after 30 s with nothing playing (paused, ended or failed) it sends `offscreen-idle`, and the service worker calls `chrome.offscreen.closeDocument()`. It never asks while the model is still loading.
- **Alternative:** `AUDIO_PLAYBACK` only, letting Chrome close it after 30 s of silence (the first version).
- **Why:** Found in the review. A first 300 MB model download has no audio and easily takes over 30 s, so Chrome would have closed the page mid-download and the badge would have stuck at "45%". Same user-visible pause behaviour as docs/specs/phase-2.md, but the 30 s is now our choice and could be lengthened.

## 2026-12-16 · Phase 2 · Review fixes: one queue in the service worker, reading ids, worker restart
- **One queue:** every service worker handler (clicks, status messages, tab events) runs in arrival order through `serial()`. Otherwise a "playing" status arriving during a pause click could overwrite "paused".
- **Reading ids:** each reading gets a `readingId`, sent in `tts-start` and echoed in every `tts-status`; statuses from an old reading are ignored.
- **Worker restart:** if the TTS worker crashes, the next request starts a fresh worker (and reloads the model) instead of hanging.
- **Stale requests:** generate requests carry the player's run number; the worker skips queued requests from a stopped reading, so a new reading doesn't wait behind them.
- **Download badge:** Transformers.js reports the same progress events for cached and downloaded files, so the worker checks Cache Storage first and shows "%" only for a real download.

## 2026-12-16 · Phase 2 result · Listening test passed
- **WebGPU works inside the offscreen document's worker** (docs/specs/phase-2.md Done means #2), so TTS stays in the offscreen document; the side-panel fallback isn't needed.
- On this machine, with the model cached: about **10 s from click to speech**; **no gaps** between sentences; short pause/resume is instant; resuming after a pause over 30 s reloads the model, again about 10 s.
- **Open issue for Phase 3:** docs/specs/phase-2.md hoped for "a few seconds" once cached; 10 s misses that. Likely causes: creating the WebGPU session and compiling shaders, not the download. Options: keep the player open longer than 30 s when paused (memory vs. instant resume), and/or load the model as soon as the side panel opens rather than on the first click. Measure first: time `from_pretrained` against the first `generate`.

## 2026-12-16 · Phase 3a · Interview choices (see docs/specs/phase-3a.md)
- **Toolbar button opens the side panel** (alternative: keep start/pause on the button). One place for every control; `Alt+Shift+R` keeps Phase 2's one-press start/pause/resume.
- **Panel shows** play/pause, prev/next, speed, voice and progress, but not the current sentence's text (3b highlights it on the page instead).
- **One shortcut** (play/pause) rather than three; fewer clashes with sites' own keys.
- **All-sites access, asked for once, as an optional permission** (alternative: keep only `activeTab` and tell you to press the shortcut on new tabs). Panel clicks don't grant `activeTab`, so without it the panel couldn't read a tab you switched to.
- **Voice/speed changes apply from the next sentence**, remaking the sentences prepared ahead (alternative: let those play first, no pause).
- **Keep the model loaded 5 minutes** when nothing plays (alternatives: 15 min; while the panel is open). Plus **preload** when the panel opens.
- **Voices graded C or better only**: 15 voices (11 American, 4 British; the interview estimate of 12 was wrong).

## 2026-12-16 · Phase 3a · Panel defaults chosen without asking
- **Play/pause controls the current reading on whatever tab it is**; a "Read this tab" button appears when the panel is beside a different tab (alternative: play/pause always means "this tab", as the shortcut does). Lets the panel act as a remote for something playing in another tab.
- **Access is asked for on a second click**, not on the first: the panel tries to read the tab, and only if Chrome refuses does it show an "Allow access" button (alternative: request on the first Play click). A permission prompt needs a direct user click, and the panel only learns it needs access after a round trip to the service worker, by which time Chrome may no longer count the click.
- **Prev/next while paused** moves and stays paused; prev on the first sentence restarts it; next on the last ends the reading.
- **Settings in `chrome.storage.sync`** (alternative: `local`): follows your Chrome profile; voice and speed are tiny.

## 2026-12-16 · Phase 3a · The player confirms every message
- **Choice:** The offscreen document answers each message with `{received: true}`; the service worker retries (for up to 2 s) until it gets that answer.
- **Alternative:** Treat "sendMessage didn't throw" as delivered (Phase 2).
- **Why:** Found by a failing test. With the side panel open, `chrome.runtime.sendMessage` succeeds as soon as *any* extension page is listening, so a message to a player that was still starting up could be silently lost, including `tts-start`.

## 2026-12-16 · Phase 3a · Starting a new tab reads it before stopping the old reading
- **Choice:** `startReading` extracts the new tab's text first, and only then stops the old reading.
- **Alternative:** Stop the old reading first (Phase 2).
- **Why:** If the new tab can't be read (no access yet, or a `chrome://` page), the old reading carries on instead of being lost.

## 2026-12-16 · Phase 3a · Review fixes
- **The player's receipt says what it holds.** Its reply to every message now carries the `readingId` it holds and its `run` counter. Resume and prev/next check it: a player reopened empty (e.g. by the panel's preload after a long pause) gets a fresh `tts-start` from the saved sentence instead of a `tts-resume` that would play nothing.
- **Statuses carry the player's run;** the service worker ignores statuses from before the latest seek or restart, so a late "playing" can't move the position back.
- **Seeks made while the model loads** each remember their own run; only the latest one starts playback (two quick clicks used to start the same sentence twice).
- **A tab that can't be read no longer marks the current reading as failed.** The panel shows why; the badge shows "!" only if nothing else is playing or paused.
- **After granting access, the panel retries as "Read this tab"**, not as play/pause, which could have paused a reading started in the meantime.
- **Tests were checked against the bugs:** each new test was run with its bug put back and failed. One didn't at first (it read the saved state, which the service worker sets before the player acts), and now waits for the player's own report.

## 2026-12-16 · Phase 3a · Found by hand: the toolbar click doesn't grant access to the tab
- With the toolbar button set to open the side panel, Chrome does **not** grant `activeTab` for that tab, so the panel can't read even the tab it was opened from until all-sites access is allowed. Checked in real Chrome: "no access" from the panel's first Play; after "Allow access" and Chrome's prompt, reading started. The shortcut (Alt+Shift+R) still works without it.
- Consequence: every panel user meets the access prompt once. The spec's "asks the first time it needs to" holds, but in practice that's the first Play.

## 2026-12-16 · Phase 3a result · Listening test and timings
- Works and sounds right by ear: panel, play/pause, prev/next, voice and speed changes, shortcut, long-ish pauses. Access prompt appears once (see above).
- Timing with the model preloaded: first audio **6.6 s** after Play, almost all of it generating the first sentence (15 s of speech at RTF 0.43). Short sentences come back in about 1 s. So the remaining wait is the length of the first sentence, not the model.

## 2026-12-16 · Phase 3a · Faster start: a short first part
- **Choice:** When playback starts from nothing (play, resume after the player closed, prev/next), the first sentence is generated in two parts: up to the earliest comma, semicolon, colon or spaced dash between 30 and 80 characters, then the rest. Sentences of up to 100 characters stay whole; with no such break, only sentences over 160 characters are cut, at a space. The two parts play back to back as one sentence (same number, one status). Later sentences stay whole.
- **Alternatives:** Small chunks everywhere (e.g. 5 words): the fastest start, but Kokoro plans intonation per chunk and picks its voice style by input length, so the rhythm becomes choppy and pronunciation across a cut can go wrong. Clause-sized chunks everywhere: a smaller version of the same cost. Leaving it: 6.6 s to first audio when the model was already loaded, because the first sentence happened to be 15 s of speech.
- **Why:** Your timing showed the wait was generating one long first sentence (RTF 0.43). After that, generation runs ahead of playback, so only the first sentence matters. A cut at a comma falls where a speaker pauses anyway, and only once per start.
- **Known edge:** a voice or speed change during the short first part also changes the rest of that sentence (not only the next sentence).
- Expected 1–1.5 s to first audio when preloaded; **not yet measured** in real Chrome.

## 2026-12-16 · Phase 3a result · Short first part, measured
- Real Chrome, model loaded from cache in 1.38 s (1.60 s total with the WebGPU check): **first audio 2.41 s after Play**, down from 6.6 s. The first part was 4.0 s of speech, ready in 2.40 s (the first generation after a load is slower than steady state).
- **Audible gap at the cut (about 1.7 s, by the log):** the rest of the sentence (11.7 s of speech) was ready 8.13 s after asking, but the first part finished at about 6.4 s. So it's mostly waiting, not just the pause at the comma. You judged it passable and better than the long wait; parked for later (PLAN.md, Later).

## 2026-12-16 · Phase 3b · Interview choices (see docs/specs/phase-3b.md)
- **Highlight the current sentence** (alternatives: sentence + word, which needs the timestamped model; whole paragraph).
- **Follow the reading, pause following when you scroll;** it resumes when the sentence is back in view or via "Back to reading" in the panel (alternatives: always follow; never scroll; only one of the two ways back).
- **Right-click menu: "Read from here" only** (alternatives: also "Read selection", "Read this page").
- **Starts at the exact sentence right-clicked** (alternative: the start of that paragraph, more reliable to find).
- **On the page already being read it jumps within the reading** (alternative: re-extract and start fresh there).
- **A spot outside the article starts nothing and says why** (alternatives: the next sentence that is read; read that bit anyway).
- **No click-to-jump on the page:** plain clicks stay the page's own.

## 2026-12-16 · Phase 3b · Defaults chosen in the spec
- **CSS Custom Highlight API for the highlight** (alternative: wrap the sentence in a `<span>`). It paints without touching the page's elements, so it can't break a site's layout or scripts, and removing it leaves nothing behind.
- **A right-click recorder on all pages, only with all-sites access** (alternative: none, so "Read from here" would work only on tabs already read). Chrome's menu click doesn't say where you clicked; a script has to have been on the page at the moment of the right-click.
- **The "not in the article" note shows on the page** (alternative: badge or panel only). It's where you're looking, and the panel may be closed.

## 2026-12-16 · Phase 3b · Build choices
- **Sentences are found by their letters and digits only** (lowercased), ignoring spaces, punctuation and quote styles (alternative: match the text itself). The extracted text and the page differ in exactly those, never in the letters. Each sentence is searched from where the previous one was found, so a repeated sentence ("Yes.") matches the right copy; one that isn't found gets no highlight and doesn't block the rest.
- **The content script splits the text itself**, with the same `readingSentences` as the player, so sentence numbers agree without sending the sentence list around (alternative: the service worker sends the list to the page).
- **"You scrolled" means the wheel, touch, a scroll key or a press on the scrollbar** (alternative: any scroll event outside a short window after the page's own scrolling). Found while writing the tests: with sentences every fraction of a second, the page's own smooth scrolling overlaps yours, so timing can't tell them apart; your actions can.
- **Following comes back only after the sentence has left the screen and returned** (alternative: as soon as it's visible). Otherwise a small scroll that keeps the sentence on screen would switch following straight back on.
- **The test build scrolls instantly** instead of smoothly, so tests can check positions straight away.
- **The menu item shows on pages, selections and links** (contexts `page`, `selection`, `link`): right-clicking a linked word should still work.
- **The recorder is added to tabs already open** when access is granted or Chrome starts, not only to pages loaded afterwards.

## 2026-12-16 · Phase 3b · Review fixes
- **Matching can't jump far ahead:** the next sentence must be within 3000 letters/digits of the previous one (more after misses); otherwise it's "not found" and the search stays put. A short sentence like "Yes." could otherwise match inside "eyes" pages later and lose every highlight in between.
- **Page changes are checked per sentence:** each highlight is checked against the sentence's own letters; if it no longer matches (text replaced, nodes removed), the page is searched again (at most every 2 s). The earlier check looked at every letter's node on every scroll.
- **"You scrolled" now also needs a box holding the sentence to move**, within 0.6 s of your action (or while the mouse is held, e.g. on any scrollbar). Sideways scrolls, Ctrl+wheel zoom and scrolling an unrelated box no longer stop following.
- **Following scrolls each scrolling box holding the sentence**, then the window (articles inside a scrolling box).
- **"Read from here" ignores right-clicks older than a minute and right-clicks inside embedded frames**; a click on no text counts as "not in the article".
- **On the page being read, a still-loading reading counts:** "Read from here" jumps within it rather than restarting, and doesn't re-read the page.
- **The highlight is removed when you leave the page** (pagehide), so Back doesn't bring back a stale one.
- **The menu item is created whenever the service worker starts**, not only at install.
- Not covered by automatic tests (need real Chrome or are hard to fake): the no-access note, the recorder added to tabs already open, smooth scrolling, embedded frames.

## 2026-12-16 · Phase 3b result
- Checked by hand in real Chrome on real articles: the highlight follows the voice, following stops and resumes as specified, "Read from here" starts at the right-clicked sentence (new page and page being read), and a sidebar right-click shows the note.

## 2026-12-17 · Phase 4 changed: normalisation now, extraction eval postponed
- **Choice:** Do text normalisation in Phase 4; postpone the 30–50 page extraction eval and the upgrade ladder.
- **Alternatives:** The full eval as planned; a light 10-page eval.
- **Why:** Readability has worked on the pages you read, and "Read from here" (Phase 3b) covers the ones it gets wrong, so labelling pages wouldn't change anything you hear yet. Normalisation does. Revisit the eval if bad extractions start to pile up.

## 2026-12-17 · Phase 4 · Interview choices (see docs/specs/phase-4.md)
- **Fix:** footnote markers, URLs and emails, symbols and abbreviations, numbers/dates/units (all offered).
- **Skip:** image captions, code blocks, page clutter lines, tables (all offered).
- **URLs read as the site name** ("bbc.co.uk") (alternatives: the word "link"; drop them).
- **A listening page first; number rules only where Kokoro is audibly wrong** (alternative: write all the rules up front). Kokoro already reads many numbers well, and a rule that isn't needed can only make things worse.

## 2026-12-17 · Phase 4 · Defaults chosen in the spec
- **Skipping happens at extraction; fixing happens per sentence just before speaking** (alternative: both on the text before it's split). Skipped content isn't on the reading's list at all, so numbering stays simple. Fixes must not change the sentence list or its text, because the page highlight and "Read from here" find sentences on the page by their original letters and digits; dropping "[3]" earlier would stop those sentences being found.
- **A sentence that's empty after fixing is skipped silently** (e.g. a stray "[12]").

## 2026-12-17 · Phase 4 · Review fixes
- **Skipping never removes the page itself:** a code block or layout table holding more than half the page's text is kept (old-style sites laid out in a table; plain .txt files, which Chrome shows in a `<pre>`). **A table is skipped if it looks like data:** header cells or a caption (however big), or a grid of short cells.
- **Skipped parts are removed before Readability runs** (alternative: after). Found by a test: with a big table, Readability turns the `<table>` into a plain box, and its cells were read out.
- **The page highlight ignores the same skipped parts**, so sentences after a big table are still found (the look-ahead limit would otherwise lose them).
- **The non-article fallback cuts a skipped part only where the text before it matches** (alternative: the first place its words appear). Found by a test: a code block `npm install` cut those words out of "Run npm install first." earlier on the page. If no place matches, nothing is cut: better a code line read out than a sentence lost.
- **Previous skips back over empty sentences** (a footnote-only line); before, it bounced forward to where you were.
- **The look-ahead counts only sentences with something to say**, so empty ones don't cause a gap.
- **Letter footnotes must be lowercase** ([a], as on Wikipedia), so labels like [A] stay. **Accepted:** code like `x[1]` or `m[i]` in running text loses its index (it looks exactly like a footnote); code blocks are skipped anyway.
- **Credit lines** must be short (60 characters) and not end like a sentence, and only start with image/photo/illustration words, so "Credit: what lenders look at" is kept.
- **Accepted:** a lone heading that is only "Print", "Save" or "Comments" is dropped as clutter, as the spec says.
- **Smaller:** "&&" and "VS Code" stay; "e.g.:" and "~$5" are fixed; a hyphen between numbers ("3 - 2") is left alone.

## 2026-12-17 · Phase 4 result · Listening test
- You listened to the 24 raw number/date/unit examples on `/listen.html`: Kokoro reads them well enough on its own (its built-in text handling covers most of them), so **no number rules were added** (`NUMBER_RULES` stays empty). Revisit if a real page reads a number badly: add the example to the listening page and a rule with a test.
- The other fixes (footnotes, URLs, symbols, abbreviations, dashes) sounded right to you.

## 2026-12-17 · Phase 5 · Interview choices (see SPEC.md)
- **Scope:** the audio cache, an icon, a zip to share, a fuller README. **Dropped:** word-by-word highlighting, Firefox, the Chrome Web Store.
- **Icon:** your picture, `speaker_icon.png` (blue speaker).
- **Sharing: a zip your friend loads with "Load unpacked"; the model downloads on first use** (alternative: the model inside the zip, about 330 MB to send). Without the Web Store, Load unpacked is the only way Chrome installs an extension from a file.
- **Audio cache in memory, only while the player is open** (alternative: on disk, surviving Chrome restarts, with a size limit).
- **Each voice and speed cached separately** (alternative: only the latest per page).

## 2026-12-17 · Phase 5 · Defaults chosen in the spec
- **Cache limit about 150 MB** (roughly 25 minutes of speech at 24 kHz, 4 bytes a sample), least recently used dropped first.
- **Keyed by the exact spoken text** (after normalisation) + voice + speed, so the same sentence on another page or a re-read hits too.
- **Version 1.0.0** for the first shared copy.
- **Icons resized once by a script and committed**, so a normal build doesn't need a browser to make them.

## 2026-12-17 · Phase 5 · Build choices
- **The zip is written by our own small script** (Node's zlib), not a zip program, so `npm run package` works the same on any machine. Checked that Windows' own unzip reads it, and that Chrome loads the unzipped folder as a fresh extension.
- **INSTALL.txt sits next to manifest.json in the zip**, so your friend picks the one folder they unzipped (Chrome ignores the extra file).
- **A sentence whose whole audio is already cached isn't cut into a short first part:** it can play at once, and the cut pieces wouldn't be in the cache.
- **Found by the cache test:** since the Phase 4 review, a voice/speed change prepared three sentences ahead instead of two. Fixed (same window as playback's look-ahead).
- **The test build reports how many clips the worker made** (`made` on each status), so tests can tell a cache hit from new audio.
