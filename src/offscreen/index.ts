// Offscreen document script: the audio player. The service worker creates the
// hidden page (offscreen.html) and sends it OffscreenMessages; this splits the
// text into sentences, asks the TTS worker for audio a few sentences ahead,
// plays them in order with Web Audio, and reports TtsStatusMessages back.
// After a while with nothing playing it sends offscreen-idle, and the service
// worker closes this page, which frees the model's memory.

import type {
  DistributiveOmit,
  PlayerReceipt,
  OffscreenIdleMessage,
  OffscreenMessage,
  TtsStatus,
  TtsStatusMessage,
  WorkerReply,
  WorkerRequest,
} from "../shared/messages";
import { AudioCache, cacheKey } from "../shared/audio-cache";
import { speakable } from "../shared/normalize";
import { readingSentences, splitLeadIn } from "../shared/sentences";
import { DEFAULT_SETTINGS, type Settings } from "../shared/settings";

const LOOKAHEAD = 2; // sentences generated ahead of the one playing
/** How long with nothing playing (paused, ended, failed, only preloaded) before
 *  asking to be closed. SPEC.md: 5 minutes. */
const IDLE_MS = __TEST__ ? 3_000 : 5 * 60_000;

/** Seconds since this page was created, for the timing logs. */
const secs = (ms: number) => (ms / 1000).toFixed(2) + " s";

// --- The TTS worker, wrapped so each request is an awaitable promise --------

type Pending = { resolve: (r: WorkerReply) => void; reject: (e: Error) => void; onProgress?: (p: number) => void };
const pending = new Map<number, Pending>();
let nextId = 1;
let worker: Worker | null = null; // created on first use, and again after a crash

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./tts-worker.js", import.meta.url), { type: "module" });
  w.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
    const p = pending.get(data.id);
    if (!p) return;
    if (data.type === "progress") return p.onProgress?.(data.progress);
    pending.delete(data.id);
    data.type === "error" ? p.reject(new Error(data.message)) : p.resolve(data);
  };
  w.onerror = (e) => {
    console.error("[offscreen] TTS worker crashed:", e.message);
    w.terminate();
    worker = null; // the next request starts a fresh one
    modelReady = null; // ...which has to load the model again
    modelLoaded = false;
    for (const p of pending.values()) p.reject(new Error(`TTS worker crashed: ${e.message}`));
    pending.clear();
  };
  return (worker = w);
}

function request(msg: DistributiveOmit<WorkerRequest, "id">, onProgress?: (p: number) => void): Promise<WorkerReply> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ ...msg, id });
  });
}

// --- Player state (lives here, not in the service worker) -------------------

type Clip = { buf: AudioBuffer } & Settings;

const ctx = new AudioContext();
let run = 0; // bumped on start/stop/seek; a playback chain from an older run stops
let gen = 0; // bumped whenever prepared audio becomes stale; the worker skips older requests
let readingId = 0; // from tts-start; sent back with every status
let settings: Settings = { ...DEFAULT_SETTINGS };
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let sentences: string[] = [];
/** What is actually spoken for each sentence (speakable(); "" = skip it). */
let spoken: string[] = [];
let index = 0;
let paused = false;
let source: AudioBufferSourceNode | null = null;
let clips = new Map<number, Promise<Clip>>();
let modelReady: Promise<unknown> | null = null;
let modelLoaded = false;
let startedAt = 0; // when the current tts-start arrived, for the timing log
/** Every clip made while this page is open, by text + voice + speed (SPEC.md, "Audio cache"). */
const cache = new AudioCache<AudioBuffer>();
let made = 0; // clips the worker has actually made (test build reports it)
/** Playback is starting from nothing (start, restart, prev/next): the next
 *  sentence played is cut into a short first part and the rest (splitLeadIn),
 *  so the first audio comes sooner. */
let leadIn = false;
/** The rest of a sentence whose short first part has been asked for. */
let rest: { index: number; text: string } | null = null;

function report(status: TtsStatus, extra: Partial<TtsStatusMessage> = {}): void {
  // Paused while the model is still loading: keep showing "paused".
  if (paused && (status === "downloading" || status === "loading")) return;
  const msg: TtsStatusMessage = {
    target: "background",
    type: "tts-status",
    readingId,
    status,
    index,
    total: sentences.length,
    run,
    ...(__TEST__ ? { made } : {}),
    ...extra,
  };
  idleWhen(status === "paused" || status === "ended" || status === "error");
  console.log("[offscreen]", status, extra.progress ?? "", `sentence ${index + 1}/${sentences.length}`, extra.message ?? "");
  chrome.runtime.sendMessage(msg).catch(() => {}); // the service worker may be restarting
}

