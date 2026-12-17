// Checks `npm run package`'s zip (SPEC.md, "A zip to share"). Needs dist/, which
// `npm run check` builds first; skipped when it isn't there.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** File names in a zip, from its central directory. */
function zipNames(zip: Buffer): string[] {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = zip.readUInt32LE(end + 16);
  const names: string[] = [];
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    names.push(zip.toString("utf8", at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra;
  }
  return names;
}

describe.skipIf(!existsSync("dist/manifest.json"))("npm run package", () => {
  it("makes a zip with the extension, INSTALL.txt and the icons, and no source maps", () => {
    execFileSync(process.execPath, ["scripts/package.mjs"]);
    const { version } = JSON.parse(readFileSync("dist/manifest.json", "utf8"));
    const names = zipNames(readFileSync(`release/read-aloud-${version}.zip`));
    for (const f of ["manifest.json", "INSTALL.txt", "background.js", "icons/icon-128.png", "ort/ort-wasm-simd-threaded.jsep.wasm"]) {
      expect(names).toContain(f);
    }
    expect(names.filter((n) => n.endsWith(".map"))).toEqual([]);
  });
});
