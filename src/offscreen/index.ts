// Offscreen document script: the audio player. The service worker creates the
// hidden page (offscreen.html) and sends it OffscreenMessages; this splits the
// text into sentences, asks the TTS worker for audio a few sentences ahead,
// plays them in order with Web Audio, and reports TtsStatusMessages back.
// After a while with nothing playing it sends offscreen-idle, and the service
// worker closes this page, which frees the model's memory.

import type {
  DistributiveOmit,
  OffscreenIdleMessage,
  OffscreenMessage,
  TtsStatus,
  TtsStatusMessage,
  WorkerReply,
  WorkerRequest,
} from "../shared/messages";
import { readingSentences } from "../shared/sentences";

const VOICE = "af_heart";
const LOOKAHEAD = 2; // sentences generated ahead of the one playing
/** How long with nothing playing (paused, ended, failed) before asking to be closed. */
const IDLE_MS = __TEST__ ? 3_000 : 30_000;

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

const ctx = new AudioContext();
let run = 0; // bumped on every start/stop; work from an older run is ignored
let readingId = 0; // from tts-start; sent back with every status
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let sentences: string[] = [];
let index = 0;
let paused = false;
let source: AudioBufferSourceNode | null = null;
let buffers = new Map<number, Promise<AudioBuffer>>();
let modelReady: Promise<unknown> | null = null;
let modelLoaded = false;

function report(status: TtsStatus, extra: Partial<TtsStatusMessage> = {}): void {
  // Paused while the model is still loading: keep showing "paused".
  if (paused && (status === "downloading" || status === "loading")) return;
  const msg: TtsStatusMessage = { target: "background", type: "tts-status", readingId, status, index, ...extra };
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
  modelReady ??= request({ type: "load" }, (progress) => report("downloading", { progress })).then(
    () => (modelLoaded = true),
    (err) => {
      modelReady = null; // allow a retry on the next start
      throw err;
    },
  );
  return modelReady;
}

function audioFor(i: number): Promise<AudioBuffer> {
  let b = buffers.get(i);
  if (!b) {
    b = request({ type: "generate", run, text: sentences[i], voice: VOICE }).then((reply) => {
      if (reply.type !== "generated") throw new Error(`unexpected worker reply ${reply.type}`);
      const buf = ctx.createBuffer(1, reply.samples.length, reply.samplingRate);
      buf.copyToChannel(reply.samples as Float32Array<ArrayBuffer>, 0);
      return buf;
    });
    b.catch(() => {}); // errors are handled where it's awaited
    buffers.set(i, b);
  }
  return b;
}

async function playCurrent(myRun: number): Promise<void> {
  if (index >= sentences.length) {
    report("ended");
    return;
  }
  for (let j = index; j <= Math.min(index + LOOKAHEAD, sentences.length - 1); j++) audioFor(j);

  let buf: AudioBuffer;
  try {
    buf = await audioFor(index);
  } catch (err) {
    if (myRun === run) report("error", { message: String(err) });
    return;
  }
  if (myRun !== run) return;
  buffers.delete(index);

  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.onended = () => {
    if (myRun !== run || source !== src) return;
    source = null;
    index++;
    void playCurrent(myRun);
  };
  source = src;
  src.start(); // if paused, the AudioContext is suspended, so this waits silently
  report(paused ? "paused" : "playing");
}

async function start(id: number, title: string, text: string, startIndex: number): Promise<void> {
  stop();
  readingId = id;
  const myRun = run;
  sentences = readingSentences(title, text);
  index = Math.min(startIndex, sentences.length);
  console.log(`[offscreen] start: ${sentences.length} sentences, from ${index + 1}`);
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

function stop(): void {
  run++;
  if (source) {
    source.onended = null;
    source.stop();
    source = null;
  }
  buffers = new Map();
  sentences = [];
  index = 0;
  paused = false;
  void ctx.resume();
  idleWhen(true);
}

chrome.runtime.onMessage.addListener((msg: OffscreenMessage) => {
  if (msg?.target !== "offscreen") return;
  switch (msg.type) {
    case "tts-start":
      void start(msg.readingId, msg.title, msg.text, msg.index);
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
  }
});

console.log("[offscreen] ready");