/** Start the idle countdown while nothing plays; cancel it when something does. */
function idleWhen(idle: boolean): void {
  clearTimeout(idleTimer);
  if (!idle) return;
  idleTimer = setTimeout(() => {
    // Never close mid-download: that would throw away a partial 300 MB.
    if (modelReady && !modelLoaded) return idleWhen(true);
    const msg: OffscreenIdleMessage = { target: "background", type: "offscreen-idle" };
    chrome.runtime.sendMessage(msg).catch(() => {});
  }, IDLE_MS);
}

function ensureModel(): Promise<unknown> {
  if (!modelReady) {
    const t0 = performance.now();
    console.log(`[offscreen] timing: loading model, ${secs(t0)} after the player was created`);
    modelReady = request({ type: "load" }, (progress) => report("downloading", { progress })).then(
      (reply) => {
        modelLoaded = true;
        const timings = reply.type === "loaded" ? reply.timings : {};
        const parts = Object.entries(timings).map(([k, v]) => `${k} ${secs(v)}`);
        console.log(`[offscreen] timing: model ready in ${secs(performance.now() - t0)} (${parts.join(", ")})`);
      },
      (err) => {
        modelReady = null; // allow a retry on the next start
        throw err;
      },
    );
  }
  return modelReady;
}

/** One piece of audio: from the cache if this text, voice and speed was made before, else from the worker. */
function makeClip(text: string, label: string): Promise<Clip> {
  const used = { ...settings };
  const key = cacheKey(text, used.voice, used.speed);
  const cached = cache.get(key);
  if (cached) return Promise.resolve({ buf: cached, ...used });
  const t0 = performance.now();
  made++;
  const c = request({ type: "generate", run: gen, text, ...used }).then((reply) => {
    if (reply.type !== "generated") throw new Error(`unexpected worker reply ${reply.type}`);
    const buf = ctx.createBuffer(1, reply.samples.length, reply.samplingRate);
    buf.copyToChannel(reply.samples as Float32Array<ArrayBuffer>, 0);
    cache.set(key, buf, buf.length * 4);
    // Time from request to audio; includes waiting behind earlier requests.
    console.log(`[offscreen] timing: ${label} ready ${secs(performance.now() - t0)} after asking (${buf.duration.toFixed(1)} s of audio)`);
    return { buf, ...used };
  });
  c.catch(() => {}); // errors are handled where it's awaited
  return c;
}

/** Audio for sentence i (or, if its first part was cut off, the rest of it). */
function audioFor(i: number): Promise<Clip> {
  let c = clips.get(i);
  if (!c) {
    const isRest = rest?.index === i;
    c = makeClip(isRest ? rest!.text : spoken[i], `sentence ${i + 1}${isRest ? " (rest)" : ""}`);
    clips.set(i, c);
  }
  return c;
}

/** Sentence numbers to prepare from `from` on: the next LOOKAHEAD + 1 that have
 *  something to say (empty ones are skipped, so they mustn't use up the look-ahead). */
function ahead(from: number): number[] {
  const out: number[] = [];
  for (let j = from; j < sentences.length && out.length <= LOOKAHEAD; j++) if (spoken[j]) out.push(j);
  return out;
}

/** Throw away prepared audio (after a seek or a settings change). */
function dropPrepared(): void {
  gen++;
  clips = new Map();
}

async function playCurrent(myRun: number): Promise<void> {
  // Sentences with nothing left to say (e.g. a stray "[12]") are passed over.
  while (index < sentences.length && !spoken[index] && rest?.index !== index) index++;
  if (index >= sentences.length) {
    report("ended");
    return;
  }
  // Starting from nothing: ask for a short first part of this sentence first.
  let head: string | null = null;
  if (leadIn) {
    leadIn = false;
    // Not if the whole sentence is already cached: it plays at once anyway.
    const whole = cache.has(cacheKey(spoken[index], settings.voice, settings.speed));
    const pieces = whole ? [spoken[index]] : splitLeadIn(spoken[index]);
    if (pieces.length === 2) {
      head = pieces[0];
      rest = { index, text: pieces[1] };
      clips.delete(index);
    }
  }
  const continuing = !head && rest?.index === index; // playing the rest of a cut sentence

  let headClip = head !== null ? makeClip(head, `sentence ${index + 1} (first part)`) : null;
  let headGen = gen;
  for (const j of ahead(index)) audioFor(j);

  let clip: Clip;
  for (;;) {
    const p = headClip ?? audioFor(index);
    try {
      clip = await p;
      break;
    } catch (err) {
      if (myRun !== run) return;
      if (headClip && gen !== headGen) {
        // dropped by a settings change: make it again
        headClip = makeClip(head!, `sentence ${index + 1} (first part)`);
        headGen = gen;
        continue;
      }
      if (!headClip && clips.get(index) !== p) continue; // dropped by a settings change: make it again
      report("error", { message: String(err) });
      return;
    }
  }
  if (myRun !== run) return;
  if (!headClip) clips.delete(index); // the rest of a cut sentence stays queued under its index

  const src = ctx.createBufferSource();
  src.buffer = clip.buf;
  src.connect(ctx.destination);
  src.onended = () => {
    if (myRun !== run || source !== src) return;
    source = null;
    if (!headClip) {
      // A whole sentence, or the rest of a cut one, has finished.
      if (rest?.index === index) rest = null;
      index++;
    }
    void playCurrent(myRun);
  };
  source = src;
  src.start(); // if paused, the AudioContext is suspended, so this waits silently
  if (startedAt) {
    console.log(`[offscreen] timing: first audio ${secs(performance.now() - startedAt)} after tts-start`);
    startedAt = 0;
  }
  if (!continuing) report(paused ? "paused" : "playing", paused ? {} : { voice: clip.voice, speed: clip.speed });
}

