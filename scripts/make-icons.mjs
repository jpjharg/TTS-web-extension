// Makes the extension's icons (16, 32, 48, 128 px) from speaker_icon.png.
// Run by hand when the picture changes: `node scripts/make-icons.mjs`; the
// PNGs in src/icons/ are committed, so normal builds don't need a browser.
// Resizes in a headless browser (Playwright's Chromium), halving step by step
// so small sizes stay smooth.

import { chromium } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";

const SOURCE = "speaker_icon.png";
const SIZES = [16, 32, 48, 128];

const dataUrl = `data:image/png;base64,${(await readFile(SOURCE)).toString("base64")}`;
const browser = await chromium.launch({ channel: "chromium" });
const page = await browser.newPage();
const out = await page.evaluate(
  async ({ dataUrl, sizes }) => {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const resize = (size) => {
      let src = img;
      let w = img.width;
      while (w / 2 >= size) {
        // halve until close, then one last step to the exact size
        w = Math.round(w / 2);
        const c = document.createElement("canvas");
        c.width = c.height = w;
        const g = c.getContext("2d");
        g.imageSmoothingQuality = "high";
        g.drawImage(src, 0, 0, w, w);
        src = c;
      }
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(src, 0, 0, size, size);
      return c.toDataURL("image/png");
    };
    return Object.fromEntries(sizes.map((s) => [s, resize(s)]));
  },
  { dataUrl, sizes: SIZES },
);
await browser.close();

for (const size of SIZES) {
  await writeFile(`src/icons/icon-${size}.png`, Buffer.from(out[size].split(",")[1], "base64"));
  console.log(`src/icons/icon-${size}.png`);
}
