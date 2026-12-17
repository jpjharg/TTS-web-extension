# Phase 4 spec: text normalisation

Dec 17, 2026 · from the Phase 4 interview. **Changed from `docs/PLAN.md`:** the extraction eval (30–50 hand-labelled pages) is postponed. Readability works on your pages, and "Read from here" covers the ones it gets wrong. This phase does the part you hear: making the text *sound* right. Builds on Phases 2, 3a and 3b (`docs/specs/`), whose behaviour still holds.

## Goal
Things that sound wrong read aloud are fixed or skipped: footnote markers, URLs, symbols, captions, code, tables and page clutter. Numbers get fixed only where listening shows Kokoro gets them wrong.

## Behaviour

### Skipped entirely (never read, never highlighted)
| What | Examples |
| --- | --- |
| **Image captions** | `<figcaption>` text; credit lines like "Image: Getty", "Photo by …", "Illustration: …" |
| **Code blocks** | `<pre>` blocks in docs and tech blogs. Code words inside a sentence (`npm install`) are still read. |
| **Tables** | `<table>` contents |
| **Page clutter lines** | A whole line that's only "Advertisement", "Share this", "Subscribe", "Sign up", "Read more", "Continue reading", "4 min read", "Listen to this article", "Skip to content" and similar. Only short lines that are *nothing but* the phrase: a sentence that contains "read more" is kept. |

These are removed when the page's text is extracted, both from Readability's output and from the visible-text fallback. So sentence numbers, the panel's "sentence n of m", the highlight and "Read from here" all agree. If a whole page is only skipped content, it gets Phase 2's "This page has no text to read."

### Fixed before speaking
Each sentence is rewritten just before it's spoken. The highlight still marks the original sentence on the page, and sentence numbers don't change. **A sentence that comes out empty is skipped silently**: no gap, no error.

| What | Before → spoken |
| --- | --- |
| **Footnote markers** | `[3]`, `[12][13]`, `[a]`, `[citation needed]`, `[note 1]`, `[edit]` → removed |
| **URLs** | `https://www.bbc.co.uk/news/articles/x123` → "bbc.co.uk"; `example.com/page` → "example.com" |
| **Emails** | `jo.bloggs@example.com` → "jo.bloggs at example.com" |
| **Symbols** | `&` → "and"; `%` → "percent"; `°C`/`°F` → "degrees Celsius/Fahrenheit"; `~5` → "about 5"; `+`/`=` between numbers → "plus"/"equals"; `/` between words ("and/or") → "or"; `→` → "to" |
| **Abbreviations** | e.g. → "for example"; i.e. → "that is"; etc. → "etcetera"; vs./vs → "versus"; approx. → "approximately"; cf. → "compare" |
| **Dashes** | a spaced dash ("then — later") reads as a pause, not "dash" |
| **Numbers, dates, units** | **Only where the listening test shows Kokoro is wrong** (below). Candidates: 1,200; 3.5; 2024–25; 1990s; 3rd; 14:30; 12 km; 5kg; £3.50; 50–60; 3/4; 10x |

### Listening test (decides the number rules)
- A page in the Phase 1 spike (`npm run spike`, then `/listen.html`) lists tricky examples. Each has a **Raw** and a **Fixed** button, spoken by Kokoro with your voice choice.
- **You** listen to the raw versions and say which sound wrong. Number rules are written **only for those**; the rest are left to Kokoro.
- The same page also covers the rules above, so you can hear that "Fixed" really sounds better.

## Architecture changes

| Piece | File | Change |
| --- | --- | --- |
| Shared (new) | `src/shared/normalize.ts` | `speakable(sentence)`: the "fixed before speaking" rules. Plain functions, one table of examples tested |
| Shared | `src/shared/extract.ts` | Skip captions, code blocks and tables in both Readability's output and the fallback; drop clutter lines |
| Offscreen document | `src/offscreen/index.ts` | Speaks `speakable(sentence)`; an empty result is skipped (the short first part, Phase 3a, applies to the speakable text) |
| Spike (dev only) | `spike/listen.html` + `spike/src/listen.js` | The listening page; uses the spike's existing Kokoro worker and `normalize.ts` |

**No new messages.** Highlighting and "Read from here" use the original sentences, so they're unchanged.

## Checks
`npm run check` must pass, with new tests:
- **Unit:** a table of before → after examples for every rule, including ones that must *not* change ("read more about it" kept; a decimal point; "U.S." not split oddly); clutter-line removal; extraction of a fixture page with a caption, a code block, a table and clutter lines, where none of them appear in the text and the article does.
- **End-to-end** (fake TTS): a page with a footnote-only line and a URL. The footnote line is skipped without stalling, the reading carries on to the end, and the highlight still matches the original sentences.
- All earlier tests still pass.

## Done means
1. `npm run check` passes; show the output.
2. **Listening test:** you go through `/listen.html` and say which raw number examples are wrong; those rules are added (and tested); the rest are logged as "Kokoro handles it".
3. **You** load `dist/` and read a Wikipedia article (footnotes), a tech blog (code, URLs) and a news page (captions, clutter): none of it is read out, and nothing sounds worse.
4. A subagent reviews the diff against this spec and reports gaps.
5. Choices logged in `docs/DECISIONS.md`; `docs/PLAN.md` notes the postponed eval; `CLAUDE.md` updated.

## Not in this phase
The extraction eval and any extractor upgrade (postponed, `docs/PLAN.md`), the gap after the short first part (Later), per-site rules, other languages.
