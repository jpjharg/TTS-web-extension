// Rewrites one sentence so it sounds right when spoken (SPEC.md, "Fixed before
// speaking"). The offscreen player calls speakable() on each sentence just
// before asking for its audio; the page highlight keeps using the original
// sentence, so sentence numbers and "Read from here" are unaffected. Pure
// functions: unit tests and the spike's listening page call them too.
//
// Number rules are added only where the listening test shows Kokoro is wrong.

type Rule = [pattern: RegExp, replacement: string | ((...m: string[]) => string)];

/** Wikipedia-style markers: [3], [12][13], [a], [note 1]. Letters are lowercase
 *  only, so labels like [A] stay. (Code like x[1] looks the same; code blocks
 *  are skipped anyway.) */
const FOOTNOTES: Rule = [/\[(?:\d{1,3}|[a-z]|note \d+|nb \d+)\]/g, ""];

/** Editors' notes: [citation needed], [edit], [when?], ... */
const EDITOR_NOTES: Rule = [
  /\[(?:citation needed|clarification needed|better source needed|page needed|edit|when\?|who\?|according to whom\?|dubious[^\]]{0,30}|verification needed)\]/gi,
  "",
];

/** jo.bloggs@example.com -> "jo.bloggs at example.com" */
const EMAILS: Rule = [/\b([\w.+-]+)@([\w-]+(?:\.[\w-]+)+)\b/g, "$1 at $2"];

/** Full URLs -> the site name. Trailing sentence punctuation is kept. */
const URLS: Rule = [
  /\b(?:https?:\/\/|www\.)[^\s<>"'()[\]]+/gi,
  (url) => {
    const trail = /[.,;:!?]+$/.exec(url)?.[0] ?? "";
    const bare = url.slice(0, url.length - trail.length);
    const host = bare.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split(/[/?#:]/)[0];
    return host + trail;
  },
];

/** A bare domain with a path (example.com/page) -> the domain. */
const DOMAIN_PATHS: Rule = [
  /\b((?:[a-z0-9-]+\.)+(?:com|org|net|io|co\.uk|org\.uk|uk|gov|edu|dev|ai|app|info|me))\/[^\s<>"'()[\]]*[^\s<>"'()[\].,;:!?]/gi,
  "$1",
];

const SYMBOLS: Rule[] = [
  [/(\d)\s?°\s?C\b/g, "$1 degrees Celsius"],
  [/(\d)\s?°\s?F\b/g, "$1 degrees Fahrenheit"],
  [/(\d)\s?°/g, "$1 degrees"],
  [/(\d)\s?%/g, "$1 percent"],
  [/~\s?(?=[\d$£€])/g, "about "],
  [/(\d)\s*\+\s*(?=\d)/g, "$1 plus "],
  [/(\d)\s*=\s*(?=\d)/g, "$1 equals "],
  [/\s*(?<!&)&(?!&)\s*/g, " and "],
  [/\s*(?:→|->)\s*/g, " to "],
  [/\band\/or\b/gi, "and or"],
  // word/word -> "word or word" (his/her), but not units or short codes (km/h, TCP/IP).
  [/\b([A-Za-z]{3,})\/([A-Za-z]{3,})\b/g, "$1 or $2"],
];

const ABBREVIATIONS: Rule[] = [
  [/\be\.\s?g\.(?=\s|,|:|$)/gi, "for example"],
  [/\bi\.\s?e\.(?=\s|,|:|$)/gi, "that is"],
  [/\betc\.(\s*)$/i, "etcetera.$1"], // at the end, keep the full stop
  [/\betc\.(?=\s|,|;|\)|$)/gi, "etcetera"],
  [/\bvs\.(?=\s)/gi, "versus"],
  [/\bvs(?=\s)/g, "versus"], // lowercase only without the dot: "VS Code" stays
  [/\bapprox\.(?=\s)/gi, "approximately"],
  [/\bcf\.(?=\s)/gi, "compare"],
];

/** A spaced dash between words reads as a pause; ranges like 2024–25 and
 *  sums like 3 - 2 are left alone. */
const DASHES: Rule = [/(?<=[\p{L}.,;:!?)"”'’])\s+(?:[—–]|--?)\s+(?=[\p{L}"“'‘(])/gu, ", "];

const RULES: Rule[] = [FOOTNOTES, EDITOR_NOTES, EMAILS, URLS, DOMAIN_PATHS, ...SYMBOLS, ...ABBREVIATIONS, DASHES];

/** Number/date/unit rules, added only for what the listening test found wrong. */
export const NUMBER_RULES: Rule[] = [];

/** The sentence as it should be spoken; "" if nothing is left worth saying. */
export function speakable(sentence: string): string {
  let s = sentence;
  for (const [pattern, replacement] of [...RULES, ...NUMBER_RULES]) {
    s = s.replace(pattern, replacement as string);
  }
  s = s
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?)])/g, "$1") // no space before punctuation (left by a removed footnote)
    .replace(/,\s*([.;:!?])/g, "$1") // "then, ." -> "then."
    .replace(/^[\s,;:]+/, "")
    .trim();
  return /[\p{L}\p{N}]/u.test(s) ? s : "";
}
