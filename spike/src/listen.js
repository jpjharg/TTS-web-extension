// Listening test for Phase 4's text normalisation (SPEC.md). Runs in the spike
// page listen.html; uses the spike's own Kokoro worker (worker.js) and the
// extension's real speakable() rules from src/shared/normalize.ts.

import { speakable } from "../../src/shared/normalize.ts";
import { TtsWorker } from "./tts-client.js";

const SECTIONS = {
  "Numbers, dates, units (listen to Raw; note any that sound wrong)": [
    "There were 1,200 people there.",
    "The population was 1,234,567 in total.",
    "It measured 3.5 metres.",
    "It cost £3.50, or $4.20.",
    "The 2024–25 season was the best yet.",
    "She was born in 1987.",
    "It happened in the 1990s.",
    "He came 3rd, and she came 21st.",
    "The train leaves at 14:30.",
    "We walked 12 km in the rain.",
    "The bag weighed 5kg.",
    "The page loads 10x faster.",
    "Add 3/4 of a cup.",
    "The meeting is on 12/03/2024.",
    "It was 3 March 2024.",
    "Between 50–60 people came.",
    "A score of 7-3.",
    "Version 2.1.4 was released.",
    "Call 0800 123 4567.",
    "It was -5 degrees.",
    "Chapter IV begins here.",
    "World War II ended in 1945.",
    "It costs €1.5m.",
    "A 4K screen at 120Hz.",
  ],
  Footnotes: ["The lamp was lit at sunset.[3]", "It was built in 1840[12][13] by hand.", "This is disputed.[citation needed]"],
  "URLs and emails": [
    "Read it at https://www.bbc.co.uk/news/articles/x123.",
    "See example.com/page/two for details.",
    "Email jo.bloggs@example.com today.",
  ],
  Symbols: [
    "Salt & pepper.",
    "Prices rose 5% this year.",
    "It was 21°C outside.",
    "It takes ~5 minutes.",
    "Remember 2 + 2 = 4.",
    "Ask his/her opinion.",
    "London → Paris.",
  ],
  Abbreviations: [
    "Birds, e.g. gulls, nest here.",
    "The keeper, i.e. the man in charge, slept.",
    "Flour, oil, coal, etc.",
    "England vs. France.",
    "It weighs approx. 3 tonnes.",
  ],
  Dashes: ["He waited — then he left.", "He waited - then he left."],
};

const $ = (id) => document.getElementById(id);
const status = (text) => ($("status").textContent = text);
let client = null;
const cache = new Map(); // "voice|text" -> object URL of the WAV

function render() {
  let n = 0;
  for (const [title, rows] of Object.entries(SECTIONS)) {
    const h = document.createElement("h2");
    h.textContent = title;
    const table = document.createElement("table");
    table.innerHTML = "<tr><th>#</th><th>Raw</th><th>Fixed (what the extension says)</th><th></th></tr>";
    for (const raw of rows) {
      n++;
      const fixed = speakable(raw);
      const tr = table.insertRow();
      tr.innerHTML = `<td class="n">${n}</td><td></td><td></td><td class="b"></td>`;
      tr.cells[1].textContent = raw;
      if (fixed === raw) tr.cells[2].innerHTML = '<span class="same">(no change)</span>';
      else tr.cells[2].textContent = fixed || "(skipped: nothing to say)";
      const rawBtn = button("Raw", raw);
      tr.cells[3].append(rawBtn);
      if (fixed && fixed !== raw) tr.cells[3].append(" ", button("Fixed", fixed));
    }
    $("sections").append(h, table);
  }
}

function button(label, text) {
  const b = document.createElement("button");
  b.textContent = label;
  b.className = "say";
  b.disabled = true;
  b.onclick = () => void say(text);
  return b;
}

async function say(text) {
  const voice = $("voice").value;
  const key = `${voice}|${text}`;
  try {
    if (!cache.has(key)) {
      status(`Generating: ${text}`);
      const { wav } = await client.generate(text, voice);
      cache.set(key, URL.createObjectURL(wav));
    }
    status(`Playing: ${text}`);
    $("player").src = cache.get(key);
    await $("player").play();
  } catch (err) {
    status(`Error: ${err.message}`);
  }
}

async function load() {
  $("load").disabled = true;
  client = new TtsWorker(({ file, progress }) => status(`Downloading ${file}: ${Math.round(progress)}%`));
  let result;
  try {
    status("Loading on WebGPU…");
    result = await client.load("webgpu", "fp32");
  } catch (err) {
    status(`WebGPU failed (${err.message}); loading on WASM…`);
    client.terminate();
    client = new TtsWorker(({ file, progress }) => status(`Downloading ${file}: ${Math.round(progress)}%`));
    result = await client.load("wasm", "q8");
  }
  const select = $("voice");
  select.innerHTML = "";
  for (const id of Object.keys(result.voices)) select.add(new Option(id, id));
  select.value = "af_heart";
  document.querySelectorAll("button.say").forEach((b) => (b.disabled = false));
  status(`Model ready in ${result.loadSeconds.toFixed(1)} s. Press Raw / Fixed.`);
}

$("load").onclick = () => void load();
render();
