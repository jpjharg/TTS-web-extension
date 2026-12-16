// The message loop shared by both TTS workers (real and fake). The offscreen
// document starts the worker and sends it WorkerRequests; this answers each
// with WorkerReplies. Requests run one at a time, in order.

import type { WorkerReply, WorkerRequest } from "../shared/messages";

export interface Engine {
  /** Load the model; report overall download progress 0-100. */
  load(onProgress: (percent: number) => void): Promise<void>;
  generate(text: string, voice: string): Promise<{ samples: Float32Array; samplingRate: number }>;
}

export function serve(engine: Engine): void {
  const post = (reply: WorkerReply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer });
  let queue = Promise.resolve();
  let latestRun = 0; // newest player run seen; older queued requests are skipped

  self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
    if (data.type === "generate") latestRun = Math.max(latestRun, data.run);
    queue = queue.then(async () => {
      try {
        if (data.type === "generate" && data.run < latestRun) throw new Error("cancelled: reading was stopped");
        if (data.type === "load") {
          await engine.load((progress) => post({ id: data.id, type: "progress", progress }));
          post({ id: data.id, type: "loaded" });
        } else {
          const { samples, samplingRate } = await engine.generate(data.text, data.voice);
          post({ id: data.id, type: "generated", samples, samplingRate }, [samples.buffer]);
        }
      } catch (err) {
        post({ id: data.id, type: "error", message: err instanceof Error ? err.message : String(err) });
      }
    });
  };
}
