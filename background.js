// Service worker: runs hidden, one per browser. Chrome starts it when an event
// it listens for fires (here: a toolbar click) and stops it again when idle,
// so it keeps no state between clicks.

console.log("[background] service worker started");

// Fires when you click the extension's toolbar button. Only fires because the
// manifest has an "action" with no popup.
chrome.action.onClicked.addListener(async (tab) => {
  console.log("[background] toolbar clicked on tab", tab.id, tab.url);

  try {
    // Message the content script in that tab. Message type: "toggle-border".
    const reply = await chrome.tabs.sendMessage(tab.id, { type: "toggle-border" });
    console.log("[background] content script replied:", reply);
  } catch (err) {
    // Usual causes: the tab was open before the extension was loaded/reloaded
    // (refresh the page), or it's a page Chrome never injects into
    // (chrome://, the Web Store, the New Tab page).
    console.warn("[background] no content script in this tab:", err.message);
  }
});
