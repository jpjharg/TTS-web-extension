// The voices the side panel offers: Kokoro voices graded C or better on the
// model card (https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX),
// best first within each group. Used by the panel (the picker) and by
// settings.ts (to reject unknown voices).

export interface Voice {
  id: string;
  name: string;
  group: "American English" | "British English";
  grade: string;
}

export const VOICES: readonly Voice[] = [
  { id: "af_heart", name: "Heart", group: "American English", grade: "A" },
  { id: "af_bella", name: "Bella", group: "American English", grade: "A-" },
  { id: "af_nicole", name: "Nicole", group: "American English", grade: "B-" },
  { id: "af_aoede", name: "Aoede", group: "American English", grade: "C+" },
  { id: "af_kore", name: "Kore", group: "American English", grade: "C+" },
  { id: "af_sarah", name: "Sarah", group: "American English", grade: "C+" },
  { id: "am_fenrir", name: "Fenrir", group: "American English", grade: "C+" },
  { id: "am_michael", name: "Michael", group: "American English", grade: "C+" },
  { id: "am_puck", name: "Puck", group: "American English", grade: "C+" },
  { id: "af_alloy", name: "Alloy", group: "American English", grade: "C" },
  { id: "af_nova", name: "Nova", group: "American English", grade: "C" },
  { id: "bf_emma", name: "Emma", group: "British English", grade: "B-" },
  { id: "bf_isabella", name: "Isabella", group: "British English", grade: "C" },
  { id: "bm_fable", name: "Fable", group: "British English", grade: "C" },
  { id: "bm_george", name: "George", group: "British English", grade: "C" },
];

export const DEFAULT_VOICE = "af_heart";

export function isVoice(id: unknown): id is string {
  return typeof id === "string" && VOICES.some((v) => v.id === id);
}
