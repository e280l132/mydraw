#!/usr/bin/env node
// Renders the style picker's thumbnails (web/public/feels/<feel>.png, shown by the Ask panel's
// "ask before drawing" style question, web/src/AskBrief.tsx) from the feel fixture specs in
// tests/fixtures/diagram-eval/specs (invented content). Run after `npm run build` when a look changes:
//   node scripts/feel-thumbs.mjs
// macOS only (uses `sips` to scale); commit the PNGs it writes.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPEC_OF = {
  showcase: "feel-showcase",
  blueprint: "feel-blueprint",
  netmap: "feel-netmap",
  whiteboard: "feel-whiteboard",
  handdrawn: "feel-flow",
  c4: "feel-c4",
  dark: "feel-dark",
};
const WIDTH = 360;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mydraw-feels-"));
const specs = path.join(tmp, "specs");
const shots = path.join(tmp, "shots");
fs.mkdirSync(specs);
for (const f of Object.values(SPEC_OF)) fs.copyFileSync(path.join(root, "tests/fixtures/diagram-eval/specs", `${f}.json`), path.join(specs, `${f}.json`));
execFileSync(process.execPath, [path.join(root, "scripts/diagram-eval.mjs"), "specs", "--specs", specs, "--out", shots], { stdio: "inherit" });

const out = path.join(root, "web/public/feels");
fs.mkdirSync(out, { recursive: true });
for (const [feel, f] of Object.entries(SPEC_OF)) {
  const src = path.join(shots, `${f}.png`);
  if (!fs.existsSync(src)) throw new Error(`no screenshot for ${f}`);
  const dst = path.join(out, `${feel}.png`);
  execFileSync("sips", ["--resampleWidth", String(WIDTH), src, "--out", dst], {
    stdio: "ignore",
  });
  console.log(`${feel.padEnd(11)} ${(fs.statSync(dst).size / 1024).toFixed(0)} KB`);
}
fs.rmSync(tmp, { recursive: true, force: true });
