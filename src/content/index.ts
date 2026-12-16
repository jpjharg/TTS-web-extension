// Content script. The service worker injects it into the clicked tab only
// (chrome.scripting.executeScript); it runs inside that page. It answers one
// message, "extract", with the page's readable text, and talks to nothing else.

import type { ExtractMessage, ExtractResult } from "../shared/messages";
import { extractText } from "../shared/extract";

const w = window as Window & { __readAloudLoaded?: boolean };

// Injected again on every new reading of the same page: listen only once.
if (!w.__readAloudLoaded) {
  w.__readAloudLoaded = true;
  chrome.runtime.onMessage.addListener((msg: ExtractMessage, _sender, sendResponse: (r: ExtractResult) => void) => {
    if (msg?.type !== "extract") return;
    const result = extractText(document);
    console.log(`[content] extracted ${result.text.length} chars via ${result.source}: "${result.title}"`);
    sendResponse(result);
  });
}
