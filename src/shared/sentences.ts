// Turns extracted text into the list of sentences that get spoken.
// Pure functions: the offscreen document calls them, and so do the unit tests.
// Splitting must be deterministic: a resumed reading re-splits the same text
// and relies on getting the same sentence at the same index.

/** Kokoro has a maximum input length; longer sentences are cut into pieces. */
export const MAX_SENTENCE_CHARS = 300;

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/** Collapse runs of spaces/tabs; keep line breaks, which mark paragraphs. */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
}

/** Split one over-long sentence at a comma/semicolon, else a space, else hard. */
export function splitLong(sentence: string, max = MAX_SENTENCE_CHARS): string[] {
  const parts: string[] = [];
  let rest = sentence.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const minCut = Math.floor(max / 2);
    let cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "));
    if (cut < minCut) cut = window.lastIndexOf(" ");
    if (cut < minCut) cut = max - 1;
    parts.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Text -> sentences. Each line (paragraph, heading, list item) is split separately. */
export function splitSentences(text: string, max = MAX_SENTENCE_CHARS): string[] {
  const sentences: string[] = [];
  for (const line of cleanText(text).split("\n")) {
    if (!line) continue;
    for (const { segment } of segmenter.segment(line)) {
      const s = segment.trim();
      if (/[\p{L}\p{N}]/u.test(s)) sentences.push(...splitLong(s, max));
    }
  }
  return sentences;
}

/** What a reading speaks: the title (unless the text already starts with it), then the text. */
export function readingSentences(title: string, text: string): string[] {
  const body = splitSentences(text);
  const t = cleanText(title).replace(/\n/g, " ");
  if (!t || cleanText(text).startsWith(t)) return body;
  return [...splitLong(t), ...body];
}
