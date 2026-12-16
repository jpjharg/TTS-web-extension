// Entry point for the spike page. esbuild bundles this into spike/dist/main.js,
// which index.html loads. The model itself runs in a worker (worker.js), so
// this file only handles the buttons, the audio player and the results table.

import { TtsWorker } from "./tts-client.js";
import { runBenchmark } from "./bench.js";

const $ = (id) => document.getElementById(id);
const status = (msg) => {
  $("status").textContent = msg;
};

// --- Speak: one worker kept alive, replaced when the config changes -------

let speaker = null; // { key, client }

async function getSpeaker(key) {
  if (speaker?.key === key) return speaker.client;
  speaker?.client.terminate();
  speaker = null;

  const [device, dtype] = key.split(":");
  const client = new TtsWorker((p) => status(`loading ${key}: ${p.file} ${Math.round(p.progress)}%`));
  try {
    const { loadSeconds, voices } = await client.load(device, dtype);
    console.log(`[spike] loaded ${key} in ${loadSeconds.toFixed(2)} s`);
    fillVoices(voices);
  } catch (err) {
    client.terminate();
    throw err;
  }
  speaker = { key, client };
  return client;
}

function fillVoices(voices) {
  const select = $("voice");
  const chosen = select.value;
  select.innerHTML = "";
  for (const [id, info] of Object.entries(voices)) {
    select.add(new Option(`${id} (${info.language}, grade ${info.overallGrade})`, id));
  }
  select.value = chosen in voices ? chosen : "af_heart";
}

async function speak() {
  const text = $("text").value.trim();
  if (!text) return;
  setBusy(true);
  try {
    const client = await getSpeaker($("config").value);
    status("generating…");
    const { genSeconds, audioSeconds, wav } = await client.generate(text, $("voice").value);

    const player = $("player");
    if (player.src) URL.revokeObjectURL(player.src);
    player.src = URL.createObjectURL(wav);
    player.play();

    const msg = `${speaker.key}, ${$("voice").value}: ${genSeconds.toFixed(2)} s to make ${audioSeconds.toFixed(2)} s of audio, RTF ${(genSeconds / audioSeconds).toFixed(2)}`;
    console.log("[spike]", msg);
    status(msg);
  } catch (err) {
    console.error("[spike] speak failed:", err);
    status("Error: " + err.message);
  } finally {
    setBusy(false);
  }
}

// --- Benchmark -----------------------------------------------------------

async function bench() {
  setBusy(true);
  // Free the Speak worker so only one model is in memory at a time.
  speaker?.client.terminate();
  speaker = null;
  $("results").replaceChildren();
  try {
    const t0 = performance.now();
    const rows = await runBenchmark(status, renderTable);
    console.log("[spike] benchmark results (RTF < 1 = faster than playback):");
    console.table(rows);
    status(`Benchmark done in ${((performance.now() - t0) / 1000).toFixed(0)} s.`);
  } catch (err) {
    console.error("[spike] benchmark failed:", err);
    status("Error: " + err.message);
  } finally {
    setBusy(false);
  }
}

function renderTable(rows) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const table = document.createElement("table");
  table.insertRow().append(...cols.map((c) => Object.assign(document.createElement("th"), { textContent: c })));
  for (const r of rows) {
    const tr = table.insertRow();
    for (const c of cols) tr.insertCell().textContent = r[c] ?? "";
  }
  $("results").replaceChildren(table);
}

function setBusy(busy) {
  $("speak").disabled = busy;
  $("bench").disabled = busy;
}

$("speak").addEventListener("click", speak);
$("bench").addEventListener("click", bench);
console.log("[spike] page ready");