function stopSource(): void {
  if (!source) return;
  source.onended = null;
  source.stop();
  source = null;
}

async function start(id: number, title: string, text: string, startIndex: number, s: Settings): Promise<void> {
  stop();
  startedAt = performance.now();
  readingId = id;
  settings = { ...s };
  const myRun = run;
  sentences = readingSentences(title, text);
  spoken = sentences.map(speakable);
  index = Math.min(startIndex, sentences.length);
  console.log(`[offscreen] start: ${sentences.length} sentences, from ${index + 1}, ${settings.voice} at ${settings.speed}×`);
  if (!sentences.length) return report("ended");

  report("loading");
  try {
    await ensureModel();
  } catch (err) {
    if (myRun === run) report("error", { message: String(err instanceof Error ? err.message : err) });
    return;
  }
  if (myRun !== run) return;
  if (!paused) report("loading"); // model ready; first sentence on its way
  leadIn = true;
  await playCurrent(myRun);
}

function pause(): void {
  paused = true;
  void ctx.suspend();
  report("paused");
}

function resume(): void {
  paused = false;
  void ctx.resume();
  report(source ? "playing" : "loading");
}

/** Prev/next: play sentence i now, or move there and stay paused. */
function seek(i: number): void {
  if (!sentences.length) return;
  run++;
  stopSource();
  dropPrepared();
  const back = i < index;
  index = Math.max(0, Math.min(i, sentences.length));
  // Going back onto a sentence with nothing to say: keep going back, or the
  // forward skip in playCurrent would land where you started.
  if (back) while (index > 0 && !spoken[index]) index--;
  rest = null;
  leadIn = true;
  console.log(`[offscreen] seek to sentence ${index + 1}`);
  const myRun = run;
  // Still loading: play once it's ready, unless another seek/start/stop came first.
  if (!modelLoaded) {
    void ensureModel().then(
      () => {
        if (myRun === run) void playCurrent(myRun);
      },
      () => {},
    );
    return;
  }
  void playCurrent(myRun); // while paused, the new sentence waits silently in the suspended context
}

/** New voice/speed: the current sentence finishes; everything after it is remade. */
function changeSettings(s: Settings): void {
  settings = { ...s };
  console.log(`[offscreen] settings: ${settings.voice} at ${settings.speed}×, from the next sentence`);
  if (!sentences.length) return;
  dropPrepared();
  // Nothing playing yet, or only the first part of a cut sentence: the current
  // one (or its rest) is remade too.
  const first = source && rest?.index !== index ? index + 1 : index;
  for (const j of ahead(index)) if (j >= first) audioFor(j); // the same window as playback's look-ahead
}

function stop(): void {
  run++;
  stopSource();
  dropPrepared();
  sentences = [];
  spoken = [];
  index = 0;
  rest = null;
  leadIn = false;
  paused = false;
  startedAt = 0;
  void ctx.resume();
  idleWhen(true);
}

function preload(): void {
  console.log("[offscreen] preload requested");
  ensureModel().then(
    () => {
      if (!sentences.length) idleWhen(true); // loaded but nothing to play: start the idle countdown
    },
    (err) => console.error("[offscreen] preload failed:", err),
  );
}

chrome.runtime.onMessage.addListener((msg: OffscreenMessage, _sender, sendResponse) => {
  if (msg?.target !== "offscreen") return;
  switch (msg.type) {
    case "tts-start":
      void start(msg.readingId, msg.title, msg.text, msg.index, { voice: msg.voice, speed: msg.speed });
      break;
    case "tts-pause":
      pause();
      break;
    case "tts-resume":
      resume();
      break;
    case "tts-stop":
      stop();
      break;
    case "tts-seek":
      seek(msg.index);
      break;
    case "tts-settings":
      changeSettings({ voice: msg.voice, speed: msg.speed });
      break;
    case "tts-preload":
      preload();
      break;
  }
  // Confirm receipt, after handling (start's first steps run synchronously, so
  // readingId and run are already updated). Other pages (the side panel) also
  // get every message, so "sent without error" doesn't mean this page heard it.
  sendResponse({ received: true, readingId: sentences.length ? readingId : 0, run } satisfies PlayerReceipt);
});

console.log(`[offscreen] ready, ${secs(performance.now())} after the player was created`);
idleWhen(true); // closes itself if nothing ever asks it to play
