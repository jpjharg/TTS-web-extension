// Content script: Chrome injects this into every page you load (per the
// manifest's "content_scripts"). It can read and change the page, and it
// receives messages from the service worker.

console.log("[content] content script loaded on", location.href);

const FRAME_ID = "read-aloud-border-frame";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log("[content] got message:", message);

  if (message.type === "toggle-border") {
    const existing = document.getElementById(FRAME_ID);

    if (existing) {
      existing.remove();
      sendResponse({ ok: true, border: "off" });
      return;
    }

    // A transparent box pinned to the window's edges, drawn on top of the
    // page. It doesn't depend on the site's own CSS, stays put when you
    // scroll, and lets clicks pass through to the page underneath.
    const frame = document.createElement("div");
    frame.id = FRAME_ID;
    Object.assign(frame.style, {
      position: "fixed",
      inset: "0",
      border: "6px solid red",
      boxSizing: "border-box",
      pointerEvents: "none",
      zIndex: "2147483647", // the highest z-index browsers allow
    });
    document.documentElement.appendChild(frame);

    sendResponse({ ok: true, border: "on" });
  }
});
