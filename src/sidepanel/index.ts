// Side panel script. Chrome runs it when the panel opens (toolbar button).
// It talks only to the service worker:
//   sends    preload (on open), panel-get-state, panel-command
//   receives state-changed
// and reads/writes voice and speed in chrome.storage.sync, which the service
// worker watches. It keeps no state of its own beyond what it's showing.

import type {
  PanelCommand,
  PanelCommandMessage,
  PanelCommandResult,
  PanelGetStateMessage,
  PanelState,
  PreloadMessage,
  StateChangedMessage,
} from "../shared/messages";
import { normalizeSettings, SETTINGS_KEY, type Settings } from "../shared/settings";
import { VOICES } from "../shared/voices";

const ALL_SITES = { origins: ["<all_urls>"] };
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let state: PanelState = { reading: null };
let panelTabId: number | undefined; // the tab beside this panel
let lastCommand: PanelCommand | null = null; // retried after access is granted

// --- The tab beside the panel -----------------------------------------------------

async function findPanelTab(): Promise<number | undefined> {
  // Test build only: the test opens this page in a normal tab and says which tab it's "beside".
  if (__TEST__) {
    const t = new URLSearchParams(location.search).get("tab");
    if (t) return Number(t);
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

// --- Talking to the service worker --------------------------------------------------

async function send(command: PanelCommand): Promise<void> {
  panelTabId = await findPanelTab();
  if (panelTabId === undefined) return;
  lastCommand = command;
  const msg: PanelCommandMessage = { target: "background", type: "panel-command", command, tabId: panelTabId };
  const result = (await chrome.runtime.sendMessage(msg)) as PanelCommandResult | undefined;
  $("access").hidden = !result?.needsAccess;
  $("access-declined").hidden = true;
  $("notice").textContent = result?.error ? `Couldn't read this tab: ${result.error}` : "";
  $("notice").hidden = !result?.error;
}

async function allowAccess(): Promise<void> {
  // Must run straight from the click: Chrome only shows the prompt for a user gesture.
  const granted = await chrome.permissions.request(ALL_SITES);
  if (!granted) {
    $("access-declined").hidden = false;
    return;
  }
  $("access").hidden = true;
  // Retry as an explicit "read this tab": a plain play/pause could now pause
  // a reading started meanwhile (e.g. by the shortcut).
  if (lastCommand) await send("read-this-tab");
}

// --- Showing the state ----------------------------------------------------------------

function statusText(r: NonNullable<PanelState["reading"]>): string {
  const where = r.total ? `Sentence ${Math.min(r.index + 1, r.total)} of ${r.total}` : "";
  switch (r.status) {
    case "downloading":
      return `Downloading the voice model… ${r.progress ?? 0}%`;
    case "loading":
      return where ? `Loading… · ${where}` : "Loading…";
    case "playing":
      return `Reading · ${where}`;
    case "paused":
      return `Paused · ${where}`;
    case "ended":
      return "Finished";
    case "error":
      return `Error: ${r.message ?? "something went wrong (see the service worker console)"}`;
  }
}

function render(): void {
  const r = state.reading;
  const active = r && r.status !== "ended" && r.status !== "error";

  $("title").textContent = r ? r.title || "Untitled page" : "Nothing playing";
  $("status").textContent = r ? statusText(r) : "Press play to read this tab.";
  $("status").classList.toggle("error", r?.status === "error");
  $("bar-fill").style.width = r?.total ? `${(100 * Math.min(r.index + 1, r.total)) / r.total}%` : r?.status === "downloading" ? `${r.progress ?? 0}%` : "0";

  $("play").textContent = !active ? "Play" : r.status === "paused" ? "Resume" : "Pause";
  $<HTMLButtonElement>("prev").disabled = !active || !r.total;
  $<HTMLButtonElement>("next").disabled = !active || !r.total;
  $("read-this-tab").hidden = !active || panelTabId === undefined || r.tabId === panelTabId;
  // You scrolled the page away from the sentence being read.
  $("back-to-reading").hidden = !active || r.following;
}

async function refreshState(): Promise<void> {
  panelTabId = await findPanelTab();
  const msg: PanelGetStateMessage = { target: "background", type: "panel-get-state" };
  state = ((await chrome.runtime.sendMessage(msg)) as PanelState | undefined) ?? { reading: null };
  render();
}

// --- Settings -------------------------------------------------------------------------

function fillVoices(): void {
  const select = $<HTMLSelectElement>("voice");
  for (const group of ["American English", "British English"] as const) {
    const og = document.createElement("optgroup");
    og.label = group;
    for (const v of VOICES.filter((v) => v.group === group)) og.append(new Option(`${v.name} (grade ${v.grade})`, v.id));
    select.append(og);
  }
}

function showSettings(s: Settings): void {
  $<HTMLInputElement>("speed").value = String(s.speed);
  $("speed-value").textContent = `${s.speed.toFixed(1)}×`;
  $<HTMLSelectElement>("voice").value = s.voice;
}

async function loadSettings(): Promise<void> {
  showSettings(normalizeSettings((await chrome.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY]));
}

async function saveSettings(): Promise<void> {
  const s = normalizeSettings({ speed: $<HTMLInputElement>("speed").value, voice: $<HTMLSelectElement>("voice").value });
  await chrome.storage.sync.set({ [SETTINGS_KEY]: s }); // the service worker sees this and tells the player
}

/** Show the shortcut actually assigned (you can change it at chrome://extensions/shortcuts). */
async function showShortcut(): Promise<void> {
  const cmd = (await chrome.commands.getAll()).find((c) => c.name === "toggle-reading");
  const key = cmd?.shortcut || "no shortcut set";
  document.querySelectorAll(".shortcut").forEach((el) => (el.textContent = key));
}

// --- Wiring ---------------------------------------------------------------------------

$("play").addEventListener("click", () => void send("play-pause"));
$("read-this-tab").addEventListener("click", () => void send("read-this-tab"));
$("back-to-reading").addEventListener("click", () => void send("back-to-reading"));
$("prev").addEventListener("click", () => void send("prev"));
$("next").addEventListener("click", () => void send("next"));
$("allow").addEventListener("click", () => void allowAccess());

$("speed").addEventListener("input", () => {
  $("speed-value").textContent = `${Number($<HTMLInputElement>("speed").value).toFixed(1)}×`;
});
$("speed").addEventListener("change", () => void saveSettings()); // on release, not every step
$("voice").addEventListener("change", () => void saveSettings());

chrome.runtime.onMessage.addListener((msg: StateChangedMessage) => {
  if (msg?.target !== "panel" || msg.type !== "state-changed") return;
  state = msg.state;
  render();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && SETTINGS_KEY in changes) showSettings(normalizeSettings(changes[SETTINGS_KEY].newValue));
});

// Switching tabs changes which tab is "beside" the panel.
chrome.tabs.onActivated.addListener(() => void refreshState());

fillVoices();
void loadSettings();
void showShortcut();
void refreshState();
// Start loading the model now, so it's ready (or nearly) when you press play.
chrome.runtime.sendMessage({ target: "background", type: "preload" } satisfies PreloadMessage).catch(() => {});
