# Phase 3b spec: highlighting, follow-along scrolling, "Read from here"

Dec 16, 2026 · from the Phase 3b interview. Second half of Phase 3 in `docs/PLAN.md`. Builds on Phase 2 (`docs/specs/phase-2.md`) and Phase 3a (`docs/specs/phase-3a.md`), whose behaviour still holds unless this spec changes it.

## Goal
See where it is on the page: the sentence being read is highlighted and kept in view. Start reading from any sentence with a right-click.

## Behaviour

### Highlight
- **The sentence being spoken is highlighted** on the page with a soft background colour. The page's own layout, text and links are untouched (no elements added around the text).
- It moves when the sentence changes: playing on, prev/next, "Read from here".
- **Paused:** the highlight stays. **Ended, stopped, or the reading moves to another tab:** it's removed.
- **A sentence that can't be found on the page** (the extracted text sometimes differs from what's shown, e.g. the title or text joined across odd layouts) simply gets no highlight. Reading carries on.
- With the short first part (Phase 3a), the whole sentence is highlighted while either part plays.

### Following the reading (scrolling)
- **The page keeps the highlighted sentence in view.** When the sentence goes off screen, the page scrolls it smoothly to about the middle. No scrolling while it's already visible.
- **If you scroll the page yourself, following pauses**, so you can read ahead or look back without being pulled away.
- **Following comes back** in either of two ways:
  - the highlighted sentence is back in view (you scrolled back to it), or
  - you press **"Back to reading"** in the side panel. It appears only while following is paused, and it scrolls to the sentence.
- Following belongs to the reading. A new reading (or "Read from here") starts with following on.

### Right-click "Read from here"
- One item in the page's right-click menu: **"Read from here"**. It appears on any normal page (not on `chrome://` pages, where extensions can't run).
- **It starts at the exact sentence you right-clicked**, and reads on to the end of the page.
- **On the page that's already being read:** it jumps within the current reading, like prev/next. Playing → plays from there at once; paused → moves there and stays paused.
- **On any other page:** stops any reading elsewhere and reads this page from that sentence, as Phase 2's "start on this tab" does, but from that sentence.
- **If the spot isn't part of what we read** (a sidebar, caption, comment or menu that the extraction left out): **nothing starts**, and a small note appears on the page for about 3 seconds: "That part isn't in the article, so Read Aloud can't start there." Any current reading carries on.

### Knowing where you right-clicked
Chrome tells the extension *that* the menu item was chosen but not *where* on the page. So a small script has to note the spot when you right-click:
- **With all-sites access granted** (Phase 3a's panel prompt): a small script runs on every page and notes the last right-click position. It's also added to tabs already open when Chrome starts or when access is granted.
- **Without it:** it only knows the spot on tabs it has already read. Elsewhere, "Read from here" shows the note "Allow access in the Read Aloud panel to use Read from here" and starts nothing.

## Architecture changes

| Piece | File | Change |
| --- | --- | --- |
| Manifest | `src/manifest.json` | Add `contextMenus` permission |
| Content script | `src/content/index.ts` | Keeps the extracted sentences; finds each one on the page; highlights with the CSS Custom Highlight API (`CSS.highlights`, no page changes); follows and detects your own scrolling; maps a right-click spot to a sentence; shows the on-page note |
| Right-click recorder (new) | `src/content/recorder.ts` | Tiny script registered on all pages (only with all-sites access) that notes the last right-click position for the content script |
| Shared (new) | `src/shared/locate.ts` | Finding sentences in the page's text and mapping a text position to a sentence: plain functions, unit-tested with jsdom |
| Service worker | `src/background/index.ts` | Creates the menu item; handles its clicks; tells the page which sentence to highlight; registers the recorder when access is granted; forwards following state to the panel |
| Side panel | `src/sidepanel/` | "Back to reading" button while following is paused |

**New messages** (all in `src/shared/messages.ts`):

| Type | From → to | Carries |
| --- | --- | --- |
| `page-highlight` | service worker → content script | `{index}` to highlight (and follow), or `null` to remove |
| `page-follow` | service worker → content script | nothing: scroll to the sentence and follow again ("Back to reading") |
| `page-following` | content script → service worker | `{following}`: you scrolled away, or came back |
| `page-locate-click` | service worker → content script | nothing; reply `{index}` of the right-clicked sentence, or `{index: null, reason}` |
| `page-note` | service worker → content script | `{text}`: show the 3-second note |
| `panel-command` (changed) | side panel → service worker | adds `"back-to-reading"` |
| `PanelState` (changed) | service worker → side panel | the reading adds `following` |

**State:** the content script keeps its page's sentences and their positions (it lives as long as the page does, so that's allowed); the reading record in `chrome.storage.session` adds `following`; the service worker still keeps nothing in variables.

## Checks
`npm run check` must pass, with new tests:
- **Unit** (`locate.ts`, jsdom): finds sentences spread across several elements and odd whitespace; finds them in order even when one repeats; a sentence not on the page gives "not found" and doesn't stop later ones being found; a text position maps to the right sentence; a position outside all sentences gives "not found".
- **End-to-end** (fake TTS):
  - the highlight shows the sentence being read, and moves with it (checked via `CSS.highlights`);
  - stays while paused; removed when the reading ends or is stopped;
  - the page scrolls to keep a sentence in view on a long page; after a scroll by "you", it stops following; "Back to reading" (and scrolling back) resume it;
  - "Read from here" (driven through a test hook, since Playwright can't click Chrome's own menu): on a new page it starts at the clicked sentence; on the page being read it jumps within the reading, playing or paused; outside the article it starts nothing and shows the note;
  - all Phase 2 and 3a tests still pass.

## Done means
1. `npm run check` passes; show the output.
2. **You** load `dist/` and check on a few real articles: the highlight follows the voice; scrolling away and back (and "Back to reading") behave as above; "Read from here" starts at the sentence you right-clicked, on a new page and on the page being read; right-clicking a sidebar shows the note.
3. A subagent reviews the diff against this spec and reports gaps.
4. Choices logged in `docs/DECISIONS.md`; `CLAUDE.md` updated.

## Not in 3b
Word-by-word highlighting (needs Kokoro's timestamped model: a possible later phase), "Read selection" (you chose to leave it out), clicking the page to jump, the gap after the short first part (parked in `docs/PLAN.md`, Later), text normalisation (Phase 4).
