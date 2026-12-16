// Right-click recorder. Chrome's menu click doesn't say *where* you
// right-clicked, so this notes the text position of the last right-click.
// Runs inside web pages: the service worker registers it on all pages (only
// with all-sites access; in the test build, on the local test server), and
// content.js includes it too. It talks to nothing: content.js reads the note
// (both share the extension's own copy of `window` on the page).

export interface ClickNote {
  /** Null if there was no text under the click. */
  node: Node | null;
  offset: number;
  at: number;
}

type RecorderWindow = Window & { __readAloudRecorder?: boolean; __readAloudClick?: ClickNote };

export function installRecorder(): void {
  const w = window as RecorderWindow;
  if (w.__readAloudRecorder) return;
  w.__readAloudRecorder = true;
  window.addEventListener(
    "contextmenu",
    (e) => {
      const pos = caretAt(e.clientX, e.clientY);
      w.__readAloudClick = { node: pos?.node ?? null, offset: pos?.offset ?? 0, at: Date.now() };
    },
    { capture: true, passive: true },
  );
}

/** The last right-click's text position, if any. */
export function lastClick(): ClickNote | undefined {
  return (window as RecorderWindow).__readAloudClick;
}

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const d = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  if (typeof document.caretPositionFromPoint === "function") {
    const p = document.caretPositionFromPoint(x, y);
    if (p) return { node: p.offsetNode, offset: p.offset };
  }
  const r = d.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}
