// End-to-end smoke test: launches the built app with Playwright and exercises its features,
// including the MCP server driving the app (Phase 2).
// Usage: npm run smoke   (set SMOKE_SCREENSHOTS=<dir> to keep screenshots)
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { electronBinary } from "./electron-app.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mydraw-smoke-"));
const userData = path.join(work, "userData");
const libraryDir = path.join(work, "library");
const shots = process.env.SMOKE_SCREENSHOTS || work;
fs.mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what, timeout = 10000) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeout) {
      // What the window showed (CI keeps SMOKE_SCREENSHOTS as an artifact).
      await lastPage?.screenshot({ path: path.join(shots, "failure.png"), timeout: 5000 }).catch(() => undefined);
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(100);
  }
}
let lastPage = null;
// A failed Playwright call ends the run here: keep a picture of the window first.
process.on("uncaughtException", async (e) => {
  console.error(e);
  await lastPage?.screenshot({ path: path.join(shots, "failure.png"), timeout: 5000 }).catch(() => undefined);
  process.exit(1);
});

// A stand-in for the Fontsource API and CDN (font catalog downloads), so the smoke test runs offline.
const http = await import("node:http");
const fakeFontDir = path.join(root, "node_modules/@fontsource/bangers");
const fakeRanges = JSON.parse(fs.readFileSync(path.join(fakeFontDir, "unicode.json"), "utf8"));
const fakeFont = { id: "smoke-display", family: "Smoke Display", subsets: ["latin", "latin-ext"], weights: [400], styles: ["normal"], defSubset: "latin", category: "display", license: "OFL-1.1", type: "google" };
const drawioHits = { bundle: 0 };
const fontServer = http.createServer((req, res) => {
  const send = (code, body, type = "application/json") => {
    res.writeHead(code, { "Content-Type": type });
    res.end(body);
  };
  // Also a stand-in for GitHub's "latest release" (in-app updates, MYDRAW_UPDATE_API).
  if (req.url === "/repos/e280l132/mydraw/releases/latest") {
    // Both installers, like a real release (the app picks its own platform's).
    const assets = ["mydraw-99.0.0-arm64.dmg", "mydraw-99.0.0-x64-setup.exe"].flatMap((f) => [f, `${f}.sha256`]).map((name) => ({ name, browser_download_url: `https://github.com/e280l132/mydraw/releases/download/v99.0.0/${name}`, size: 1 }));
    return send(200, JSON.stringify({ tag_name: "v99.0.0", draft: false, prerelease: false, body: "## 99.0\n- smoke", html_url: "https://github.com/e280l132/mydraw/releases", assets }));
  }
  // Also a stand-in for raw.githubusercontent.com/jgraph/drawio (draw.io packs, MYDRAW_DRAWIO_ORIGIN):
  // a two-set stencil bundle and a one-palette PID sidebar; other sidebars are missing.
  if (req.url === "/jgraph/drawio/v32.7.7/src/main/webapp/js/stencils.min.js") {
    drawioHits.bundle++;
    return send(200, fs.readFileSync(path.join(root, "tests/fixtures/drawio/stencils-sample.js")), "text/javascript");
  }
  if (req.url === "/jgraph/drawio/v32.7.7/src/main/webapp/js/diagramly/sidebar/Sidebar-PID.js") {
    return send(
      200,
      `Sidebar.prototype.addPidMixersPalette = function() {
        var s = 'shape=mxgraph.pid.mixers.';
        this.addPaletteFunctions('pidMixers', 'Process Engineering / Mixers', false, [
          this.createVertexTemplateEntry(s + 'kneader;', 50, 40, '', 'Kneader'),
          this.createVertexTemplateEntry('shape=mxgraph.pid2valves.valve;', 50, 40, '', 'JS drawn (skipped)')
        ]);
      };`,
      "text/javascript",
    );
  }
  if (req.url === "/v1/fonts") return send(200, JSON.stringify([fakeFont, { ...fakeFont, id: "smoke-icons", family: "Smoke Icons", category: "icons" }]));
  if (req.url === "/v1/fonts/smoke-display") return send(200, JSON.stringify({ ...fakeFont, unicodeRange: fakeRanges }));
  const m = /^\/fontsource\/fonts\/smoke-display@latest\/(latin(?:-ext)?)-400-normal\.woff2$/.exec(req.url);
  if (m) return send(200, fs.readFileSync(path.join(fakeFontDir, "files", `bangers-${m[1]}-400-normal.woff2`)), "font/woff2");
  send(404, "not found", "text/plain");
});
await new Promise((r) => fontServer.listen(0, "127.0.0.1", r));
const fontOrigin = `http://127.0.0.1:${fontServer.address().port}`;
const pkgVersion = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;

// A stand-in for Claude Code's `claude` (Ask Claude box, MYDRAW_CLAUDE): records its arguments and
// prompt, starts the MCP server from --mcp-config exactly as claude would, adds a rectangle to the
// drawing named in the system prompt through it, and prints stream-json like `claude -p`. A prompt
// with SLOW waits after the first tool call (for Cancel). With --input-format=stream-json (a picture,
// item 17) stdin is one user message: its text is the prompt, its image block is logged, and a
// "Rebuild the picture" prompt builds one node with build_diagram (at the x / y the recipe names).
const fakeClaude = path.join(work, "fake-claude.mjs");
const fakeClaudeLog = path.join(work, "fake-claude.json");
fs.writeFileSync(
  fakeClaude,
  `#!${process.execPath}
import { spawn } from "node:child_process";
import fs from "node:fs";
const args = process.argv.slice(2);
const opt = (name) => args.find((a) => a.startsWith(name + "="))?.slice(name.length + 1);
let prompt = "";
for await (const c of process.stdin) prompt += c;
let image = null;
if (args.includes("--input-format=stream-json")) {
  const blocks = JSON.parse(prompt.split("\\n")[0]).message.content;
  const img = blocks.find((b) => b.type === "image");
  image = img ? { mediaType: img.source.media_type, bytes: img.source.data.length } : null;
  prompt = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\\n");
}
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
// The app's check round (lint + design findings sent back to the session): logged apart, answered at once.
if (prompt.startsWith("The mydraw app checked the drawing")) {
  fs.appendFileSync(${JSON.stringify(fakeClaudeLog + ".check")}, JSON.stringify({ resume: opt("--resume"), prompt }) + "\\n");
  out({ type: "result", subtype: "success", is_error: false, session_id: opt("--resume"), result: "Fixed what the check found.", duration_ms: 100, total_cost_usd: 0.001 });
  process.exit(0);
}
fs.writeFileSync(${JSON.stringify(fakeClaudeLog)}, JSON.stringify({ args, prompt, image }));
const server = JSON.parse(opt("--mcp-config")).mcpServers.mydraw;
const mcp = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ["pipe", "pipe", "inherit"] });
let buf = "";
const waiting = new Map();
mcp.stdout.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    waiting.get(m.id)?.(m);
  }
});
let n = 0;
const rpc = (method, params) => new Promise((r) => { const id = ++n; waiting.set(id, r); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n"); });
await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-claude", version: "1" } });
mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\\n");
const session = opt("--resume") ?? "0f8fad5b-d9cb-469f-a165-70867728950e";
out({ type: "system", subtype: "init", session_id: session, model: "claude-" + opt("--model") + "-fake", mcp_servers: [{ name: "mydraw", status: "connected" }] });
const drawing = /drawing: "([^"]+)"/.exec(opt("--append-system-prompt"))[1];
// Ask before drawing (shared/brief.ts): an outline and a questions block, no changes. NOQUESTIONS = [].
if (opt("--append-system-prompt").includes("ASK FIRST")) {
  const questions = prompt.includes("NOQUESTIONS")
    ? []
    : [
        { id: "style", header: "Style", question: "Which look?", kind: "feel", options: [{ label: "showcase" }, { label: "whiteboard" }, { label: "blueprint" }], pick: "showcase" },
        { id: "detail", header: "Detail", question: "How much detail?", options: [{ label: "Main parts", description: "about 8 nodes" }, { label: "Everything" }], pick: "Main parts" },
      ];
  const fence = String.fromCharCode(96).repeat(3);
  const text = "Architecture, left to right.\\nWeb, API, database.\\n\\n" + fence + "mydraw-questions\\n" + JSON.stringify(questions) + "\\n" + fence;
  out({ type: "result", subtype: "success", is_error: false, session_id: session, result: text, duration_ms: 300, total_cost_usd: 0.001 });
  mcp.kill();
  await new Promise((r) => process.stdout.write("", r));
  process.exit(0);
}
if (prompt.startsWith("Document the mydraw drawing")) {
  // A document run: read the scene, try (and fail) to change it, answer in Markdown sections.
  out({ type: "assistant", message: { content: [{ type: "tool_use", id: "d1", name: "mcp__mydraw__get_scene", input: {} }] } });
  const scene = await rpc("tools/call", { name: "get_scene", arguments: { drawing } });
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "d1", is_error: !!scene.result?.isError, content: scene.result?.content ?? [] }] } });
  const tried = await rpc("tools/call", { name: "add_elements", arguments: { drawing, elements: [{ type: "rectangle", x: 0, y: 0, width: 10, height: 10 }] } });
  const lint = await rpc("tools/call", { name: "lint_diagram", arguments: { drawing, fix: true } });
  fs.writeFileSync(${JSON.stringify(fakeClaudeLog)}, JSON.stringify({ args, prompt, writeRefused: tried.result?.isError ? tried.result.content[0].text : "", lintRefused: !!lint.result?.isError }));
  const answer = "## Overview\\nA three-node web shop.\\n\\n## Data flows\\n1. Edge LB to Web 1 to Orders DB.\\n\\n## Single points of failure\\n- Orders DB is the only database.\\n\\n## Open questions\\n- Is there a backup?";
  out({ type: "result", subtype: "success", is_error: false, session_id: "1f8fad5b-d9cb-469f-a165-70867728950e", result: answer, duration_ms: 900, total_cost_usd: 0.001 });
  mcp.kill();
  await new Promise((r) => process.stdout.write("", r));
  process.exit(0);
}
if (prompt.startsWith("Rebuild the picture")) {
  const at = /x (-?\\d+), y (-?\\d+)/.exec(prompt);
  out({ type: "assistant", message: { content: [{ type: "tool_use", id: "p1", name: "mcp__mydraw__build_diagram", input: {} }] } });
  const built = await rpc("tools/call", { name: "build_diagram", arguments: { drawing, nodes: [{ id: "picnode", label: "From picture" }], ...(at ? { x: +at[1], y: +at[2] } : {}) } });
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "p1", is_error: !!built.result?.isError, content: built.result?.content ?? [] }] } });
  out({ type: "result", subtype: "success", is_error: false, session_id: session, result: "Rebuilt the picture: 1 node.", duration_ms: 700, total_cost_usd: 0.001 });
  mcp.kill();
  await new Promise((r) => process.stdout.write("", r));
  process.exit(0);
}
out({ type: "assistant", message: { content: [{ type: "text", text: "Adding a box." }, { type: "tool_use", id: "t1", name: "mcp__mydraw__add_elements", input: {} }] } });
const boxId = prompt.includes("DRAFTBOX") ? "askdraftbox" : opt("--resume") ? "askbox2" : "askbox";
const res = await rpc("tools/call", { name: "add_elements", arguments: { drawing, elements: [{ type: "rectangle", id: boxId, x: opt("--resume") ? 200 : 0, y: 400, width: 120, height: 60, label: "from Claude" }] } });
out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", is_error: !!res.result?.isError, content: res.result?.content ?? [] }] } });
if (prompt.includes("SLOW")) await new Promise((r) => setTimeout(r, 60000));
out({ type: "assistant", message: { content: [{ type: "tool_use", id: "t2", name: "mcp__mydraw__zoom_to_fit", input: {} }] } });
out({ type: "result", subtype: "success", is_error: false, session_id: session, result: "Added a box labelled from Claude.", duration_ms: 1200, total_cost_usd: 0.001 });
mcp.kill();
`,
  { mode: 0o755 },
);
// Windows can't run a script by its #! line: an npm-style .cmd shim stands in for claude.cmd (the
// app resolves it to `node fake-claude.mjs`, as it does for an npm-installed Claude Code).
const fakeClaudeCmd = process.platform === "win32" ? path.join(work, "fake-claude.cmd") : fakeClaude;
if (process.platform === "win32") fs.writeFileSync(fakeClaudeCmd, '@ECHO off\r\n"%_prog%" "%dp0%\\fake-claude.mjs" %*\r\n');

// Test copies of the app never outlive the test. A watchdog shell per launch kills the app as soon as
// this process is gone, even when it was killed outright (SIGKILL skips every exit handler), and a run
// first kills copies an earlier run left behind (pid file, checked against the command line first).
const appLog = [];
const PID_FILE = path.join(os.tmpdir(), "mydraw-smoke.pids");
const isTestApp = (pid) => {
  try {
    const cmdline =
      process.platform === "win32"
        ? execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`], { encoding: "utf8", windowsHide: true })
        : execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
    return cmdline.toLowerCase().includes(electronBinary().toLowerCase());
  } catch {
    return false;
  }
};
for (const pid of fs.existsSync(PID_FILE) ? fs.readFileSync(PID_FILE, "utf8").split(/\s+/).filter(Boolean).map(Number) : []) {
  if (!isTestApp(pid)) continue;
  console.log(`(killing test app ${pid} left by an earlier run)`);
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // already gone
  }
}
fs.writeFileSync(PID_FILE, "");
const launched = new Set();
process.on("exit", () => {
  for (const pid of launched) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));
// The watchdog (a plain Node process, so it works on Windows too): kills the app once this test is gone.
const WATCHDOG = `const [test, app] = process.argv.slice(1).map(Number);
const alive = (p) => { try { process.kill(p, 0); return true; } catch (e) { return e.code === "EPERM"; } };
setInterval(() => {
  if (!alive(app)) process.exit(0);
  if (!alive(test)) { try { process.kill(app, "SIGKILL"); } catch {} process.exit(0); }
}, 1000);`;

async function launch() {
  const app = await electron.launch({
    executablePath: electronBinary(),
    // Windows CI: Chromium stops painting windows it thinks are covered (native occlusion), and
    // screenshots then never get a frame.
    args: process.platform === "win32" ? ["--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows", root] : [root],
    env: { ...process.env, MYDRAW_TEST: "1", MYDRAW_USER_DATA: userData, MYDRAW_LIBRARY: libraryDir, MYDRAW_FONT_API: fontOrigin, MYDRAW_FONT_CDN: fontOrigin, MYDRAW_UPDATE_API: fontOrigin, MYDRAW_DRAWIO_ORIGIN: fontOrigin, MYDRAW_CLAUDE: fakeClaudeCmd },
  });
  const pid = app.process().pid;
  launched.add(pid);
  // The app's own output and the renderer's errors, shown when the run fails.
  for (const stream of [app.process().stdout, app.process().stderr]) stream?.on("data", (d) => appLog.push(...String(d).split(/\r?\n/).filter(Boolean)));
  fs.appendFileSync(PID_FILE, `${pid}\n`);
  spawn(process.execPath, ["-e", WATCHDOG, String(process.pid), String(pid)], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  const page = await app.firstWindow();
  lastPage = page;
  // The test window stays hidden (MYDRAW_TEST); Windows paints no frames for a hidden window, so
  // screenshots would wait forever: show it there (focused, as text editing ends on blur).
  if (process.platform === "win32") await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => (w.show(), w.focus())));
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && appLog.push(`[renderer ${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => appLog.push(`[renderer exception] ${e.message}`));
  await page.setViewportSize({ width: 1400, height: 860 });
  await page.waitForSelector(".excalidraw .excalidraw__canvas", { timeout: 20000 });
  await page.waitForFunction(() => !!window.__mydrawTest);
  const t = (fn, ...args) => page.evaluate(([src, a]) => new Function("t", "a", `return (${src})(t, ...a)`)(window.__mydrawTest, a), [fn.toString(), args]);
  return { app, page, t };
}

// Each step's time; the slowest are listed at the end (and the step that was running when it failed).
const timings = [];
let current = null;
const endStep = () => {
  if (current) timings.push({ name: current.name, ms: performance.now() - current.at });
  current = null;
};
const step = (name) => {
  endStep();
  current = { name, at: performance.now() };
  console.log(`• ${name}`);
};
const runStart = performance.now();
process.on("exit", (code) => {
  if (code && appLog.length) console.log(`\nLast app output:\n${appLog.filter((l) => !/font-src/.test(l)).slice(-60).map((l) => `  | ${l.slice(0, 300)}`).join("\n")}`);
  if (code && current) console.log(`\nFailed during "${current.name}" after ${((performance.now() - current.at) / 1000).toFixed(1)} s`);
  endStep();
  const slow = [...timings].sort((a, b) => b.ms - a.ms).slice(0, 12);
  console.log(`\nSmoke took ${((performance.now() - runStart) / 1000).toFixed(0)} s over ${timings.length} steps. Slowest:`);
  for (const t of slow) console.log(`  ${(t.ms / 1000).toFixed(1).padStart(6)} s  ${t.name.slice(0, 110)}`);
});
const errors = [];

let { app, page, t } = await launch();
page.on("pageerror", (e) => errors.push(e.message));

step("starts with one clean Untitled tab in Clean style");
let state = await t((x) => x.state());
assert.equal(state.tabs.length, 1);
assert.equal(state.tabs[0].title, "Untitled");
assert.equal(state.tabs[0].dirty, false);
assert.equal(await t((x) => x.currentItemRoughness()), 0);

step("editing marks the tab dirty");
await t((x) => x.addSample("Core switch"));
await waitFor(async () => (await t((x) => x.state())).tabs[0].dirty, "dirty flag");

step("save writes a valid .excalidraw file and clears dirty");
const file = path.join(work, "network.excalidraw");
assert.equal(await t((x, p) => x.saveAs(p), file), true);
state = await t((x) => x.state());
assert.equal(state.tabs[0].dirty, false);
assert.equal(state.tabs[0].title, "network");
let saved = JSON.parse(fs.readFileSync(file, "utf8"));
assert.equal(saved.type, "excalidraw");
assert.equal(saved.elements.filter((e) => e.type === "rectangle").length, 1);

step("autosave writes edits to disk");
await t((x) => x.addSample("Firewall"));
await waitFor(
  () => JSON.parse(fs.readFileSync(file, "utf8")).elements.filter((e) => e.type === "rectangle").length === 2,
  "autosave",
);
await waitFor(async () => !(await t((x) => x.state())).tabs[0].dirty, "clean after autosave");

step("auto-export on save writes a PNG, then an SVG, next to the file");
await page.evaluate((f) => window.mydraw.updateSettings({ autoExport: { [f]: "png" } }), file);
await t((x) => x.addSample("Switch"));
const autoPng = path.join(work, "network.png");
// An autosave only marks the image stale; leaving the window writes it.
await waitFor(async () => !(await t((x) => x.state())).tabs[0].dirty, "autosaved before the image");
const blur = () => page.evaluate(() => window.dispatchEvent(new Event("blur")));
await blur();
await waitFor(() => fs.existsSync(autoPng), "auto-exported PNG");
assert.deepEqual([...fs.readFileSync(autoPng).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], "auto-export PNG magic");
await page.evaluate((f) => window.mydraw.updateSettings({ autoExport: { [f]: "svg" } }), file);
await t((x) => x.addSample("Switch 2"));
const autoSvg = path.join(work, "network.svg");
await waitFor(async () => !(await t((x) => x.state())).tabs[0].dirty, "autosaved before the SVG");
await blur();
await waitFor(() => fs.existsSync(autoSvg), "auto-exported SVG");
assert.ok(fs.readFileSync(autoSvg, "utf8").includes("<svg"), "auto-export SVG");
await page.evaluate((f) => window.mydraw.updateSettings({ autoExport: {} }), file);
await waitFor(async () => !(await t((x) => x.state())).tabs[0].dirty, "clean after auto-export");

step("exports PNG, JPG and SVG");
const png = path.join(work, "out.png");
const jpg = path.join(work, "out.jpg");
const svg = path.join(work, "out.svg");
await t((x, p) => x.exportTo(p, { format: "png", scale: 2 }), png);
await t((x, p) => x.exportTo(p, { format: "jpg", scale: 1, quality: 0.8 }), jpg);
await t((x, p) => x.exportTo(p, { format: "svg", embedScene: true }), svg);
assert.deepEqual([...fs.readFileSync(png).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], "PNG magic");
assert.deepEqual([...fs.readFileSync(jpg).subarray(0, 3)], [0xff, 0xd8, 0xff], "JPEG magic");
const svgText = fs.readFileSync(svg, "utf8");
assert.ok(svgText.includes("<svg") && svgText.includes("payload-type:application/vnd.excalidraw+json"), "SVG with embedded scene");
const pngW = fs.readFileSync(png).readUInt32BE(16);
assert.ok(pngW > 400, `PNG at 2x should be wide, got ${pngW}`);

step("external change on disk reloads a clean tab");
saved = JSON.parse(fs.readFileSync(file, "utf8"));
saved.elements = saved.elements.filter((e) => e.type === "rectangle").slice(0, 1);
fs.writeFileSync(file, JSON.stringify(saved));
await waitFor(async () => (await t((x) => x.elementCount())) === 1, "reload from disk", 8000);
assert.equal((await t((x) => x.state())).tabs[0].dirty, false);

step("export dialog opens; WebP, Mermaid and CSV previews");
await t((x) => x.addSample("Router"));
await t((x) => x.openExportDialog());
await page.waitForSelector(".md-export-preview img", { timeout: 10000 });
await page.screenshot({ path: path.join(shots, "export-dialog.png") });
await page.click('.md-export-options .md-seg button:text-is("WebP")');
await page.waitForSelector(".md-export-preview img", { timeout: 10000 });
await page.click('.md-export-options .md-seg button:text-is("Mermaid")');
await page.waitForSelector(".md-export-preview .md-export-text", { timeout: 10000 });
assert.ok((await page.textContent(".md-export-text")).startsWith("flowchart"), "Mermaid preview");
await page.click('.md-export-options .md-seg button:text-is("CSV")');
await waitFor(async () => (await page.textContent(".md-export-text").catch(() => ""))?.startsWith("name,kind,type"), "CSV preview");
// Document (item 16): the Markdown is previewed; one picture only (no "Every frame").
await page.click('.md-export-options .md-seg button:text-is("Document")');
await waitFor(async () => /^# .*\n[\s\S]*## Nodes/.test((await page.textContent(".md-export-text").catch(() => "")) ?? ""), "Document preview");
await page.waitForSelector(".md-export-doc-note");
assert.equal(await page.$('.md-export-options label:text-is("Padding (px)")'), null, "a document has no picture options");
// Paged formats: option rows and a PNG preview.
await page.click('.md-export-options .md-seg button:text-is("PDF")');
await page.waitForSelector('.md-export-options button:text-is("Fit to content")');
await page.click('.md-export-options button:text-is("A4")');
assert.equal(await page.isEnabled('.md-export-options label.md-check:has-text("Actual size") input'), true, "actual size is available for A4");
await page.waitForSelector(".md-export-preview img", { timeout: 10000 });
await page.click('.md-export-options .md-seg button:text-is("PowerPoint")');
await page.waitForSelector('.md-export-options button:text-is("4:3")');
await page.click('.md-export-options .md-seg button:text-is("draw.io")');
await page.waitForSelector('.md-export-options small:has-text("draw.io cells")');
assert.equal(await page.$('.md-export-options label:text-is("Padding (px)")'), null, "draw.io has no picture options");
await page.click('.md-export-options .md-seg button:text-is("PNG")');
await page.keyboard.press("Escape");

step("in-app menu: recent files, theme, drawing style, autosave");
const MENU = ".App-menu_top__left .dropdown-menu";
const openMenu = async () => {
  if (!(await page.$(MENU))) await page.click('[data-testid="main-menu-trigger"]');
  await page.waitForSelector(MENU);
};
const getSettings = () => page.evaluate(() => window.mydraw.getSettings());
const section = (id) => `${MENU} .md-menu-section[data-section="${id}"]`;
const openSection = async (id) => {
  await openMenu();
  if (!(await page.$(`${section(id)}.open`))) await page.click(section(id));
  await page.waitForSelector(`${MENU} [data-section-body="${id}"]`);
};
await openMenu();
// Top level: sections collapsed, in order, the destructive Reset canvas last.
const menuShape = await page.evaluate((sel) => {
  const m = document.querySelector(sel);
  const sections = [...m.querySelectorAll(".md-menu-section")].map((e) => e.dataset.section);
  const items = [...m.querySelectorAll(".dropdown-menu-item")];
  return { sections, bodies: m.querySelectorAll(".md-menu-section-body").length, last: items[items.length - 1]?.textContent.trim() };
}, MENU);
assert.deepEqual(menuShape.sections, ["recent", "edit", "insert", "format", "arrange", "diagram", "view", "claude", "preferences"], `menu sections: ${menuShape.sections}`);
assert.equal(menuShape.bodies, 0, "sections collapsed by default");
assert.match(menuShape.last, /reset the canvas/i, `last item: ${menuShape.last}`);
assert.ok(await page.isVisible(`${MENU} .md-menu-row-inline [aria-label="Copy as"] >> text=Mermaid`), "copy as chip row");
await openSection("recent");
assert.ok(await page.isVisible(`${MENU} [data-section-body="recent"] >> text=network`), "recent file listed when expanded");
assert.ok(await page.$(MENU), "menu stays open after expanding a section");
// One section open at a time; View check marks follow the panels and keep the menu open.
await openSection("view");
assert.ok(!(await page.$(`${MENU} [data-section-body="recent"]`)), "opening View closes Open recent");
assert.ok(await page.isVisible(`${MENU} [data-section-body="view"] .md-menu-group-label >> text=Panels`), "View groups its rows under titles");
const pagesItem = `${MENU} [role=menuitemcheckbox]:has-text("Pages")`;
assert.equal(await page.getAttribute(pagesItem, "aria-checked"), "false", "pages unchecked");
await page.click(pagesItem);
await page.waitForSelector(".md-pages");
await waitFor(async () => (await page.getAttribute(pagesItem, "aria-checked")) === "true", "pages checked");
await page.click(pagesItem);
await waitFor(async () => !(await page.$(".md-pages")), "pages closed from menu");
await page.screenshot({ path: path.join(shots, "app-menu-light.png") });

await openSection("preferences");
await page.click(`${MENU} [role=radiogroup][aria-label="Theme"] >> text=Dark`);
await waitFor(async () => (await getSettings()).theme === "dark", "theme setting dark");
await page.waitForSelector(".excalidraw.theme--dark");

await openMenu();
await page.click(`${MENU} [role=radiogroup][aria-label="Drawing style"] >> text=Sketch`);
await waitFor(async () => (await t((x) => x.currentItemRoughness())) === 1, "sketch style applied");
// The tab bar shows the drawing style and switches it.
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-style-switch [data-drawing-style='sketch']").getAttribute("aria-checked")) === "true", "tab bar shows Sketch");
await page.click(".md-style-switch [data-drawing-style='clean']");
await waitFor(async () => (await t((x) => x.currentItemRoughness())) === 0, "tab bar switch applies Clean");
await page.screenshot({ path: path.join(shots, "tabbar-style-switch.png") });
await page.click(".md-style-switch [data-drawing-style='sketch']");
await waitFor(async () => (await t((x) => x.currentItemRoughness())) === 1, "tab bar switch applies Sketch");

await openMenu();
await page.click(`${MENU} [role=menuitemcheckbox]:has-text("Autosave")`);
await waitFor(async () => (await getSettings()).autosave === false, "autosave off");
assert.ok(await page.$(MENU), "menu stays open after toggling autosave");
await page.screenshot({ path: path.join(shots, "app-menu-dark.png") });

// restore defaults for the remaining steps
await page.evaluate(() => window.mydraw.updateSettings({ theme: "light", drawingStyle: "clean", autosave: true, askClaude: { highlight: "short" } })); // short Claude highlights keep the test quick
await waitFor(async () => (await t((x) => x.currentItemRoughness())) === 0, "clean style restored");
await page.keyboard.press("Escape");

step("stencil library: import SVG + .excalidrawlib, panel lists them");
const svgFile = path.join(work, "TestRouter.svg");
fs.writeFileSync(
  svgFile,
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="64" height="64"><rect x="2" y="8" width="28" height="16" rx="3" fill="#2f6fde"/><circle cx="8" cy="16" r="2" fill="#fff"/></svg>',
);
const xlibFile = path.join(work, "team-shapes.excalidrawlib");
fs.writeFileSync(
  xlibFile,
  JSON.stringify({
    type: "excalidrawlib",
    version: 2,
    libraryItems: [
      { id: "li1", status: "unpublished", created: 1, name: "Team box", elements: [{ type: "rectangle", id: "r1", x: 0, y: 0, width: 120, height: 60 }] },
    ],
  }),
);
assert.ok(fs.existsSync(path.join(libraryDir, "My Stencils")), "library folder created");
assert.equal(await page.evaluate((p) => window.mydraw.libraryImport(p), [svgFile, xlibFile]), 2);
const lib = await waitFor(async () => {
  const idx = await t((x) => x.library());
  return idx && idx.items.some((i) => i.name === "TestRouter") && idx.items.some((i) => i.name === "Team box") ? idx : null;
}, "imported stencils in index");
const routerId = lib.items.find((i) => i.name === "TestRouter").id;
const teamId = lib.items.find((i) => i.name === "Team box").id;
await page.waitForSelector(".md-panel .md-section-head >> text=My Stencils");
await page.fill(".md-panel-search input", "testrouter");
await page.waitForSelector(".md-panel .md-tile >> text=TestRouter");
await page.screenshot({ path: path.join(shots, "stencil-panel-search.png") });

step("insert stencils by click and by drag-and-drop; images persist in the saved file");
const before = await t((x) => x.elementCount());
await t((x, id) => x.insertStencil(id), routerId);
await waitFor(async () => (await t((x) => x.elementCount())) === before + 2, "icon + label inserted");
assert.ok((await t((x) => x.imageFileCount())) >= 1, "image file registered");
await page.dragAndDrop(".md-panel .md-tile", ".md-drawing:not([style*='none']) canvas.interactive", {
  targetPosition: { x: 500, y: 400 },
});
await waitFor(async () => (await t((x) => x.elementCount())) === before + 4, "drag-and-drop insert");
await t((x, id) => x.insertStencil(id), teamId);
await waitFor(async () => (await t((x) => x.elementCount())) === before + 5, "excalidrawlib item inserted");
await waitFor(() => {
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  return d.elements.some((e) => e.type === "image") && Object.keys(d.files ?? {}).length >= 1;
}, "autosaved file contains image + embedded file");
// A tile's menu works from the keyboard: first item focused, ↓ moves, Esc closes and gives the tile focus back.
{
  const tile = page.locator(".md-panel .md-tile", { hasText: "TestRouter" }).first();
  await tile.focus();
  await page.keyboard.press("Shift+F10");
  await page.waitForSelector('.md-panel .md-context[role="menu"]');
  const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim());
  await waitFor(async () => (await focused()) === "Insert", "tile menu focuses its first item");
  await page.keyboard.press("ArrowDown");
  await waitFor(async () => /favorites/.test((await focused()) ?? ""), "↓ moves to the next item");
  await page.keyboard.press("Escape");
  await waitFor(async () => (await page.locator(".md-panel .md-context").count()) === 0, "Esc closes the tile menu");
  await waitFor(() => page.evaluate(() => !!document.activeElement?.closest(".md-tile")), "focus goes back to the tile");
}
await page.fill(".md-panel-search input", "");

step("recolor icons from the Colors tab (Icon target): swatch, any-color picker (live), Original, undo");
await t((x) => x.selectImages());
const SECTION = ".md-drawing:not([style*='none']) .App-menu__left .md-style";
await page.waitForSelector(`${SECTION} .md-target[data-target='icon']`);
assert.match(await t((x) => x.iconSelection()), /^2:0:original$/, "two SVG icons selected, original colors");
assert.equal(await page.locator(`${SECTION} .md-target[data-target='icon']`).getAttribute("class").then((c) => c.includes("on")), true, "Icon target is active when only icons are selected");
assert.equal(await page.locator(`${SECTION} .md-target[data-target='fill']`).isDisabled(), true, "Fill is disabled when only icons are selected (it would do nothing)");
assert.equal(await page.locator(".md-drawing:not([style*='none']) .App-menu__left .md-iconcolor").count(), 0, "no separate icon color section any more");
await page.click(`${SECTION} .md-iconcolor-grid [aria-label="blue"]`);
await waitFor(async () => (await t((x) => x.imageColors())).every((c) => c === "#1971c2"), "icons recolored blue");
await waitFor(() => {
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const imgs = d.elements.filter((e) => e.type === "image");
  return imgs.length && imgs.every((e) => e.customData?.mydrawIconColor === "#1971c2" && d.files[e.fileId]);
}, "recolor autosaved with its file");

// Custom picker: drag across the color square; icons follow live, then the color is committed.
await page.click(`${SECTION} >> text=Any color`);
const sv = await page.waitForSelector(`${SECTION} .md-picker-sv`);
const box = await sv.boundingBox();
await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4, { steps: 4 });
await waitFor(async () => (await t((x) => x.imageColors())).every((c) => c !== "#1971c2" && c !== "original"), "live preview while dragging");
await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.3, { steps: 4 });
await page.mouse.up();
const custom = await page.$eval(`${SECTION} .md-picker-hex`, (el) => el.value);
await waitFor(async () => (await t((x) => x.imageColors())).every((c) => c === custom), "custom color committed");
const slotBg = await page.$eval(`${SECTION} .md-swatch-slot`, (el) => getComputedStyle(el).backgroundColor);
assert.notEqual(slotBg, "rgba(0, 0, 0, 0)", "custom color shown as the 12th swatch");
await page.screenshot({ path: path.join(shots, "icons-recolored.png") });

// The whole drag is one undo step: undo goes straight back to blue.
await page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
await page.keyboard.press("ControlOrMeta+Z");
await waitFor(async () => (await t((x) => x.imageColors())).every((c) => c === "#1971c2"), "one undo step for the whole drag");

await page.click(`${SECTION} >> text=Original`);
await waitFor(async () => (await t((x) => x.imageColors())).every((c) => c === "original"), "original colors restored");

// Eyedropper: copy an icon's color into the custom swatch without changing the selection, then apply it.
await page.click(`${SECTION} .md-chip-pick`);
let at = await t((x) => x.screenCenter("image", 0));
await page.mouse.click(at.x, at.y);
await waitFor(async () => (await page.$eval(`${SECTION} .md-swatch-slot`, (el) => el.title)).includes("#2f6fde"), "icon color picked");
assert.match(await t((x) => x.iconSelection()), /^2:0:original$/, "picking did not change the selection");
await page.click(`${SECTION} .md-swatch-slot`);
await waitFor(async () => (await t((x) => x.imageColors())).every((c) => c === "#2f6fde"), "picked color applied");
// ...and from a shape (rectangle outline, no fill).
await page.click(`${SECTION} .md-chip-pick`);
at = await t((x) => x.screenCenter("rectangle", -1, true)); // on its outline: hollow shapes are picked by their edge
await page.mouse.click(at.x, at.y);
await waitFor(async () => (await page.$eval(`${SECTION} .md-swatch-slot`, (el) => el.title)).includes("#1e1e1e"), "shape color picked");
await page.screenshot({ path: path.join(shots, "eyedropper.png") });
await page.click(`${SECTION} >> text=Original`);
await waitFor(async () => (await t((x) => x.imageColors())).every((c) => c === "original"), "back to original colors");

step("icon style: hand-drawn / original per icon (style panel), recolor keeps the sketch, redraw is one undo step, panel switch sets inserts");
{
  const ICONSTYLE = ".md-drawing:not([style*='none']) .App-menu__left .md-iconstyle";
  await page.waitForSelector(`${ICONSTYLE}[data-mode='selection']`);
  const origFiles = (await t((x) => x.imageSketches())).map((v) => v.split("|")[1]);
  await page.click(`${ICONSTYLE} [data-icon-style='pen']`);
  await waitFor(async () => (await t((x) => x.imageSketches())).every((v, i) => v.startsWith("rough/solid/1|") && v.split("|")[1] !== origFiles[i]), "icons hand-drawn (new files)");
  await waitFor(async () => (await page.locator(`${ICONSTYLE} .md-iconstyle-pick img`).count()) === 3, "row buttons show the icon in each look");
  // Names follow the icon ("Match", the default): handwritten under hand-drawn icons, in the same undo step.
  await waitFor(async () => (await t((x) => x.captionFonts())).every((f) => f === "Excalifont"), "captions handwritten with the icons");
  const sketchFiles = (await t((x) => x.imageSketches())).map((v) => v.split("|")[1]);
  await page.screenshot({ path: path.join(shots, "icons-hand-drawn.png") });
  // Recolor a hand-drawn icon: still hand-drawn, same strokes, new colour.
  await page.click(`${SECTION} .md-iconcolor-grid [aria-label="blue"]`);
  await waitFor(async () => (await t((x) => x.imageColors())).every((c) => c === "#1971c2"), "sketched icons recolored");
  assert.ok((await t((x) => x.imageSketches())).every((v) => v.startsWith("rough/solid/1|")), "recolor keeps the hand-drawn style");
  await page.click(`${SECTION} >> text=Original colors`);
  await waitFor(async () => (await t((x) => x.imageColors())).every((c) => c === "original"), "colors back, still sketched");
  await waitFor(async () => (await t((x) => x.imageSketches())).every((v, i) => v === `rough/solid/1|${sketchFiles[i]}`), "same sketch file as before the recolor");
  // Redraw (new seed per icon) from the popover; undo is one step.
  await page.click(`${ICONSTYLE} .md-iconstyle-open`);
  await page.click(".md-iconstyle-redraw");
  await waitFor(async () => (await t((x) => x.imageSketches())).every((v) => v.startsWith("rough/solid/") && !v.startsWith("rough/solid/1|")), "redrawn with new seeds");
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
  await page.keyboard.press("ControlOrMeta+Z");
  await waitFor(async () => (await t((x) => x.imageSketches())).every((v) => v.startsWith("rough/solid/1|")), "redraw undone in one step");
  // The window: every look as a tile (previews of the selected icon), adjustments, one undo step per slider drag.
  await page.click(`${ICONSTYLE} .md-iconstyle-open`);
  const POP = ".md-more-pop[data-more-pop='iconStyle']";
  await waitFor(async () => (await page.locator(`${POP} .md-is-tile img`).count()) === 9, "9 look tiles with previews");
  await page.click(`${POP} [data-style-tile='marker']`);
  await waitFor(async () => (await t((x) => x.imagePresets())).every((p) => p === "marker"), "marker look applied");
  await waitFor(async () => (await page.locator(`${POP} [data-outline='ink']`).getAttribute("class"))?.includes("on"), "outline shows ink");
  await page.click(`${POP} [data-outline='shade']`);
  await waitFor(async () => (await t((x) => x.imagePresets())).every((p) => p === "custom"), "tweaked look is custom");
  const range = await page.waitForSelector(`${POP} .md-is-range[data-field='weight']`);
  const rb = await range.boundingBox();
  await page.mouse.move(rb.x + 4, rb.y + rb.height / 2);
  await page.mouse.down();
  await page.mouse.move(rb.x + rb.width * 0.6, rb.y + rb.height / 2, { steps: 4 });
  await page.mouse.move(rb.x + rb.width * 0.9, rb.y + rb.height / 2, { steps: 4 });
  await page.mouse.up();
  await waitFor(async () => (await t((x) => x.imageWeights())).every((w) => w > 2), "pen weight dragged up");
  await page.screenshot({ path: path.join(shots, "icon-style-window.png") });
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
  await page.keyboard.press("ControlOrMeta+Z");
  await waitFor(async () => (await t((x) => x.imageWeights())).every((w) => w === 1.7), "the whole drag is one undo step");
  // Names row: plain names under hand-drawn icons, then back to matching.
  await page.click(`${ICONSTYLE} .md-iconstyle-open`);
  await page.click(`${POP} [data-caption='drawing']`);
  await waitFor(async () => (await t((x) => x.captionFonts())).every((f) => f !== "Excalifont"), "captions in the drawing font");
  await waitFor(async () => (await page.locator(`${POP} .md-is-names`).getAttribute("data-caption-state")) === "plain", "names row shows plain");
  await page.click(`${POP} [data-caption='match']`);
  await waitFor(async () => (await t((x) => x.captionFonts())).every((f) => f === "Excalifont"), "captions match again");
  await page.keyboard.press("Escape");
  await page.click(`${ICONSTYLE} [data-icon-style='original']`);
  await waitFor(async () => (await t((x) => x.imageSketches())).every((v, i) => v === `original|${origFiles[i]}`), "original files restored exactly");
  await waitFor(async () => (await t((x) => x.captionFonts())).every((f) => f !== "Excalifont"), "captions back in the drawing font");
  // Stencils panel: one button beside the search box; its popover sets how inserts look (then undo the insert and go back to Auto).
  const INS = ".md-ins-pop";
  await page.click(".md-ins-btn");
  await page.click(`${INS} [data-look='pen']`);
  await page.click(`${INS} input[data-icon-style='auto']`); // stop following the drawing style: always hand-drawn
  await waitFor(async () => !(await page.locator(`${INS} input[data-icon-style='auto']`).isChecked()), "follow drawing style off");
  await page.keyboard.press("Escape");
  await waitFor(async () => (await page.locator(INS).count()) === 0, "popover closes on Escape");
  const n0 = (await t((x) => x.imageSketches())).length;
  await t((x, id) => x.insertStencil(id), routerId);
  await waitFor(async () => (await t((x) => x.imageSketches())).length === n0 + 1, "stencil inserted");
  assert.ok((await t((x) => x.imageSketches())).at(-1).startsWith("rough/solid/1|"), "inserted icon is hand-drawn");
  assert.equal((await t((x) => x.captionFonts())).at(-1), "Excalifont", "its name is handwritten");
  await page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
  await page.keyboard.press("ControlOrMeta+Z");
  await waitFor(async () => (await t((x) => x.imageSketches())).length === n0, "insert undone");
  // Looks with previews, the preview note follows the pick.
  await page.click(".md-ins-btn");
  await waitFor(async () => (await page.locator(`${INS} .md-is-tile img`).count()) === 9, "9 look tiles with previews");
  await page.screenshot({ path: path.join(shots, "stencil-insert-style.png") });
  await page.click(`${INS} [data-look='pencil']`);
  await waitFor(async () => (await page.locator(`${INS} .md-ins-preview-note`).innerText()).includes("Pencil"), "preview shows the chosen look");
  await page.click(`${INS} [data-look='pen']`);
  // Names: handwriting font list, Off, back to Match + Excalifont + Auto.
  await page.click(`${INS} .md-ins-fontbtn`);
  await page.waitForSelector(`${INS} .md-font-menu [data-hand-font='Caveat']`);
  await page.screenshot({ path: path.join(shots, "stencil-font-menu.png") });
  await page.click(`${INS} .md-font-menu [data-hand-font='Caveat']`);
  await waitFor(async () => (await page.locator(`${INS} .md-ins-fontbtn`).innerText()).includes("Caveat"), "hand font chosen");
  await page.click(`${INS} [data-names='off']`);
  await waitFor(async () => (await page.locator(`${INS} [data-names='off']`).getAttribute("class"))?.includes("on"), "names off");
  assert.equal(await page.locator(`${INS} .md-ins-preview-name`).count(), 0, "preview shows no name when names are off");
  await page.click(`${INS} [data-names='match']`);
  await page.click(`${INS} .md-ins-fontbtn`);
  await page.click(`${INS} .md-font-menu [data-hand-font='Excalifont']`);
  await page.click(`${INS} input[data-icon-style='auto']`);
  await page.keyboard.press("Escape");
  await t((x) => x.selectImages());
}

step("properties panel: palette swatch, style preset and theme act on the selection");
await t((x) => x.addSample("Styled"));
await t((x) => x.selectType("rectangle"));
const STYLE = ".md-drawing:not([style*='none']) .App-menu__left .md-style";
await page.waitForSelector(STYLE);
await page.click(`${STYLE} .md-swatch[title='orange']`);
await waitFor(async () => (await t((x) => x.elementProps("rectangle"))).every((e) => e.strokeColor === "#f08c00"), "palette swatch sets stroke");
await page.waitForSelector(`${STYLE} .md-shades .md-shade`);
assert.equal(await page.locator(`${STYLE} .md-shades .md-shade`).count(), 10, "ten shades ramp off the chosen basic color");
await page.screenshot({ path: path.join(shots, "style-colors.png") });
// Nothing in the panel is wider than the panel (it would scroll sideways and cut off the left edge).
const panelOverflow = await page.evaluate(() => {
  const menu = document.querySelector(".md-drawing:not([style*='none']) .App-menu__left");
  const left = menu.scrollLeft;
  menu.scrollLeft = 0;
  const box = menu.getBoundingClientRect();
  const wide = [...menu.querySelectorAll("*")]
    .filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > box.right - 1)
    .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} ${Math.round(el.getBoundingClientRect().width)}px`)
    .slice(0, 8);
  return { scroll: menu.scrollWidth - menu.clientWidth, left, wide };
});
assert.ok(panelOverflow.scroll <= 0 && panelOverflow.left === 0, `panel never scrolls sideways (${JSON.stringify(panelOverflow)})`);
await page.click(`${STYLE} .md-shade[title='orange 800']`);
await waitFor(async () => (await t((x) => x.elementProps("rectangle"))).every((e) => e.strokeColor !== "#f08c00"), "shade applied");
// Stroke/Fill choice sticks across selections (it used to snap back to Stroke).
await page.click(`${STYLE} .md-target[data-target='fill']`);
await page.click(`${STYLE} .md-swatch[title='teal']`);
await waitFor(async () => (await t((x) => x.elementProps("rectangle"))).every((e) => e.backgroundColor !== "transparent"), "Fill target sets the background");
await t((x) => x.selectType("none"));
await t((x) => x.selectType("rectangle"));
await waitFor(async () => (await page.locator(`${STYLE} .md-target.on[data-target='fill']`).count()) === 1, "Fill stays selected after a selection change");
// The choice survives a restart-like remount via localStorage, and the Fill button previews the fill.
assert.equal(await page.evaluate(() => localStorage.getItem("mydraw.colorTarget")), "fill");
{
  const well = await page.getAttribute(`${STYLE} .md-target[data-target='fill'] .md-well`, "class");
  const bgs = (await t((x) => x.elementProps("rectangle"))).map((e) => e.backgroundColor);
  assert.ok(well.includes("md-well-color"), `Fill button shows the fill color (${well}; ${bgs})`);
}
// ⌥-click a swatch: sets the stroke while staying on Fill.
const beforeAlt = await t((x) => x.elementProps("rectangle"));
await page.click(`${STYLE} .md-swatch[title='violet']`, { modifiers: ["Alt"] });
await waitFor(async () => {
  const now = await t((x) => x.elementProps("rectangle"));
  return now.every((e, i) => e.strokeColor !== beforeAlt[i].strokeColor && e.strokeColor === now[0].strokeColor && e.backgroundColor === beforeAlt[i].backgroundColor);
}, "⌥-click sets the stroke, fill untouched");
assert.equal(await page.locator(`${STYLE} .md-target.on[data-target='fill']`).count(), 1, "still on Fill after ⌥-click");
await page.click(`${STYLE} .md-target[data-target='stroke']`);
await page.click(`${STYLE} [role=tab]:text-is('Presets')`);
await page.click(`${STYLE} .md-group-head:has-text('Zones')`);
await page.click(`${STYLE} .md-chip:text-is('DMZ')`);
await waitFor(async () => (await t((x) => x.elementProps("rectangle"))).every((e) => e.strokeStyle === "dashed"), "DMZ preset applied");
await page.click(`${STYLE} [role=tab]:text-is('Themes')`);
await page.click(`${STYLE} .md-group-head:has-text('Technical')`);
await page.click(`${STYLE} .md-chip:text-is('Blueprint')`);
await waitFor(async () => (await t((x) => x.viewBackground())) === "#0b3a75", "theme changes the canvas");
await page.screenshot({ path: path.join(shots, "style-panel.png") });
await page.keyboard.press("Escape");
await page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
await page.keyboard.press("ControlOrMeta+Z");
await waitFor(async () => (await t((x) => x.viewBackground())) === "#ffffff", "theme is one undo step");

step("panel sections: drag one by its title, order saved; fine-tune sliders for stroke width, sloppiness, radius");
await t((x) => x.selectType("rectangle"));
const COL = ".md-drawing:not([style*='none']) .App-menu__left .panelColumn";
const sectionOrder = () =>
  page.evaluate((col) => [...document.querySelectorAll(`${col} [data-md-key]`)].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((el) => el.dataset.mdKey), COL);
await page.waitForSelector(`${COL} [data-md-key="stroke-width"] > legend`);
let order = await sectionOrder();
assert.ok(order[0] === "colors" && order.indexOf("align") === order.indexOf("edges") - 1, `native order: Colors first, Align just above Edges (${order})`);
// Drag "Stroke width" by its title to the top of the panel.
const swLegend = page.locator(`${COL} [data-md-key="stroke-width"] > legend`);
// Dragging only works in rearrange mode (button at the bottom of the panel).
const dragTo = async (src, dst) => {
  const a = await src.boundingBox();
  await page.mouse.move(a.x + 20, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 20, a.y + a.height / 2 - 10, { steps: 2 });
  await page.mouse.move(dst.x + 20, dst.y + 4, { steps: 4 });
  await page.mouse.up();
};
await swLegend.scrollIntoViewIfNeeded();
assert.equal(await swLegend.getAttribute("title"), null, "no drag tooltip outside rearrange mode");
await dragTo(swLegend, { x: (await swLegend.boundingBox()).x, y: (await swLegend.boundingBox()).y - 120 });
assert.deepEqual(await sectionOrder(), order, "no drag outside rearrange mode");
const toggleBtn = page.locator(`${COL} .md-panel-foot .md-arrange-toggle`);
await toggleBtn.scrollIntoViewIfNeeded();
assert.equal((await toggleBtn.textContent()).trim(), "Rearrange sections");
const footLast = await page.evaluate((col) => {
  const items = [...document.querySelector(col).querySelectorAll("[data-md-key], .md-panel-foot")].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  return items.at(-1).classList.contains("md-panel-foot");
}, COL);
assert.ok(footLast, "Rearrange button sits at the very bottom of the panel");
await toggleBtn.click();
await waitFor(async () => (await page.locator("body.md-panel-arrange").count()) === 1, "rearrange mode on");
await swLegend.scrollIntoViewIfNeeded();
await swLegend.hover();
await waitFor(async () => (await swLegend.getAttribute("title")) === "Drag to move this section", "drag tooltip in rearrange mode");
await page.screenshot({ path: path.join(shots, "panel-grip.png") });
let lb = await swLegend.boundingBox();
await page.mouse.move(lb.x + 20, lb.y + lb.height / 2);
await page.mouse.down();
await page.mouse.move(lb.x + 20, lb.y + lb.height / 2 - 10, { steps: 2 });
await page.evaluate((col) => document.querySelector(`${col} [data-md-key="colors"]`).scrollIntoView({ block: "start" }), COL);
const colorsBox = await page.locator(`${COL} [data-md-key="colors"]`).boundingBox();
await page.mouse.move(colorsBox.x + 20, colorsBox.y + 4, { steps: 4 });
assert.equal(await page.locator(".md-drop-line").count(), 1, "drop line shows while dragging");
await page.mouse.up();
await waitFor(async () => (await sectionOrder())[0] === "stroke-width", "Stroke width is now the first section");
await toggleBtn.scrollIntoViewIfNeeded();
await toggleBtn.click();
await waitFor(async () => (await page.locator("body.md-panel-arrange").count()) === 0, "Done ends rearrange mode");
await waitFor(() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(userData, "settings.json"), "utf8")).panelOrder?.[0] === "stroke-width";
  } catch {
    return false;
  }
}, "panel order saved in settings.json");
assert.equal(await page.locator(".md-drop-line").count(), 0, "drop line removed");

// Fine-tune: number box (stroke width), keyboard on the slider (sloppiness: one undo step), radius.
const ftOpen = async (kind) => {
  const btn = page.locator(`${COL} .md-ft-btn[data-ft-kind="${kind}"]`);
  if (process.env.SMOKE_DEBUG)
    console.log(
      "[ftOpen]",
      kind,
      await page.evaluate(() => ({
        textarea: !!document.querySelector("textarea.excalidraw-wysiwyg"),
        active: document.activeElement?.tagName,
        focus: document.hasFocus(),
        editing: window.__mydrawTest.api().getAppState().editingTextElement?.id ?? null,
        selected: Object.keys(window.__mydrawTest.api().getAppState().selectedElementIds),
        panel: !!document.querySelector(".App-menu__left .panelColumn"),
        ft: [...document.querySelectorAll(".md-ft-btn")].map((b) => b.getAttribute("data-ft-kind")),
      })),
    );
  await btn.scrollIntoViewIfNeeded({ timeout: process.env.SMOKE_DEBUG ? 5000 : undefined });
  await btn.click();
  await page.waitForSelector(`.md-ft-pop[data-ft-pop="${kind}"]`);
};
const rectProps = async () => (await t((x) => x.elementProps("rectangle")))[0];
await ftOpen("strokeWidth");
await page.fill(".md-ft-pop .md-ft-num", "12");
await page.press(".md-ft-pop .md-ft-num", "Enter");
await waitFor(async () => (await rectProps()).strokeWidth === 12, "stroke width 12 from the number box");
await waitFor(async () => (await page.locator(`${COL} .md-ft-btn[data-ft-kind="strokeWidth"].active`).count()) === 1, "button shows a custom value");
await page.screenshot({ path: path.join(shots, "fine-tune.png") });
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-ft-pop").count()) === 0, "Esc closes the popover");

const roughBefore = (await rectProps()).roughness;
await ftOpen("roughness");
await page.focus(".md-ft-pop .md-ft-range");
await page.keyboard.press("End");
await waitFor(async () => (await rectProps()).roughness === 10, "sloppiness 10 from the slider");
await page.keyboard.press("Escape");
await page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
await page.keyboard.press("ControlOrMeta+Z");
await waitFor(async () => (await rectProps()).roughness === roughBefore, "slider change is one undo step");

await ftOpen("radius");
assert.match(await page.textContent(".md-ft-pop .md-ft-note"), /Up to \d+ px/, "radius max shown");
await page.fill(".md-ft-pop .md-ft-num", "10");
await page.press(".md-ft-pop .md-ft-num", "Enter");
await waitFor(async () => JSON.stringify((await rectProps()).roundness) === JSON.stringify({ type: 3, value: 10 }), "custom corner radius");
await page.keyboard.press("Escape");

// More fills: roughjs fillers Excalidraw's own Fill row doesn't offer (one undo step).
const fillBefore = (await rectProps()).fillStyle;
const moreFill = page.locator(`${COL} .md-more-btn[data-more-kind="fill"]`);
await moreFill.scrollIntoViewIfNeeded();
await moreFill.click();
await page.waitForSelector('.md-more-pop[data-more-pop="fill"]');
// The fine-tune stroke width change above (to 12) pinned the hatch pattern of the old width.
const pinned = (await rectProps()).customData?.mydrawFillPattern;
assert.ok(pinned && pinned.weight * 8 === pinned.gap && pinned.weight < 6, `stroke width left the hatch pattern alone (${JSON.stringify(pinned)})`);
assert.equal(await page.getAttribute(".md-more-pop .md-pattern", "data-pattern"), "own", "pattern editor shows the stored pattern");
await page.fill('.md-more-pop .md-pattern-num[data-field="gap"]', "20");
await page.press('.md-more-pop .md-pattern-num[data-field="gap"]', "Enter");
await waitFor(async () => (await rectProps()).customData?.mydrawFillPattern?.gap === 20, "pattern spacing from the number box");
await page.click(".md-more-pop .md-pattern-reset");
await waitFor(async () => !(await rectProps()).customData?.mydrawFillPattern, "Match stroke drops the stored pattern");
assert.equal(await page.locator(".md-more-pop .md-more-tile[data-fill]").count(), 4, "four extra fills");
await page.click('.md-more-pop .md-more-tile[data-fill="dots"]');
await waitFor(async () => (await rectProps()).fillStyle === "dots", "dots fill applied");
await waitFor(async () => (await page.locator(`${COL} .md-more-btn[data-more-kind="fill"].active`).count()) === 1, "More fills button shows the extra fill");
await page.screenshot({ path: path.join(shots, "more-fills.png") });
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-more-pop").count()) === 0, "Esc closes the fills popover");
await page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
await page.keyboard.press("ControlOrMeta+Z");
await waitFor(async () => (await rectProps()).fillStyle === fillBefore, "fill pick is one undo step");

// Sub-windows float: drag the title bar, it stays open on canvas clicks, reopens where it was put, docks back.
await moreFill.click();
await page.waitForSelector('.md-more-pop[data-more-pop="fill"]');
const popBox = async () => page.locator('.md-more-pop[data-more-pop="fill"]').boundingBox();
const docked = await popBox();
const head = page.locator('.md-more-pop[data-more-pop="fill"] .md-float-head');
const hb = await head.boundingBox();
await page.mouse.move(hb.x + 40, hb.y + hb.height / 2);
await page.mouse.down();
await page.mouse.move(hb.x + 200, hb.y + hb.height / 2 + 80, { steps: 5 });
await page.mouse.move(hb.x + 340, hb.y + hb.height / 2 + 120, { steps: 5 });
await page.mouse.up();
await waitFor(async () => (await page.locator(".md-more-pop.md-floating").count()) === 1, "dragged window is floating");
const floated = await popBox();
assert.ok(Math.abs(floated.x - docked.x - 300) < 4 && Math.abs(floated.y - docked.y - 120) < 4, `window moved with the drag (${JSON.stringify(docked)} -> ${JSON.stringify(floated)})`);
assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("mydraw.floatPos") ?? "{}").fill), "position saved");
await page.click(".md-drawing:not([style*='none']) canvas.interactive", { position: { x: 960, y: 260 }, modifiers: ["Shift"] });
await sleep(200);
assert.equal(await page.locator('.md-more-pop[data-more-pop="fill"]').count(), 1, "a floating window stays open on a canvas click");
await page.keyboard.press("Escape");
await sleep(100);
assert.equal(await page.locator('.md-more-pop[data-more-pop="fill"]').count(), 1, "Esc outside a floating window leaves it open");
await page.click('.md-more-pop[data-more-pop="fill"] .md-float-close');
await waitFor(async () => (await page.locator(".md-more-pop").count()) === 0, "× closes it");
await moreFill.click();
await page.waitForSelector('.md-more-pop[data-more-pop="fill"].md-floating');
const reopened = await popBox();
assert.ok(Math.abs(reopened.x - floated.x) < 2 && Math.abs(reopened.y - floated.y) < 2, "reopens where it was put");
await page.click('.md-more-pop[data-more-pop="fill"] .md-float-dock');
await waitFor(async () => {
  const b = await popBox();
  return Math.abs(b.x - docked.x) < 2 && (await page.locator(".md-more-pop.md-floating").count()) === 0;
}, "dock puts it back beside the panel");
assert.ok(!(await page.evaluate(() => JSON.parse(localStorage.getItem("mydraw.floatPos") ?? "{}").fill)), "docked: position forgotten");
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-more-pop").count()) === 0, "docked window closes on Esc");

// More stroke styles: dash patterns in customData.mydrawDash, drawn through the patched strokeLineDash.
const moreStroke = page.locator(`${COL} .md-more-btn[data-more-kind="stroke"]`);
await moreStroke.scrollIntoViewIfNeeded();
await moreStroke.click();
await page.waitForSelector('.md-more-pop[data-more-pop="stroke"]');
assert.equal(await page.locator(".md-more-pop .md-more-tile[data-dash]").count(), 6, "six extra dash styles");
await page.click('.md-more-pop .md-more-tile[data-dash="dash-dot"]');
await waitFor(async () => {
  const r = await rectProps();
  return r.strokeStyle === "dashed" && r.customData?.mydrawDash === "dash-dot";
}, "dash-dot stroke applied (fallback strokeStyle dashed)");
assert.deepEqual(
  await t((x) => {
    const el = x.api().getSceneElements().find((e) => e.type === "rectangle");
    return globalThis.__mydrawDash(el);
  }),
  [12, 5 + (await rectProps()).strokeWidth, 1.5, 5 + (await rectProps()).strokeWidth],
  "the dash hook gives the dash-dot pattern",
);
await waitFor(async () => (await page.locator(`${COL} .buttonList[data-md-custom]`).count()) === 1, "Excalidraw's Dashed highlight is muted");
await page.keyboard.press("Escape");
// Excalidraw's own Solid button drops our dash style (same undo step as Excalidraw's change).
const solidBtn = page.locator(`${COL} .buttonList:has(input[name="strokeStyle"]) > label`).first();
await solidBtn.click();
await waitFor(async () => {
  const r = await rectProps();
  return r.strokeStyle === "solid" && !r.customData?.mydrawDash;
}, "Solid clears the dash style");
await waitFor(async () => (await page.locator(`${COL} .buttonList[data-md-custom]`).count()) === 0, "highlight restored");

// Gradient fills (Fill popover): a preset, then Excalidraw's own Hatch button turns it back into a pattern.
await moreFill.scrollIntoViewIfNeeded();
await moreFill.click();
await page.waitForSelector('.md-more-pop[data-more-pop="fill"] .md-grad');
await page.click('.md-more-pop .md-grad-preset[data-gradient-preset="sunset"]');
await waitFor(async () => {
  const r = await rectProps();
  return r.fillStyle === "solid" && r.backgroundColor === "#ffe066" && r.customData?.mydrawGradient?.to === "#ff6b6b";
}, "gradient preset applied (fill = start color)");
await page.waitForSelector('.md-more-pop .md-grad[data-gradient="on"] .md-grad-color[data-gradient-color="to"]');
await page.click('.md-more-pop .md-chip[data-gradient-kind="radial"]');
await waitFor(async () => (await rectProps()).customData?.mydrawGradient?.kind === "radial", "radial gradient");
await waitFor(() => page.evaluate(() => globalThis.__mydrawShadowDraws.gradient > 0), "the canvas drew a gradient");
await page.screenshot({ path: path.join(shots, "gradient-popover.png") });
await page.keyboard.press("Escape");
await page.locator(`${COL} [data-testid="fill-hachure"]`).click();
await waitFor(async () => {
  const r = await rectProps();
  return r.fillStyle === "hachure" && !r.customData?.mydrawGradient;
}, "Excalidraw's own fill button removes the gradient");

// Opacity of a selection stays on it: the next shape is drawn at the old default (patchOpacityDefault).
const opacityDefault = await t((x) => x.api().getAppState().currentItemOpacity);
await page.locator(`${COL} [data-testid="opacity"]`).evaluate((el) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "40");
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
await waitFor(async () => (await rectProps()).opacity === 40, "selected shape at 40% opacity");
assert.equal(await t((x) => x.api().getAppState().currentItemOpacity), opacityDefault, "the default for new shapes is unchanged");

// Nothing selected, pen tool: stroke width sets the default for the next stroke.
await page.click(".md-drawing:not([style*='none']) canvas.interactive", { position: { x: 900, y: 700 } });
await waitFor(async () => (await t((x) => x.selectedCount())) === 0, "nothing selected");
await page.keyboard.press("p");
await waitFor(async () => (await t((x) => x.api().getAppState().activeTool.type)) === "freedraw", "pen tool active");
const strokeBefore = (await rectProps()).strokeWidth;
await ftOpen("strokeWidth");
await page.fill(".md-ft-pop .md-ft-num", "7");
await page.press(".md-ft-pop .md-ft-num", "Enter");
await waitFor(async () => (await t((x) => x.api().getAppState().currentItemStrokeWidth)) === 7, "pen stroke width 7 with nothing selected");
assert.equal((await rectProps()).strokeWidth, strokeBefore, "existing shapes untouched");
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(`${COL} .md-ft-btn[data-ft-kind="strokeWidth"].active`).count()) === 1, "button shows the custom default");
await t((x) => x.api().setActiveTool({ type: "selection" }));

step("save selection as stencil; it appears in the library");
// Excalidraw handles keys only when its canvas has focus: click an empty spot first.
await page.click(".md-drawing:not([style*='none']) canvas.interactive", { position: { x: 900, y: 700 } });
await page.keyboard.press("ControlOrMeta+A");
await waitFor(async () => (await t((x) => x.selectedCount())) > 1, "shapes selected");
const savedRel = await t((x) => x.saveSelectionAsStencil("Core pair", "My Stencils"));
assert.ok(fs.existsSync(path.join(libraryDir, savedRel)), "stencil file written");
assert.equal(
  JSON.parse(fs.readFileSync(path.join(libraryDir, savedRel), "utf8")).elements.length,
  await t((x) => x.elementCount()),
  "stencil holds every element, including text bound inside shapes",
);
const stencilItem = await waitFor(async () => (await t((x) => x.library())).items.find((i) => i.name === "Core pair"), "saved stencil indexed");
const beforeStencil = await t((x) => x.elementCount());
await t((x, id) => x.insertStencil(id), stencilItem.id);
await waitFor(async () => (await t((x) => x.elementCount())) === beforeStencil * 2, "saved stencil inserted (all elements)");
await page.screenshot({ path: path.join(shots, "stencils-inserted.png") });

step("quick save stencil; Excalidraw's own Library UI is hidden");
await t((x) => x.command({ type: "quickSaveStencil" }));
await waitFor(async () => (await t((x) => x.library())).items.filter((i) => i.collection === "My Stencils" && i.kind === "stencil").length >= 2, "quick-saved stencil indexed");
assert.equal(
  await page.evaluate(() => {
    const el = document.querySelector(".default-sidebar-trigger");
    return !el || getComputedStyle(el).display === "none";
  }),
  true,
  "Excalidraw Library button is hidden",
);
assert.ok(!fs.existsSync(path.join(libraryDir, "Excalidraw Library", "library.excalidrawlib")), "no Excalidraw Library file is created");
const stencilCount = async () => (await t((x) => x.library())).items.filter((i) => i.collection === "My Stencils" && i.kind === "stencil").length;
const beforeCtx = await stencilCount();
const ctxAt = await t((x) => x.screenCenter("image", 0));
await page.mouse.click(ctxAt.x, ctxAt.y, { button: "right" });
await waitFor(async () => (await page.locator(".context-menu .md-ctx-quick").count()) === 1, "context menu offers Quick save as stencil");
assert.equal(await page.locator(".context-menu .md-ctx-save").count(), 1, "...and Save as stencil…");
assert.equal(await page.locator('.context-menu li[data-testid="addToLibrary"]:visible').count(), 0, "...but not Add to library");
// Short menu: Pin in place first, Excalidraw's long runs folded into submenus; layers, components and stencils under Organize.
const ctxShape = await page.evaluate(() => {
  const m = document.querySelector(".context-menu");
  const shown = [...m.children].filter((c) => getComputedStyle(c).display !== "none");
  return {
    first: shown[0]?.textContent.trim(),
    subs: [...m.querySelectorAll(":scope > .md-ctx-sub")].map((e) => e.querySelector(".context-menu-item__label").textContent),
    foldedShown: [...m.querySelectorAll(':scope > li[data-testid="bringToFront"], :scope > li[data-testid="copyAsPng"]')].some((e) => getComputedStyle(e).display !== "none"),
    doubleSep: shown.some((c, i) => c.matches("hr") && (i === 0 || i === shown.length - 1 || shown[i - 1].matches("hr"))),
  };
});
assert.match(ctxShape.first, /^Pin in place/, `context menu starts with Pin in place: ${ctxShape.first}`);
assert.deepEqual(ctxShape.subs, ["Copy as", "Arrange", "Link", "Put in zone", "Organize"], `context submenus: ${ctxShape.subs}`);
assert.equal(ctxShape.foldedShown, false, "folded Excalidraw items are hidden");
assert.equal(await page.$eval('.context-menu li[data-testid="wrapSelectionInFrame"] .context-menu-item__label', (e) => e.textContent), "Make a page from selection", "frames are called pages: Make a page from selection");
assert.equal(ctxShape.doubleSep, false, "no stray separators");
await page.hover(".context-menu .md-ctx-organize");
await page.hover(".context-menu .md-ctx-stencilsub");
await page.locator(".context-menu .md-ctx-quick").click();
await waitFor(async () => (await stencilCount()) === beforeCtx + 1, "context-menu quick save adds a stencil");
await waitFor(async () => (await page.locator(".context-menu").count()) === 0, "context menu closes after the click");
// A submenu row runs Excalidraw's own item: Arrange › Bring to front, then Send to back, move the
// element under the pointer.
const selIndex = () => t((x) => {
  const els = x.api().getSceneElements();
  const id = Object.keys(x.api().getAppState().selectedElementIds)[0];
  return { i: els.findIndex((e) => e.id === id), n: els.length };
});
for (const [action, want] of [["bringToFront", (r) => r.i >= r.n - 2], ["sendToBack", (r) => r.i === 0]]) {
  await page.mouse.click(ctxAt.x, ctxAt.y, { button: "right" });
  await page.hover(".context-menu .md-ctx-arrange");
  await page.click(`.context-menu .md-ctx-arrange [data-proxy="${action}"]`);
  await waitFor(async () => want(await selIndex()), `Arrange › ${action} moves the selection`);
  await waitFor(async () => (await page.locator(".context-menu").count()) === 0, "context menu closes after a submenu click");
}

step("icon packs: button by the title, nothing pre-ticked, search, sort, remove");
const fakePack = path.join(libraryDir, "Network");
fs.mkdirSync(path.join(fakePack, "Devices"), { recursive: true });
fs.writeFileSync(path.join(fakePack, "collection.json"), JSON.stringify({ managedBy: "mydraw-packs", pack: "network", items: {} }));
fs.writeFileSync(path.join(fakePack, "Devices", "Router.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" width="16" height="16"><rect width="8" height="8"/></svg>');
assert.equal(await page.locator(".md-panel-search .md-ins-btn").isVisible(), true, "insert style button is beside the search box");
assert.equal(await page.locator(".md-panel-head .md-packs-btn").isVisible(), true, "Icon packs button beside the title");
assert.equal(await page.locator(".md-panel-head", { hasText: "Browse" }).count(), 0, "no Browse libraries button");
await page.click(".md-panel-head .md-packs-btn");
await waitFor(async () => (await page.locator('.md-pack[data-pack="network"] .md-badge').count()) === 1, "installed pack is badged");
assert.equal(await page.locator(".md-pack input:checked").count(), 0, "no pack is ticked by default");
await page.fill(".md-packs-search", "proxmox");
await waitFor(async () => (await page.locator(".md-pack").count()) === 1, "search narrows to one pack");
assert.equal(await page.locator('.md-pack[data-pack="dashboard"]').count(), 1, "...the Dashboard Icons pack");
await page.fill(".md-packs-search", "");
await page.selectOption(".md-packs-sort", "size-desc");
await waitFor(async () => (await page.locator(".md-pack").first().getAttribute("data-pack")) === "dashboard", "largest pack first");
await page.selectOption(".md-packs-sort", "installed");
await waitFor(async () => (await page.locator(".md-pack").first().getAttribute("data-pack")) === "network", "installed pack first");
await page.click('.md-pack[data-pack="network"] .md-pack-remove');
await page.click(".md-pack-confirm .danger");
await waitFor(() => !fs.existsSync(fakePack), "removing a pack deletes its folder");
await waitFor(async () => (await page.locator('.md-pack[data-pack="network"] .md-badge').count()) === 0, "pack no longer shows installed");
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-packs-search").count()) === 0, "dialog closes");

step("draw.io libraries: source filter, tick all shown, install one (one stencil download), .drawio import draws stencils");
await page.click(".md-panel-head .md-packs-btn");
await page.selectOption(".md-packs-source", "drawio");
await waitFor(async () => (await page.locator(".md-pack").count()) > 40, "draw.io libraries listed");
const shownPacks = await page.locator(".md-pack").evaluateAll((els) => els.map((e) => e.getAttribute("data-pack")));
assert.ok(shownPacks.every((id) => id.startsWith("drawio-")), "only draw.io libraries in that view");
assert.ok(shownPacks.includes("drawio-aws") && shownPacks.includes("drawio-azure") && shownPacks.includes("drawio-kubernetes"), "cloud libraries too");
assert.equal(await page.locator('.md-pack[data-pack="drawio-cisco"] .md-badge-drawio').count(), 1, "draw.io badge");
await page.click(".md-packs-all");
assert.equal(await page.locator(".md-pack input:checked").count(), shownPacks.length, "Tick all shown ticks every listed pack");
await page.click(".md-packs-all");
assert.equal(await page.locator(".md-pack input:checked").count(), 0, "...and untick");
await page.selectOption(".md-packs-source", "icons");
await waitFor(async () => (await page.locator('.md-pack[data-pack^="drawio-"]').count()) === 0 && (await page.locator(".md-pack").count()) > 5, "official packs only");
await page.selectOption(".md-packs-source", "drawio");
await page.fill(".md-packs-search", "valves pumps");
await waitFor(async () => (await page.locator(".md-pack").count()) === 1, "search finds the P&ID library");
await page.check('.md-pack[data-pack="drawio-pid"] input');
await page.click(".md-modal-actions .primary");
const pidDir = path.join(libraryDir, "draw.io Process Engineering (P&ID)");
await waitFor(() => fs.existsSync(path.join(pidDir, "collection.json")), "draw.io pack installed", 30000);
const pidMeta = JSON.parse(fs.readFileSync(path.join(pidDir, "collection.json"), "utf8"));
assert.equal(pidMeta.managedBy, "mydraw-packs");
assert.equal(pidMeta.pack, "drawio-pid");
assert.ok(fs.existsSync(path.join(pidDir, "Mixers", "Kneader.svg")), "sidebar entry under its palette folder");
assert.ok(fs.readdirSync(path.join(pidDir, "More", "Mixers")).length >= 3, "the set's other stencils under More");
assert.ok(fs.readFileSync(path.join(pidDir, "Mixers", "Kneader.svg"), "utf8").startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="'), "drawn as SVG");
assert.ok(fs.existsSync(path.join(userData, "drawio", "v32.7.7", "stencils.min.js")), "stencil bundle cached for later");
await waitFor(async () => (await page.locator(".md-packs-search").count()) === 0, "dialog closes after a clean install");


step("new tab + crash recovery of unsaved drawing");
await t((x) => x.newTab());
await waitFor(async () => (await t((x) => x.elementCount())) === 0, "new tab mounted");
await t((x) => x.addSample("Unsaved NAS"));
state = await t((x) => x.state());
assert.equal(state.tabs.length, 2);
assert.equal(state.tabs[1].dirty, true);
await waitFor(() => fs.existsSync(path.join(userData, "recovery")) && fs.readdirSync(path.join(userData, "recovery")).length > 0, "recovery file");
await page.screenshot({ path: path.join(shots, "main-window.png") });

// Simulate a crash: kill the process without the close flow.
app.process().kill("SIGKILL");
await sleep(500);

({ app, page, t } = await launch());
page.on("pageerror", (e) => errors.push(e.message));
state = await waitFor(async () => {
  const s = await t((x) => x.state());
  return s.tabs.some((tab) => tab.dirty) ? s : null;
}, "recovered tab");
const recoveredTab = state.tabs.find((tab) => tab.dirty);
assert.equal(recoveredTab.filePath, null);
assert.ok(recoveredTab.title.startsWith("Untitled"));
// rectangle + its bound label text
assert.equal(await t((x) => x.elementCount()), 2);
await page.screenshot({ path: path.join(shots, "recovered.png") });
assert.ok((await t((x) => x.library())).items.some((i) => i.name === "Core pair"), "saved stencil survives restart");
await t((x) => x.selectType("rectangle"));
await page.waitForSelector(".md-drawing:not([style*='none']) .App-menu__left .panelColumn [data-md-key=\"stroke-width\"]");
await waitFor(async () => (await sectionOrder())[0] === "stroke-width", "panel order survives restart");
await page.evaluate(() => window.mydraw.updateSettings({ panelOrder: [] }));
await waitFor(async () => (await sectionOrder())[0] === "colors", "reset restores the default order");
await t((x) => x.selectType("none"));

step("pin style panel: the column shows with nothing selected only while pinned (patched showSelectedShapeActions); its z-order section is titled Arrange");
await page.evaluate(() => window.__mydrawTest.api().setActiveTool({ type: "selection" }));
await t((x) => x.selectType("none"));
const colExists = () => page.evaluate((col) => !!document.querySelector(col), COL);
await waitFor(async () => !(await colExists()), "no style column with the select tool and nothing selected");
await t((x) => x.command({ type: "togglePinPanel" }));
await waitFor(async () => colExists(), "pinned: the style column shows with nothing selected");
await page.waitForSelector(`${COL} .md-style`);
await page.screenshot({ path: path.join(shots, "pinned-panel.png") });
const pinBtn = page.locator(`${COL} .md-pin-btn`);
assert.equal(await pinBtn.getAttribute("aria-pressed"), "true", "pin button shows the pinned state");
await pinBtn.click();
await waitFor(async () => !(await colExists()), "unpinned with the button: the style column goes away again");
await t((x) => x.selectType("rectangle"));
await page.waitForSelector(`${COL} .md-pin-btn[aria-pressed="false"]`);
const zLegends = await page.evaluate((col) => [...document.querySelectorAll(`${col} fieldset > legend`)].map((l) => l.textContent?.trim()), COL);
assert.ok(zLegends.includes("Arrange") && !zLegends.includes("Layers"), `the z-order section is titled Arrange, not Layers (patchArrangeLabel): ${JSON.stringify(zLegends)}`);
await page.locator(`${COL} .md-pin-btn`).click();
await t((x) => x.selectType("none"));
await waitFor(async () => colExists(), "pinned with the button while a shape was selected: stays after deselecting");
await page.locator(`${COL} .md-pin-btn`).click();
await waitFor(async () => !(await colExists()), "button unpins again");


step("MCP: control file is private; requests without the key are refused");
const controlFile = path.join(userData, "control.json");
const control = await waitFor(() => fs.existsSync(controlFile) && JSON.parse(fs.readFileSync(controlFile, "utf8")), "control.json");
if (process.platform !== "win32") assert.equal(fs.statSync(controlFile).mode & 0o777, 0o600, "control.json is chmod 600"); // Windows has no POSIX modes
const noKey = await fetch(`http://127.0.0.1:${control.port}/rpc`, { method: "POST", body: '{"method":"list_drawings"}' });
assert.equal(noKey.status, 401);

step("MCP: Claude builds, edits, checks and saves a diagram end to end");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
const client = new Client({ name: "mydraw-smoke", version: "1.0.0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, "mcp/dist/index.js")],
    env: { ...process.env, MYDRAW_USER_DATA: userData, MYDRAW_NO_LAUNCH: "1" },
    stderr: "inherit",
  }),
);
const callRaw = (name, args = {}) => client.callTool({ name, arguments: args });
const call = async (name, args = {}) => {
  const r = await callRaw(name, args);
  if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
  return JSON.parse(r.content[0].text);
};
assert.ok((await client.listTools()).tools.length >= 30, "MCP tools listed");
{
  const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
  assert.ok(prompts.includes("tidy_diagram"), "MCP tidy_diagram prompt listed");
  const got = await client.getPrompt({ name: "tidy_diagram", arguments: { keep: "yes", focus: "the request path" } });
  const text = got.messages[0].content.text;
  assert.ok(/screenshot/.test(text) && /lint_diagram/.test(text) && /do NOT run auto_layout/.test(text) && /request path/.test(text), "tidy_diagram recipe honours its arguments");
  assert.ok(prompts.includes("document_diagram"), "MCP document_diagram prompt listed");
  const docPrompt = (await client.getPrompt({ name: "document_diagram", arguments: { focus: "the payment flow" } })).messages[0].content.text;
  assert.ok(/ONLY read/.test(docPrompt) && /## Single points of failure/.test(docPrompt) && /payment flow/.test(docPrompt), "document_diagram recipe");
}

step("draw.io shapes: installed library is searchable; a .drawio file's stencil shapes come in drawn");
const pidHits = await call("search_stencils", { query: "kneader" });
assert.ok(JSON.stringify(pidHits).includes("draw.io Process Engineering"), "installed shapes are searchable");
const stencilXml = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
  <mxCell id="k" value="Mixer A" style="shape=mxgraph.pid.mixers.kneader;fillColor=#ffffff;strokeColor=#000000" vertex="1" parent="1"><mxGeometry x="40" y="300" width="100" height="80" as="geometry"/></mxCell>
  <mxCell id="u" value="Odd" style="shape=mxgraph.nope.thing" vertex="1" parent="1"><mxGeometry x="240" y="300" width="80" height="60" as="geometry"/></mxCell>
</root></mxGraphModel>`;
const stencilDrawio = path.join(work, "stencils.drawio");
fs.writeFileSync(stencilDrawio, stencilXml);
await call("open_drawing", { path: stencilDrawio });
const stencilScene = await call("get_scene");
const kneader = stencilScene.elements.find((e) => e.label === "Mixer A" || e.text === "Mixer A");
assert.ok(kneader && kneader.type !== "rectangle", `a draw.io stencil comes in as a drawing, not a box (${kneader?.type})`);
assert.ok(stencilScene.elements.some((e) => e.type === "rectangle" && (e.label === "Odd" || e.text === "Odd")), "an unknown stencil is still a box");
assert.equal(drawioHits.bundle, 1, "draw.io's stencil bundle was downloaded once (install), reused for the import");

const drawing = await call("new_drawing", { title: "MCP test" });
assert.equal(drawing.active, true);
assert.equal((await t((x) => x.state())).activeId, drawing.id, "new drawing is the active tab");

const added = await call("add_elements", {
  elements: [
    { type: "rectangle", id: "web", x: 0, y: 0, width: 160, height: 80, label: "Web" },
    { type: "ellipse", id: "db", x: 400, y: 0, width: 140, height: 90, label: "DB", backgroundColor: "#a5d8ff", fillStyle: "solid" },
    { type: "arrow", id: "a1", from: "web", to: "db", label: "SQL" },
  ],
});
assert.deepEqual(added.ids, ["web", "db", "a1"]);
let scene = await call("get_scene");
const el = (id) => scene.elements.find((e) => e.id === id);
assert.equal(el("web").label, "Web");
assert.equal(el("a1").from, "web");
assert.equal(el("a1").to, "db");
assert.ok(Math.abs(el("a1").points[0][0] - 164) < 1 && Math.abs(el("a1").points[1][0] - 396) < 1, "arrow runs edge to edge");
let [webFull] = await call("get_element", { id: "web" });
assert.ok(webFull.element.boundElements.some((b) => b.id === "a1"), "arrow bound to its shape");
assert.equal(webFull.element.roughness, 0, "new shapes use the Clean drawing style");

const found = await call("search_stencils", { query: "testrouter" });
assert.equal(found.items[0].name, "TestRouter");
const placed = await call("place_stencil", { id: found.items[0].id, right_of: "db", label: "edge-rtr", color: "#e8590c" });
assert.ok(placed.node && placed.icon && placed.label, "stencil placed as an icon node with icon + caption");
scene = await call("get_scene");
assert.equal(el(placed.node).type, "icon-node");
assert.equal(el(placed.node).icon.color, "#e8590c", "stencil recolored on insert");
assert.ok(el(placed.node).x > el("db").x + el("db").width, "stencil is right of db");
const [iconFull] = await call("get_element", { id: placed.icon });
assert.ok(Math.abs(iconFull.element.y + iconFull.element.height / 2 - (el("db").y + el("db").height / 2)) < 1, "centres aligned");
// Connecting to the image binds to the node, so the arrow stops at the node's edge (clear of the caption).
const link = await call("connect", { from: "db", to: placed.icon, style: { strokeStyle: "dashed" } });
scene = await call("get_scene");
assert.equal(el(link.id).to, placed.node, "arrow bound to the icon node");

await call("update_elements", { updates: [{ id: "db", dy: 200 }] });
scene = await call("get_scene");
assert.ok(el("a1").points[1][1] > 150, "arrow follows a moved shape");
assert.ok(el(link.id).points[0][1] > 150, "second arrow follows too");

await call("update_elements", { updates: [{ id: "web", label: "Web tier", data: { ip: "10.0.0.5" } }] });
scene = await call("get_scene");
assert.equal(el("web").label, "Web tier");
assert.equal(el("web").data.ip, "10.0.0.5");
await call("undo");
scene = await call("get_scene");
assert.equal(el("web").label, "Web", "undo reverts the agent's last call as one step");
await call("redo");

await call("recolor", { ids: ["web"], color: "#2f9e44" });
assert.equal((await call("get_color", { id: "web" })).color, "#2f9e44");

const shot = await callRaw("screenshot", {});
assert.equal(shot.content[0].type, "image");
assert.deepEqual([...Buffer.from(shot.content[0].data, "base64").subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], "screenshot is a PNG");

step("text outline: agent, canvas, SVG export, undo, style panel (patched text renderers)");
await call("add_elements", { elements: [{ type: "text", id: "halo", x: 0, y: 420, text: "Halo", fontSize: 36, strokeColor: "#b197fc", textOutline: { color: "#1e1e1e", width: 3 } }] });
scene = await call("get_scene");
assert.deepEqual(el("halo").textOutline, { color: "#1e1e1e", width: 3 }, "add_elements sets the outline");
await waitFor(() => page.evaluate(() => (globalThis.__mydrawTextOutlineDraws ?? 0) > 0), "patched canvas renderer drew an outline");
const haloSvg = path.join(work, "halo.svg");
await call("export", { path: haloSvg, ids: ["halo"] });
assert.match(fs.readFileSync(haloSvg, "utf8"), /<text[^>]*stroke="#1e1e1e"[^>]*paint-order="stroke"/, "SVG export carries the outline under the fill");
await call("update_elements", { updates: [{ id: "web", textOutline: { color: "white", width: 2 } }] });
scene = await call("get_scene");
assert.equal(el("web").labelOutline.width, 2, "update_elements on a shape outlines its label");
await call("update_elements", { updates: [{ id: "halo", textOutline: null }] });
scene = await call("get_scene");
assert.equal(el("halo").textOutline, undefined, "null removes the outline");
await call("undo");
scene = await call("get_scene");
assert.deepEqual(el("halo").textOutline, { color: "#1e1e1e", width: 3 }, "undo brings the outline back");
await call("select", { ids: ["halo"] });
await page.waitForSelector(`${COL} .md-target[data-target="outline"]`);
await page.locator(`${COL} .md-target[data-target="outline"]`).click();
for (const target of ["stroke", "fill", "outline"]) {
  const fits = await page.locator(`${COL} .md-target[data-target="${target}"]`).evaluate((b) => {
    const r = b.getBoundingClientRect();
    const row = b.parentElement.getBoundingClientRect();
    return b.scrollWidth <= b.clientWidth + 1 && r.right <= row.right + 1;
  });
  assert.ok(fits, `${target} chip is not cut off`);
}
const chipTops = await page.locator(`${COL} .md-target`).evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
assert.equal(new Set(chipTops).size, 1, "Stroke / Fill / Outline sit on one line");
const haloWidth = async () => (await call("get_scene")).elements.find((e) => e.id === "halo").textOutline?.width;
await page.locator(`${COL} .md-outline-num`).fill("4");
await page.locator(`${COL} .md-outline-num`).press("Enter");
await waitFor(async () => (await haloWidth()) === 4, "typed width changes the outline");
await page.locator(`${COL} .md-outline-range`).focus();
await page.keyboard.press("ArrowRight");
await waitFor(async () => (await haloWidth()) === 4.5, "slider (arrow key) widens the outline and commits on release");
assert.equal(await page.locator(`${COL} .md-outline-range`).getAttribute("max"), "9", "slider tops out at fontSize / 4");
assert.ok((await page.locator(`${COL} .md-outline-range`).boundingBox()).width > 100, "the width slider gets the panel's width");
await call("undo");
await waitFor(async () => (await haloWidth()) === 4, "one slider change is one undo step");
await page.locator(`${COL} .md-iconcolor-grid .md-swatch`).nth(5).click();
await waitFor(async () => (await call("get_scene")).elements.find((e) => e.id === "halo").textOutline?.color !== "#1e1e1e", "swatch recolors the outline");
await page.screenshot({ path: path.join(shots, "text-outline.png") });
await page.locator(`${COL} .md-outline-none`).click();
await waitFor(async () => (await call("get_scene")).elements.find((e) => e.id === "halo").textOutline === undefined, "None removes the outline");
await call("delete_elements", { ids: ["halo"] });
await call("update_elements", { updates: [{ id: "web", textOutline: null }] });

step("shadows: agent, canvas, PNG/SVG export, undo, style panel, new shapes (patched renderElement / renderElementToSvg)");
const hardShadow = { color: "#000000", opacity: 0.9, blur: 0, distance: 12, angle: 45 };
await call("add_elements", { elements: [{ type: "rectangle", id: "shbox", x: 2000, y: 2000, width: 120, height: 60, strokeColor: "#1e1e1e", backgroundColor: "#ffffff", fillStyle: "solid", shadow: { preset: "hard", distance: 12 } }] });
scene = await call("get_scene");
assert.deepEqual(el("shbox").shadow, hardShadow, "add_elements sets the shadow");
await page.evaluate(() => {
  const api = window.__mydrawTest.api();
  api.scrollToContent(api.getSceneElements().find((e) => e.id === "shbox"), { fitToContent: false });
});
await waitFor(() => page.evaluate(() => (globalThis.__mydrawShadowDraws?.screen ?? 0) > 0), "patched renderElement drew a shadow on screen");
// Read the static canvas at scene points (device px).
const shadowPx = (pts) =>
  page.evaluate((pts) => {
    const st = window.__mydrawTest.api().getAppState();
    const dpr = window.devicePixelRatio || 1;
    const c = document.querySelector('.md-drawing:not([style*="display: none"]) canvas.excalidraw__canvas.static');
    return pts.map(([sx, sy]) => {
      const d = c.getContext("2d").getImageData(Math.round((sx + st.scrollX) * st.zoom.value * dpr), Math.round((sy + st.scrollY) * st.zoom.value * dpr), 1, 1).data;
      return [d[0], d[1], d[2]];
    });
  }, pts);
await sleep(300);
// Hard shadow, 12 px at 45°: it covers (2008..2128, 2008..2068); the box ends at (2120, 2060).
const [inShadow, beside] = await shadowPx([[2124, 2064], [1994, 1994]]);
assert.ok(inShadow.every((v) => v < 90), `shadow painted below-right of the box (${inShadow})`);
assert.ok(beside.every((v) => v > 200), `no shadow above-left (${beside})`);
// A sample of every kind (screenshots shadows-light.png / shadows-dark.png, for a look by eye).
await call("add_elements", {
  elements: [
    { type: "ellipse", id: "shs1", x: 2180, y: 1990, width: 90, height: 70, backgroundColor: "#a5d8ff", fillStyle: "solid", shadow: "soft" },
    { type: "diamond", id: "shs2", x: 2300, y: 1990, width: 90, height: 70, backgroundColor: "#b2f2bb", fillStyle: "solid", shadow: "lifted" },
    { type: "text", id: "shs3", x: 2000, y: 2100, text: "Shadowed text", fontSize: 32, shadow: { preset: "drop", distance: 3, blur: 3 } },
    { type: "arrow", id: "shs4", x: 2000, y: 2170, points: [[0, 0], [260, 0]], strokeWidth: 2, shadow: "drop" },
    { type: "rectangle", id: "shs5", x: 2300, y: 2100, width: 100, height: 60, strokeColor: "#1971c2", backgroundColor: "transparent", shadow: "glow", label: "Glow" },
    { type: "rectangle", id: "shs6", x: 2180, y: 2100, width: 90, height: 60, backgroundColor: "#ffec99", fillStyle: "solid", angle: 0.3, shadow: "long" },
    // Shadow kinds: inner, layered (elevated, neon), extrude (3D), contact (float).
    { type: "rectangle", id: "shk1", x: 2000, y: 2230, width: 90, height: 60, backgroundColor: "#ffffff", fillStyle: "solid", shadow: "inner" },
    { type: "rectangle", id: "shk2", x: 2120, y: 2230, width: 90, height: 60, backgroundColor: "#ffffff", fillStyle: "solid", shadow: "elevated" },
    { type: "ellipse", id: "shk3", x: 2240, y: 2230, width: 90, height: 60, strokeColor: "#f06595", backgroundColor: "transparent", shadow: "neon" },
    { type: "rectangle", id: "shk4", x: 2360, y: 2230, width: 90, height: 60, backgroundColor: "#ffffff", fillStyle: "solid", shadow: "extrude" },
    { type: "rectangle", id: "shk5", x: 2480, y: 2230, width: 90, height: 60, backgroundColor: "#ffffff", fillStyle: "solid", shadow: "float" },
  ],
});
scene = await call("get_scene");
assert.deepEqual(["shk1", "shk2", "shk3", "shk4", "shk5"].map((id) => el(id).shadow), ["inner", "elevated", "neon", "extrude", "float"], "shadow kinds by preset name");
await page.evaluate(() => {
  const api = window.__mydrawTest.api();
  api.scrollToContent(api.getSceneElements().find((e) => e.id === "shk3"), { fitToContent: false });
});
await waitFor(() => page.evaluate(() => globalThis.__mydrawShadowDraws.inner > 0 && globalThis.__mydrawShadowDraws.contact > 0), "inner and ground shadows drawn on screen");
await sleep(300);
// 3D: 8 px solid block at 45° behind shk4 (box ends at 2450, 2290); inner: dark just inside shk1's top edge.
const [extruded, innerTop, innerMid] = await shadowPx([[2454, 2294], [2045, 2232], [2045, 2275]]);
assert.ok(extruded.every((v) => v < 120), `extrude shadow painted (${extruded})`);
assert.ok(innerTop[0] < innerMid[0] - 15, `inner shadow darkens the inside edge (${innerTop} vs ${innerMid})`);
await page.screenshot({ path: path.join(shots, "shadow-kinds.png") });
const kindSvg = path.join(work, "shadow-kinds.svg");
await call("export", { path: kindSvg, ids: ["shk1", "shk2", "shk3", "shk4", "shk5"] });
const kindSvgText = fs.readFileSync(kindSvg, "utf8");
assert.match(kindSvgText, /<filter id="md-sh-shk1"[\s\S]*?<feFuncA type="table" tableValues="1 0"/, "SVG inner shadow inverts the alpha");
assert.equal((kindSvgText.match(/<filter id="md-sh-shk2"[\s\S]*?<\/filter>/)[0].match(/<feGaussianBlur/g) ?? []).length, 2, "SVG layered shadow has two layers");
assert.ok((kindSvgText.match(/<filter id="md-sh-shk4"[\s\S]*?<\/filter>/)[0].match(/<feOffset/g) ?? []).length === 8, "SVG 3D shadow has a step per px");
assert.match(kindSvgText, /<radialGradient id="md-gs-shk5"/, "SVG ground shadow is a gradient ellipse");
// Gradient from the agent: lighter at the top than the bottom on screen; SVG gets a <linearGradient>.
await call("add_elements", { elements: [{ type: "rectangle", id: "grd1", x: 2600, y: 2230, width: 90, height: 60, strokeColor: "#1e1e1e", gradient: { from: "white", to: "#1971c2", angle: 90 } }] });
scene = await call("get_scene");
assert.deepEqual(el("grd1").gradient, { kind: "linear", from: "#ffffff", to: "#1971c2", angle: 90 }, "add_elements sets the gradient");
await sleep(300);
const [gTop, gBottom] = await shadowPx([[2645, 2236], [2645, 2284]]);
assert.ok(gTop[0] > gBottom[0] + 60, `gradient on screen: light top, blue bottom (${gTop} / ${gBottom})`);
// Dragging mutates the element in place (Excalidraw's mutateElement): the gradient must move with it.
await page.evaluate(() => window.__mydrawTest.api().setActiveTool({ type: "selection" }));
const toPage = (sx, sy) =>
  page.evaluate(([sx, sy]) => {
    const st = window.__mydrawTest.api().getAppState();
    return { x: (sx + st.scrollX) * st.zoom.value + st.offsetLeft, y: (sy + st.scrollY) * st.zoom.value + st.offsetTop };
  }, [sx, sy]);
const gFrom = await toPage(2645, 2260);
await page.mouse.move(gFrom.x, gFrom.y);
await page.mouse.down();
await page.mouse.move(gFrom.x, gFrom.y + 60, { steps: 6 });
await page.mouse.move(gFrom.x, gFrom.y + 120, { steps: 6 });
await page.mouse.up();
await waitFor(async () => Math.round((await call("get_scene")).elements.find((e) => e.id === "grd1").y) === 2350, "gradient shape dragged by 120");
await call("select", { ids: [] });
await sleep(300);
const [gMovedBottom, gOldSpot] = await shadowPx([[2645, 2404], [2645, 2284]]);
assert.ok(gMovedBottom[2] > gMovedBottom[0] + 60, `gradient drawn at the new position (${gMovedBottom})`);
assert.ok(gOldSpot.every((v) => v > 200), `nothing left at the old position (${gOldSpot})`);
const grdSvg = path.join(work, "gradient.svg");
await call("export", { path: grdSvg, ids: ["grd1", "shk4"] });
const grdText = fs.readFileSync(grdSvg, "utf8");
assert.match(grdText, /<linearGradient id="md-gr-grd1" gradientUnits="userSpaceOnUse"/, "SVG gradient definition");
assert.match(grdText, /fill="url\(#md-gr-grd1\)"/, "SVG fill uses the gradient");
assert.ok(!grdText.includes("#fe01fd"), "no sentinel color left in the SVG");
await call("update_elements", { updates: [{ id: "grd1", gradient: null }] });
scene = await call("get_scene");
assert.equal(el("grd1").gradient, undefined, "gradient: null makes it flat");
await call("delete_elements", { ids: ["shk1", "shk2", "shk3", "shk4", "shk5", "grd1"] });

step("Style brush: Copy look (⌥⌘C) paints a gradient onto other shapes; drag paints many; chips add parts");
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "br1", x: 2600, y: 2230, width: 90, height: 60, strokeColor: "#c2255c", strokeWidth: 4, gradient: "sky", shadow: "soft" },
    { type: "rectangle", id: "br2", x: 2750, y: 2230, width: 90, height: 60 },
    { type: "rectangle", id: "br3", x: 2600, y: 2400, width: 90, height: 60 },
    { type: "rectangle", id: "br4", x: 2750, y: 2400, width: 90, height: 60 },
  ],
});
await call("select", { ids: ["br1"] });
await page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
await page.keyboard.press("Alt+ControlOrMeta+C");
await page.waitForSelector(".md-brush-hud");
assert.equal(await page.getAttribute('.md-brush-chip[data-brush-part="fill"]', "aria-pressed"), "true", "fill is copied by default");
const br1Grad = (await call("get_scene")).elements.find((e) => e.id === "br1").gradient;
const brGrad = async (id) => (await call("get_scene")).elements.find((e) => e.id === id).gradient;
const br2At = await toPage(2795, 2260);
await page.mouse.move(br2At.x, br2At.y, { steps: 3 });
await waitFor(async () => JSON.stringify(await brGrad("br2")) === JSON.stringify(br1Grad), "hover previews the gradient");
await page.waitForSelector(".md-brush-target:not(.md-brush-nope)");
const awayAt = await toPage(2900, 2600);
await page.mouse.move(awayAt.x, awayAt.y, { steps: 3 });
await waitFor(async () => (await brGrad("br2")) === undefined, "leaving the shape takes the preview off");
await page.mouse.move(br2At.x, br2At.y, { steps: 3 });
await page.mouse.down();
await page.mouse.up();
await sleep(200);
await page.mouse.move(awayAt.x, awayAt.y, { steps: 3 });
await waitFor(async () => JSON.stringify(await brGrad("br2")) === JSON.stringify(br1Grad), "click paints the gradient");
let brScene = (await call("get_scene")).elements;
assert.equal(brScene.find((e) => e.id === "br2").shadow, undefined, "fill only: no shadow copied");
assert.notEqual(brScene.find((e) => e.id === "br2").strokeColor, "#c2255c", "fill only: no stroke copied");
assert.ok(await page.$(".md-brush-hud"), "the brush stays loaded after painting");
await page.keyboard.press("ControlOrMeta+Z");
await waitFor(async () => (await brGrad("br2")) === undefined, "one undo takes the paint off");
// Marquee over br3 + br4: both painted, one undo step.
const mqA = await toPage(2580, 2380);
const mqB = await toPage(2860, 2480);
await page.mouse.move(mqA.x, mqA.y);
await page.mouse.down();
await page.mouse.move((mqA.x + mqB.x) / 2, (mqA.y + mqB.y) / 2, { steps: 4 });
await page.mouse.move(mqB.x, mqB.y, { steps: 4 });
await page.mouse.up();
await waitFor(async () => (await brGrad("br3")) && (await brGrad("br4")), "drag paints every shape inside");
await page.keyboard.press("ControlOrMeta+Z");
await waitFor(async () => !(await brGrad("br3")) && !(await brGrad("br4")), "the drag was one undo step");
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-brush-hud")), "Esc puts the brush down");
// The panel button starts it too; the Shadow chip copies the shadow.
await call("select", { ids: ["br1"] });
await page.click(".md-brush-btn");
await page.waitForSelector(".md-brush-hud");
await page.click('.md-brush-chip[data-brush-part="effects"]');
await page.mouse.move(br2At.x, br2At.y, { steps: 3 });
await page.mouse.down();
await page.mouse.up();
await page.mouse.move(awayAt.x, awayAt.y, { steps: 3 });
await waitFor(async () => (await call("get_scene")).elements.find((e) => e.id === "br2").shadow === "soft", "Shadow chip copies the shadow");
await page.click('.md-brush-chip[data-brush-part="effects"]'); // back to fill only for later runs
await page.click(".md-brush-done");
await waitFor(async () => !(await page.$(".md-brush-hud")), "Done puts the brush down");
// ⇧⌥⌘V: Paste look puts the loaded look on the selection (one undo step); ⌥⌘V stays Version history.
await call("select", { ids: ["br4"] });
await page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
await page.keyboard.press("Shift+Alt+ControlOrMeta+V");
await waitFor(async () => JSON.stringify(await brGrad("br4")) === JSON.stringify(br1Grad), "⇧⌥⌘V pastes the look");
assert.equal(!!(await page.$(".md-hist")), false, "⇧⌥⌘V does not open version history");
await page.keyboard.press("ControlOrMeta+Z");
await waitFor(async () => (await brGrad("br4")) === undefined, "one undo takes the pasted look off");
// Agent: copy_look.
const cl = await call("copy_look", { from: "br1", to: ["br3", "br4"], parts: ["stroke"] });
assert.deepEqual(cl.painted.sort(), ["br3", "br4"], "copy_look paints both");
brScene = (await call("get_scene")).elements;
assert.equal(brScene.find((e) => e.id === "br3").strokeColor, "#c2255c", "copy_look copies the stroke");
assert.equal(brScene.find((e) => e.id === "br3").gradient, undefined, "copy_look stroke only: no fill");
await call("delete_elements", { ids: ["br1", "br2", "br3", "br4"] });
// A line drawn on a filled box: the brush paints the line, not the box under it.
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "brBg", x: 2560, y: 2200, width: 400, height: 300, backgroundColor: "#fff3bf", fillStyle: "solid" },
    { type: "arrow", id: "brArr", x: 2600, y: 2260, points: [[0, 0], [200, 0]], strokeColor: "#1971c2", strokeWidth: 4 },
    { type: "line", id: "brLn", x: 2600, y: 2400, points: [[0, 0], [200, 0]] },
  ],
});
await call("select", { ids: ["brArr"] });
await page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
await page.keyboard.press("Alt+ControlOrMeta+C");
await page.waitForSelector(".md-brush-hud");
await page.click('.md-brush-chip[data-brush-part="stroke"]');
const brLnAt = await toPage(2700, 2401);
await page.mouse.move(brLnAt.x, brLnAt.y, { steps: 3 });
await page.mouse.down();
await page.mouse.up();
await page.mouse.move(awayAt.x, awayAt.y, { steps: 3 });
await waitFor(async () => (await call("get_scene")).elements.find((e) => e.id === "brLn").strokeColor === "#1971c2", "the brush paints a line lying on a filled box");
assert.notEqual((await call("get_scene")).elements.find((e) => e.id === "brBg").strokeColor, "#1971c2", "...not the box under it");
await page.click('.md-brush-chip[data-brush-part="stroke"]');
await page.click(".md-brush-done");
await call("delete_elements", { ids: ["brBg", "brArr", "brLn"] });
// Agent: hatch line width / spacing apart from the stroke (fillPattern), kept on a stroke change, copied by copy_look.
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "hp1", x: 2600, y: 2230, width: 90, height: 60, backgroundColor: "#c92a2a", fillStyle: "cross-hatch", fillPattern: { weight: 1, gap: 10 } },
    { type: "rectangle", id: "hp2", x: 2750, y: 2230, width: 90, height: 60, backgroundColor: "#c92a2a", fillStyle: "hachure", strokeWidth: 2 },
    { type: "rectangle", id: "hp3", x: 2900, y: 2230, width: 90, height: 60, strokeWidth: 8 },
  ],
});
const hpOf = async (id) => (await call("get_scene")).elements.find((e) => e.id === id).fillPattern;
assert.deepEqual(await hpOf("hp1"), { weight: 1, gap: 10 }, "add_elements fillPattern");
await call("update_elements", { updates: [{ id: "hp2", strokeWidth: 6 }] });
assert.deepEqual(await hpOf("hp2"), { weight: 1, gap: 8 }, "update_elements strokeWidth keeps the hatch");
await call("update_elements", { updates: [{ id: "hp2", fillPattern: { gap: 16 } }] });
assert.deepEqual(await hpOf("hp2"), { weight: 1, gap: 16 }, "update_elements fillPattern (partial)");
await call("copy_look", { from: "hp1", to: ["hp3"] });
assert.deepEqual(await hpOf("hp3"), { weight: 1, gap: 10 }, "copy_look copies the hatch onto a thick-stroked shape");
await call("update_elements", { updates: [{ id: "hp2", fillPattern: null }] });
assert.equal(await hpOf("hp2"), undefined, "fillPattern: null follows the stroke width again");
await call("delete_elements", { ids: ["hp1", "hp2", "hp3"] });
// The agent can use every new style: build_diagram nodes / edges / zones, update_elements, style presets.
await call("build_diagram", {
  x: 3200,
  y: 3200,
  zones: [{ id: "gz", label: "Zone", style: "sparse-dot" }],
  nodes: [
    { id: "gd1", label: "A", zone: "gz", gradient: "sky", strokeStyle: "dash-dot" },
    { id: "gd2", label: "B", zone: "gz", fillStyle: "dots", fill: "#ffc9c9" },
    { id: "gd3", label: "C", zone: "gz", gradient: { from: "white", to: "green", kind: "radial" } },
  ],
  edges: [{ from: "gd1", to: "gd2", style: "long-dash" }, { from: "gd2", to: "gd3" }],
});
scene = await call("get_scene");
assert.equal(el("gd1").gradient, "sky", "build_diagram node gradient preset");
assert.equal(el("gd1").strokeStyle, "dash-dot", "build_diagram node dash style");
assert.equal(el("gd2").fillStyle, "dots", "build_diagram node fill pattern");
assert.equal(el("gd3").gradient.kind, "radial", "build_diagram node gradient object with color names");
const gEdge = scene.elements.find((e) => e.type === "arrow" && e.from === "gd1" && e.to === "gd2");
assert.equal(gEdge.strokeStyle, "long-dash", "build_diagram edge dash style");
assert.equal(scene.elements.find((e) => e.id === "gz").strokeStyle, "sparse-dot", "build_diagram zone dash style");
await call("update_elements", { updates: [{ id: "gd2", strokeStyle: "fine-dot", fillStyle: "zigzag-line" }, { id: "gd1", strokeStyle: "solid" }] });
scene = await call("get_scene");
assert.equal(el("gd2").strokeStyle, "fine-dot", "update_elements dash style");
assert.equal(el("gd2").fillStyle, "zigzag-line", "update_elements fill pattern");
assert.equal(el("gd1").strokeStyle, undefined, "solid clears the dash style");
await call("apply_style_preset", { ids: ["gd2", gEdge.id], preset: "Sunset gradient" });
scene = await call("get_scene");
assert.equal(el("gd2").gradient, "sunset", "style preset carries a gradient");
assert.equal(scene.elements.find((e) => e.id === gEdge.id).gradient, undefined, "a gradient preset leaves arrows alone");
await call("apply_style_preset", { ids: ["gd2"], style: { strokeStyle: "dash-dot-dot", gradient: null } });
scene = await call("get_scene");
assert.equal(el("gd2").gradient, undefined, "inline style gradient: null = flat");
assert.equal(el("gd2").strokeStyle, "dash-dot-dot", "inline style dash");
await call("delete_elements", { ids: ["gz", "gd1", "gd2", "gd3"] });

await page.evaluate(() => {
  const api = window.__mydrawTest.api();
  api.scrollToContent(api.getSceneElements().find((e) => e.id === "shbox"), { fitToContent: false });
});
await sleep(400);
await page.screenshot({ path: path.join(shots, "shadows-light.png") });
await page.evaluate(() => window.mydraw.updateSettings({ theme: "dark" }));
await page.waitForSelector(".md-drawing:not([style*='none']) .excalidraw.theme--dark");
await sleep(150); // one paint
await page.screenshot({ path: path.join(shots, "shadows-dark.png") });
const shDarkPng = path.join(work, "shadows-dark-export.png");
await call("export", { path: shDarkPng, ids: ["shbox", "shs1", "shs2", "shs3", "shs4", "shs5", "shs6"], darkMode: true, scale: 1 });
await call("export", { path: path.join(work, "shadows.svg"), ids: ["shbox", "shs1", "shs2", "shs3", "shs4", "shs5", "shs6"] });
fs.copyFileSync(shDarkPng, path.join(shots, "shadows-dark-export.png"));
await page.evaluate(() => window.mydraw.updateSettings({ theme: "light" }));
await sleep(300);
await call("delete_elements", { ids: ["shs1", "shs2", "shs3", "shs4", "shs5", "shs6"] });
// PNG export: the shadow is inside the picture (padding grows to fit it) and drawn once.
const shPng = path.join(work, "shadow.png");
await call("export", { path: shPng, ids: ["shbox"], padding: 0, scale: 1 });
const shStats = await page.evaluate(async (b64) => {
  const bm = await createImageBitmap(await (await fetch("data:image/png;base64," + b64)).blob());
  const c = new OffscreenCanvas(bm.width, bm.height);
  const g = c.getContext("2d");
  g.drawImage(bm, 0, 0);
  const d = g.getImageData(0, 0, bm.width, bm.height).data;
  let dark = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 60 && d[i + 1] < 60 && d[i + 2] < 60 && d[i + 3] > 200) dark++;
  // inside the box (white fill), away from the stroke
  const mid = ((Math.round(bm.height / 2) - 4) * bm.width + Math.round(bm.width / 2) - 4) * 4;
  return { w: bm.width, h: bm.height, dark, mid: [d[mid], d[mid + 1], d[mid + 2]] };
}, fs.readFileSync(shPng).toString("base64"));
assert.ok(shStats.w >= 120 + 12 && shStats.h >= 60 + 12, `export has room for the shadow (${shStats.w}x${shStats.h})`);
assert.ok(shStats.dark > 1600, `PNG export has the shadow (${shStats.dark} dark px)`);
assert.ok(shStats.mid.every((v) => v > 230), `the shadow is under the box, not on its fill (${shStats.mid})`);
assert.ok((await page.evaluate(() => globalThis.__mydrawShadowDraws.layer)) > 0, "export used the layer path");
const shSvg = path.join(work, "shadow.svg");
await call("export", { path: shSvg, ids: ["shbox"] });
const shSvgText = fs.readFileSync(shSvg, "utf8");
assert.match(shSvgText, /<filter id="md-sh-shbox"[^>]*filterUnits="userSpaceOnUse"[^>]*>\s*<feDropShadow[^>]*flood-opacity="0.9"/, "SVG export has a drop-shadow filter");
assert.match(shSvgText, /<g filter="url\(#md-sh-shbox\)">/, "the element is wrapped in the filtered group");
// Undo: removing is one step.
await call("update_elements", { updates: [{ id: "shbox", shadow: null }] });
scene = await call("get_scene");
assert.equal(el("shbox").shadow, undefined, "null removes the shadow");
await call("undo");
scene = await call("get_scene");
assert.deepEqual(el("shbox").shadow, hardShadow, "undo brings the shadow back");
// Icon node: the shadow goes under the icon.
await call("update_elements", { updates: [{ id: placed.node, shadow: "glow" }] });
scene = await call("get_scene");
assert.equal(el(placed.node).shadow, "glow", "icon node shows its (image's) shadow");
assert.equal(el(placed.node).labelShadow, undefined, "caption left alone");
await call("update_elements", { updates: [{ id: placed.node, shadow: null }] });
// Style panel.
await call("select", { ids: ["shbox"] });
const SH = `${COL} .md-shadow`;
await page.waitForSelector(`${SH}[data-mode="selection"]`);
await page.locator(`${SH} .md-shadow-preset[data-preset="soft"]`).click();
const shOf = async () => (await call("get_scene")).elements.find((e) => e.id === "shbox").shadow;
await waitFor(async () => (await shOf()) === "soft", "Soft chip applies the preset");
assert.equal(await page.locator(`${SH} .md-shadow-preset.on`).getAttribute("data-preset"), "soft", "the chip shows as active");
// The row looks like Excalidraw's: None + three presets + the "more" button, all Excalidraw-sized, one line.
const shRow = await page.locator(`${SH} .md-shadow-presets > button`).evaluateAll((bs) => bs.map((b) => ({ p: b.dataset.preset ?? b.dataset.moreKind, w: Math.round(b.getBoundingClientRect().width), top: Math.round(b.getBoundingClientRect().top) })));
assert.deepEqual(shRow.map((b) => b.p), ["none", "soft", "drop", "shadow"], "shadow row: None, Soft, Drop, more (four, like Excalidraw rows)");
assert.equal(new Set(shRow.map((b) => b.top)).size, 1, "shadow row on one line");
const nativeW = await page.locator(`${COL} [data-testid="fill-hachure"]`).evaluate((b) => Math.round(b.getBoundingClientRect().width)).catch(() => null);
if (nativeW) assert.ok(shRow.every((b) => Math.abs(b.w - nativeW) <= 1), `shadow buttons are Excalidraw-sized (${shRow.map((b) => b.w)} vs ${nativeW})`);
await page.locator(SH).screenshot({ path: path.join(shots, "shadow-panel-closed.png") });
const shOpen = async () => {
  if ((await page.locator('.md-more-pop[data-more-pop="shadow"]').count()) === 0) await page.locator(`${SH} .md-shadow-open`).click();
  await page.waitForSelector('.md-more-pop[data-more-pop="shadow"]');
};
const SHP = '.md-more-pop[data-more-pop="shadow"]';
await shOpen();
assert.equal(await page.locator(`${SHP} .md-shadow-tile[data-preset]`).count(), 11, "popover lists every preset");
await page.locator(`${SHP} .md-shadow-range[data-field="amount"]`).focus();
await page.keyboard.press("ArrowRight");
await waitFor(async () => {
  const s = await shOf();
  return typeof s === "object" && Math.round(s.blur + s.distance) === 23;
}, "Amount slider scales blur + distance and commits on release");
await page.keyboard.press("Escape");
await call("undo");
await waitFor(async () => (await shOf()) === "soft", "one Amount change is one undo step");
await shOpen();
await page.locator(`${SHP} .md-shadow-color[data-color="#1971c2"]`).click();
await waitFor(async () => (await shOf())?.color === "#1971c2", "swatch colors the shadow");
await page.locator(`${SHP} .md-shadow-num[data-field="angle"]`).fill("180");
await page.locator(`${SHP} .md-shadow-num[data-field="angle"]`).press("Enter");
await waitFor(async () => (await shOf())?.angle === 180, "typed angle");
await page.locator(`${SHP} .md-shadow-kind[data-kind="inner"]`).click();
await waitFor(async () => (await shOf())?.kind === "inner", "kind switch keeps the other values");
assert.equal((await shOf()).angle, 180, "angle kept when switching kind");
await page.locator(`${SHP} .md-shadow-tile[data-preset="float"]`).click();
await waitFor(async () => (await shOf()) === "float", "a popover preset applies");
await waitFor(async () => (await page.locator(`${SH} .md-shadow-open.active`).count()) === 1, "the more button marks a preset not in the row");
const shOverflow = await page.evaluate(() => {
  const menu = document.querySelector(".md-drawing:not([style*='none']) .App-menu__left");
  return { scroll: menu.scrollWidth - menu.clientWidth, left: menu.scrollLeft };
});
assert.ok(shOverflow.scroll <= 0 && shOverflow.left === 0, `the panel never scrolls sideways (${JSON.stringify(shOverflow)})`);
await page.screenshot({ path: path.join(shots, "shadow-panel.png") });
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(SHP).count()) === 0, "Esc closes the shadow popover");
await page.locator(`${SH} .md-shadow-preset[data-preset="none"]`).click();
await waitFor(async () => (await shOf()) === undefined, "None removes the shadow");
// Default shadow for new shapes: pick it with nothing selected, then draw a rectangle.
await call("select", { ids: [] });
await page.evaluate(() => window.__mydrawTest.api().setActiveTool({ type: "rectangle" }));
await page.waitForSelector(`${SH}[data-mode="new"]`);
await page.locator(`${SH} .md-shadow-preset[data-preset="drop"]`).click();
await waitFor(() => page.evaluate(() => localStorage.getItem("mydraw.newShadow") !== null), "new-shape shadow saved");
const shDraw = await page.evaluate(() => {
  const st = window.__mydrawTest.api().getAppState();
  // scene (2300, 2000) -> page px
  return { x: (2300 + st.scrollX) * st.zoom.value + st.offsetLeft, y: (2000 + st.scrollY) * st.zoom.value + st.offsetTop };
});
const shBefore = (await call("get_scene")).elements.length;
await page.mouse.move(shDraw.x, shDraw.y);
await page.mouse.down();
await page.mouse.move(shDraw.x + 80, shDraw.y + 50, { steps: 5 });
await page.mouse.up();
await waitFor(async () => {
  const els = (await call("get_scene")).elements;
  return els.length > shBefore && els.some((e) => e.type === "rectangle" && e.shadow === "drop");
}, "a rectangle drawn by hand gets the default shadow");
await call("undo");
await waitFor(async () => (await call("get_scene")).elements.length === shBefore, "drawing + default shadow undo as one step");
await page.evaluate(() => window.__mydrawTest.api().setActiveTool({ type: "rectangle" }));
await page.waitForSelector(`${SH}[data-mode="new"]`);
// The shadow window says it is setting the default for new shapes, and can turn it off.
await page.locator(`${SH} .md-shadow-open`).click();
await page.waitForSelector('.md-more-pop[data-more-pop="shadow"][data-mode="new"] .md-new-banner');
assert.match(await page.textContent('.md-more-pop[data-more-pop="shadow"] .md-float-title'), /new shapes/, "title says new shapes");
await page.click('.md-more-pop[data-more-pop="shadow"] .md-new-clear');
await waitFor(() => page.evaluate(() => localStorage.getItem("mydraw.newShadow") === null), "No default clears the new-shape shadow");
await page.keyboard.press("Escape");
await page.locator(`${SH} .md-shadow-preset[data-preset="none"]`).click();
await waitFor(() => page.evaluate(() => localStorage.getItem("mydraw.newShadow") === null), "new-shape shadow cleared");
await page.evaluate(() => window.__mydrawTest.api().setActiveTool({ type: "selection" }));
await call("delete_elements", { ids: ["shbox"] });
await call("select", { ids: [] });
const mcpJpg = path.join(work, "mcp.jpg");
await call("export", { path: mcpJpg });
assert.deepEqual([...fs.readFileSync(mcpJpg).subarray(0, 3)], [0xff, 0xd8, 0xff], "exported JPEG");
await call("export", { path: path.join(work, "mcp-db.svg"), ids: ["db"] });
assert.ok(fs.readFileSync(path.join(work, "mcp-db.svg"), "utf8").includes("<svg"));

const savedPath = (await call("save", { path: path.join(work, "mcp-diagram") })).path;
assert.equal(savedPath, path.join(work, "mcp-diagram.excalidraw"));
const savedScene = JSON.parse(fs.readFileSync(savedPath, "utf8"));
assert.ok(savedScene.elements.some((e) => e.id === "a1") && Object.keys(savedScene.files).length >= 1, "saved with icon file");
assert.equal((await call("list_drawings")).find((d) => d.id === drawing.id).title, "mcp-diagram");

const stencil = await call("save_as_stencil", { name: "Web box", ids: ["web"] });
assert.ok(fs.existsSync(path.join(libraryDir, stencil.id)), "agent saved a stencil");

// move takes the stencil's whole group (icon + label) along, and its arrow follows.
const nodeBefore = el(placed.node);
const moved = await call("move", { ids: [placed.icon], dx: 100 });
assert.ok(moved.moved.includes(placed.node), "the whole icon node moves");
scene = await call("get_scene");
assert.equal(el(placed.node).x, nodeBefore.x + 100);
const g = await call("group", { ids: ["web", "db"] });
scene = await call("get_scene");
assert.ok(el("web").groupIds.includes(g.groupId) && el("db").groupIds.includes(g.groupId));
await call("ungroup", { groupId: g.groupId });

// align / distribute move whole units (an icon node with its caption) and undo as one step.
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "al1", x: 900, y: 300, width: 80, height: 40, label: "a1" },
    { type: "rectangle", id: "al2", x: 1010, y: 340, width: 60, height: 60, label: "a2" },
    { type: "rectangle", id: "al3", x: 1300, y: 320, width: 100, height: 30 },
  ],
});
await call("align", { ids: ["al1", "al2", "al3", placed.node], edge: "top" });
scene = await call("get_scene");
assert.ok([el("al1"), el("al2"), el("al3"), el(placed.node)].every((e) => Math.abs(e.y - el("al1").y) < 0.5), "align top lines up every unit");
await call("distribute", { ids: ["al1", "al2", "al3"], axis: "horizontal" });
scene = await call("get_scene");
const gapA = el("al2").x - (el("al1").x + el("al1").width);
const gapB = el("al3").x - (el("al2").x + el("al2").width);
assert.ok(Math.abs(gapA - gapB) < 0.5 && el("al1").x === 900 && el("al3").x === 1300, "distribute evens the gaps, ends stay");
await call("align", { ids: ["al2"], edge: "left", to: "al1" });
scene = await call("get_scene");
assert.equal(el("al2").x, el("al1").x, "align to a reference element");
await call("undo");
scene = await call("get_scene");
assert.notEqual(el("al2").x, el("al1").x, "align undoes as one step");
await call("delete_elements", { ids: ["al1", "al2", "al3"] });

await call("select", { ids: ["web"] });
assert.deepEqual((await call("get_selection")).map((e) => e.id), ["web"]);
await call("zoom_to_fit");

// Frames bring their contents along; deleting a stencil icon removes its caption too.
await call("add_elements", { elements: [{ type: "frame", id: "zone", x: -50, y: 400, width: 300, height: 200, name: "Zone", children: [] }, { type: "rectangle", id: "inzone", x: 0, y: 450, width: 100, height: 60 }] });
await call("raw_update", { elements: [{ id: "inzone", frameId: "zone" }] });
await call("move", { ids: ["zone"], dx: 40 });
scene = await call("get_scene");
assert.equal(el("inzone").x, 40, "frame contents move with the frame");
await call("delete_elements", { ids: [placed.icon] });
scene = await call("get_scene");
assert.ok(!el(placed.node), "icon node deleted with its icon");
assert.equal((await callRaw("get_element", { id: placed.label })).isError, true, "caption deleted too");
const exp = await callRaw("export", { path: path.join(work, "part.excalidraw"), ids: ["web"] });
assert.ok(exp.isError, "partial .excalidraw export is refused");

await call("delete_elements", { ids: ["db"] });
scene = await call("get_scene");
assert.ok(!el("db") && !el("a1").to, "deleted shape is gone and its arrow came loose");

const bad = await callRaw("connect", { from: "nope", to: "web" });
assert.ok(bad.isError && /no element/.test(bad.content[0].text), "errors are reported to the agent");
await page.screenshot({ path: path.join(shots, "mcp-diagram.png") });

step("MCP: build_diagram lays out nodes, icons, zones and elbow arrows with a legend");
await call("new_drawing", { title: "Generated" });
const built = await call("build_diagram", {
  zones: [
    { id: "net", label: "Network" },
    { id: "lan", label: "LAN", parent: "net" },
  ],
  nodes: [
    { id: "inet", label: "Internet", shape: "ellipse" },
    { id: "rtr", label: "Router", icon: "TestRouter", zone: "net" },
    { id: "srv", label: "Server", zone: "lan", kind: "Server" },
    { id: "nas", label: "NAS", zone: "lan", kind: "Server", icon: "Azure:nothing" },
  ],
  edges: [
    { from: "inet", to: "rtr", label: "WAN" },
    { from: "rtr", to: "srv" },
    { from: "rtr", to: "nas", style: "dashed", kind: "Backup" },
  ],
  legend: true,
});
assert.deepEqual(built.nodes, ["inet", "rtr", "srv", "nas"]);
assert.ok(built.warnings?.some((w) => w.includes("Azure:nothing")), "missing icon reported");
scene = await call("get_scene");
assert.equal(el("rtr").type, "icon-node", "icon node from the library");
assert.equal(el("lan").type, "zone");
assert.equal(el("lan").zone, "net", "nested zone");
assert.equal(el("srv").zone, "lan");
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
assert.ok(inside(el("srv"), el("lan")) && inside(el("lan"), el("net")), "nodes inside their zones");
assert.ok(!inside(el("inet"), el("net")), "node outside the zone stays outside");
assert.equal(el("e1").routing, "elbow");
assert.equal(el("e1").from, "inet");
assert.ok(built.legend, "legend added");
const [e2Full] = await call("get_element", { id: "e2" });
assert.ok(e2Full.element.elbowed && e2Full.element.startBinding.fixedPoint, "elbow arrow with fixed-point bindings");
// Moving a zone moves its contents; the arrow into it follows.
const srvBefore = el("srv");
await call("move", { ids: ["lan"], dy: 60 });
scene = await call("get_scene");
assert.equal(Math.round(el("srv").y - srvBefore.y), 60, "zone contents move with the zone");

step("MCP: zones, legends, Mermaid, templates, auto layout, routed connectors");
const z = await call("create_zone", { label: "Outside", ids: ["inet"], color: "#e8590c" });
scene = await call("get_scene");
assert.ok(inside(el("inet"), el(z.zone)) && el("inet").zone === z.zone, "zone drawn around its member");
const curved = await call("connect", { from: "inet", to: "srv", routing: "curved" });
scene = await call("get_scene");
assert.equal(el(curved.id).routing, "curved");
assert.equal(el(curved.id).points.length, 3);
await call("update_elements", { updates: [{ id: curved.id, routing: "elbow" }] });
scene = await call("get_scene");
assert.equal(el(curved.id).routing, "elbow");
const leg = await call("add_legend", { title: "Key" });
assert.equal(leg.replaced > 0, true, "add_legend replaces the old legend");
const mer = await call("mermaid_to_scene", { mermaid: "flowchart TD\n  A[Client] -->|req| B(API)\n  subgraph be [Backend]\n    B --> C[(DB)]\n  end" });
assert.equal(mer.parsedAs, "flowchart");
scene = await call("get_scene");
assert.equal(el(mer.zones[0]).label, "Backend");
const again = await call("mermaid_to_scene", { mermaid: "graph LR; A-->B" });
assert.ok(again.nodes.every((id) => id !== "A" && id !== "B"), "clashing Mermaid ids are renamed");
const seq = await call("mermaid_to_scene", { mermaid: "sequenceDiagram\n  Alice->>Bob: Hi" });
assert.equal(seq.parsedAs, "mermaid");
assert.ok((await call("list_templates")).some((t) => t.name === "home-network"));
await call("new_drawing", { title: "Template" });
const tpl = await call("apply_template", { name: "three-tier-web" });
assert.ok(tpl.nodes.includes("db1") && tpl.zones.includes("data"));
const laid = await call("auto_layout", { direction: "down" });
assert.ok(laid.nodes >= 8 && laid.zones === 3, "auto_layout found nodes and zones");
scene = await call("get_scene");
assert.ok(el("users").y < el("db1").y, "laid out top to bottom");
const tplPath = (await call("save", { path: path.join(work, "template") })).path;
const tplSaved = JSON.parse(fs.readFileSync(tplPath, "utf8"));
assert.ok(tplSaved.elements.some((e) => e.elbowed && e.startBinding?.fixedPoint), "elbow arrows saved");
await page.screenshot({ path: path.join(shots, "mcp-generated.png") });

step("MCP: palettes, color names, themes and style presets");
const pals = await call("list_palettes");
assert.deepEqual(pals.map((p) => p.id), ["basic", "ramp"]);
assert.ok(Object.keys((await call("list_palettes", { palette: "ramp" }))[0].colors).length === 220, "full ramp listed on request");
await call("new_drawing", { title: "Styles" });
await call("add_elements", {
  elements: [
    { id: "s1", type: "rectangle", x: 0, y: 0, width: 160, height: 80, label: "App", strokeColor: "tangerine-600", backgroundColor: "blue-100" },
    { id: "s2", type: "rectangle", x: 300, y: 0, width: 160, height: 80, label: "Edge" },
    { id: "s3", type: "arrow", from: "s1", to: "s2", label: "https" },
    { id: "s4", type: "text", x: 0, y: 160, text: "Notes" },
  ],
});
scene = await call("get_scene");
assert.match(el("s1").stroke ?? el("s1").strokeColor, /^#[0-9a-f]{6}$/, "color name resolved");
await call("apply_style_preset", { ids: ["s2"], preset: "DMZ" });
await call("apply_style_preset", { ids: ["s3"], preset: "Critical" });
await call("recolor", { ids: ["s4"], color: "teal-600" });
let th = await call("apply_theme", { theme: "blueprint" });
assert.equal(th.background, "#0b3a75");
assert.ok(th.restyled >= 4);
const themed = await call("export", { path: path.join(work, "blueprint.excalidraw") });
const bp = JSON.parse(fs.readFileSync(themed.path ?? path.join(work, "blueprint.excalidraw"), "utf8"));
assert.equal(bp.appState.viewBackgroundColor, "#0b3a75", "canvas takes the theme background");
const bpText = bp.elements.find((e) => e.id === "s4");
assert.equal(bpText.fontFamily, 3, "text moved to Cascadia");
const bpBox = bp.elements.find((e) => e.id === "s1");
assert.match(bpBox.strokeColor, /^#[0-9a-f]{6}$/);
assert.notEqual(bpBox.strokeColor, "#e8f1ff", "custom colors survive a theme");
assert.equal(bpBox.roughness, 0);
await call("undo");
th = await call("apply_theme", { theme: "sketch" });
assert.ok(th.restyled >= 4);
await call("save_style_preset", { name: "Orange box", id: "s1" });
assert.ok((await call("list_themes")).presets.some((p) => p.title === "Orange box"));
await call("apply_style_preset", { ids: ["s4"], preset: "orange box" });
await call("save_theme", { name: "Smoke theme", category: "Smoke", background: "navy", ink: "#ffffff", roundness: "round" });
const stylesFile = path.join(userData, "styles.json");
await waitFor(() => fs.existsSync(stylesFile), "styles.json written");
const savedStyles = JSON.parse(fs.readFileSync(stylesFile, "utf8"));
assert.ok(savedStyles.presets.some((p) => p.title === "Orange box" && p.category === "My presets"), "preset persisted to the app's styles file");
assert.ok(savedStyles.themes.some((t) => t.id === "smoke-theme" && t.background === "#0b2e6f"), "theme persisted");
await call("new_drawing", { title: "Another drawing" });
const lists = await call("list_themes");
assert.ok(lists.presets.some((p) => p.title === "Orange box") && lists.themes.some((t) => t.title === "Smoke theme"), "saved styles are available in every drawing");
assert.ok(lists.presets.length >= 30 && lists.themes.length >= 15, "plenty of built-ins");
await call("apply_theme", { theme: "smoke theme" });
await call("delete_theme", { name: "Smoke theme" });
await call("delete_style_preset", { name: "Orange box" });
await assert.rejects(() => call("delete_style_preset", { name: "DMZ" }), /built in/);
assert.ok(!JSON.parse(fs.readFileSync(stylesFile, "utf8")).presets.some((p) => p.title === "Orange box"), "deleted preset removed from disk");
await assert.rejects(() => call("apply_theme", { theme: "nope" }), /unknown theme/);
await assert.rejects(() => call("recolor", { ids: ["s4"], color: "bluish" }), /palette name/);
await page.screenshot({ path: path.join(shots, "mcp-themes.png") });

step("MCP: review fixes (second diagram, legend, zone styling, zone colors, elbow, zone title)");
await call("new_drawing", { title: "Fixes" });
const d1 = await call("build_diagram", { nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b" }] });
const d2 = await call("build_diagram", { nodes: [{ id: "c" }, { id: "d" }], edges: [{ from: "c", to: "d", label: "x" }] });
assert.notDeepEqual(d1.edges, d2.edges, "second diagram gets its own edge ids");
const lg = await call("build_diagram", { nodes: [{ id: "p" }, { id: "q" }], edges: [{ from: "p", to: "q" }], legend: true });
assert.ok(lg.nodes.includes("p") && lg.warnings?.some((w) => /legend/.test(w)), "empty legend warns instead of failing the build");
await call("create_zone", { id: "zc", label: "Named", ids: ["p", "q"], color: "blue-600" });
scene = await call("get_scene");
assert.match(el("zc").stroke ?? el("zc").strokeColor, /^#[0-9a-f]{6}$/, "create_zone accepts color names");
const beforeInner = JSON.stringify(el("p"));
await call("apply_style_preset", { ids: ["zc"], preset: "DMZ" });
scene = await call("get_scene");
assert.equal(JSON.stringify(el("p")), beforeInner, "styling a zone leaves its contents alone");
await call("add_elements", { elements: [{ id: "fa", type: "arrow", x: 0, y: 600, points: [[0, 0], [120, 90]] }] });
await call("update_elements", { updates: [{ id: "fa", routing: "elbow" }] });
const rawFa = JSON.parse(fs.readFileSync((await call("save", { path: path.join(work, "fixes") })).path, "utf8")).elements.find((e) => e.id === "fa");
assert.ok(rawFa.points.every((pt, i, all) => i === 0 || pt[0] === all[i - 1][0] || pt[1] === all[i - 1][1]), "free elbow arrow is orthogonal");
await call("create_zone", { id: "zn", x: 600, y: 600, width: 200, height: 120 });
await call("update_elements", { updates: [{ id: "zn", label: "Late title" }] });
scene = await call("get_scene");
assert.ok(JSON.stringify(scene).includes("Late title"), "label added to a zone without a title");

step("MCP: build_diagram types (mind map, sequence, timeline, state, ERD) and auto_layout type");
await call("new_drawing", { title: "Types" });
const mm = await call("build_diagram", {
  type: "mindmap",
  title: "Plan",
  nodes: [{ id: "mc", label: "Launch" }, { id: "m1", label: "Marketing" }, { id: "m1a" }, { id: "m2", label: "Product" }, { id: "m2a" }, { id: "m3", label: "Support" }, { id: "m4", label: "Sales" }],
  edges: [{ from: "mc", to: "m1" }, { from: "m1", to: "m1a" }, { from: "mc", to: "m2" }, { from: "m2", to: "m2a" }, { from: "mc", to: "m3" }, { from: "mc", to: "m4" }],
});
assert.equal(mm.type, "mindmap", "build_diagram reports its type");
scene = await call("get_scene");
const mcX = el("mc").x + el("mc").width / 2;
const sides = ["m1", "m2", "m3", "m4"].map((id) => Math.sign(el(id).x + el(id).width / 2 - mcX));
assert.ok(sides.includes(1) && sides.includes(-1), "mind map branches on both sides of the centre");
assert.notEqual(el("m1").backgroundColor, el("m2").backgroundColor, "mind map branches get their own colours");
const mmSpec = await call("get_diagram_spec", { diagram: mm.diagram });
assert.equal(mmSpec.spec.type, "mindmap", "the stored spec keeps the type");
assert.equal(mmSpec.spec.algorithm, undefined, "the stored spec leaves out what the type filled in");
const seqd = await call("build_diagram", {
  type: "sequence",
  title: "Login",
  x: 0,
  y: 900,
  nodes: [{ id: "su", label: "User" }, { id: "sa", label: "App" }, { id: "sd", label: "DB" }],
  edges: [{ id: "sm1", from: "su", to: "sa", label: "login" }, { from: "sa", to: "sd", label: "query" }, { from: "sd", to: "sa", label: "row", reply: true }, { from: "sa", to: "su", label: "ok", reply: true }],
});
assert.equal(seqd.type, "sequence");
assert.equal(seqd.messages, 4, "sequence diagram draws one message per edge");
scene = await call("get_scene");
assert.ok(el("su").x < el("sa").x && el("sa").x < el("sd").x, "participants left to right in order");
const tl = await call("build_diagram", {
  type: "timeline",
  x: 1400,
  y: 0,
  nodes: [{ id: "t2", label: "Beta", data: { date: "2025-06" } }, { id: "t1", label: "Alpha", data: { date: "2025-02" } }, { id: "t3", label: "GA", data: { date: "2025-10" } }],
});
scene = await call("get_scene");
assert.ok(el("t1").x < el("t2").x && el("t2").x < el("t3").x, "timeline sorts events by date");
assert.ok(tl.nodes.length === 3);
await call("build_diagram", {
  type: "state",
  x: 1400,
  y: 600,
  nodes: [{ id: "s0", shape: "start" }, { id: "so", label: "Open" }, { id: "sc", label: "Closed" }, { id: "s9", shape: "end" }],
  edges: [{ from: "s0", to: "so" }, { from: "so", to: "so", label: "edit" }, { from: "so", to: "sc", label: "close" }, { from: "sc", to: "s9" }],
});
const er = await call("build_diagram", {
  type: "erd",
  x: 1400,
  y: 1200,
  nodes: [{ id: "eu", label: "users", fields: ["id PK", "email"] }, { id: "eo", label: "orders", fields: ["id PK", "user_id FK"] }],
  edges: [{ from: "eu", to: "eo", cardinality: "1-n" }],
});
scene = await call("get_scene");
const erArrow = scene.elements.find((e) => e.type === "arrow" && er.edges.includes(e.id));
assert.ok(erArrow && /crowfoot/.test(JSON.stringify(erArrow)), "ERD cardinality gives crow's-foot ends");
const lo = await call("auto_layout", { type: "hierarchy", ids: ["mc", "m1", "m1a", "m2", "m2a", "m3", "m4"] });
assert.ok(lo, "auto_layout takes a diagram type");
await call("zoom_to_fit");
await page.screenshot({ path: path.join(shots, "mcp-types.png") });

step("MCP: build_diagram feels (whiteboard paper + side captions, mounted gateway, hub zones, column sequence)");
await call("new_drawing", { title: "Feels" });
await call("build_diagram", {
  look: "whiteboard",
  title: "Feel check",
  nodes: [
    { id: "fw1", label: "web", subtitle: "site", icon: routerId, labelPosition: "right", zone: "fz" },
    { id: "fw2", label: "api", icon: routerId, labelPosition: "right", zone: "fz" },
    { id: "fgw", label: "gateway", mount: { zone: "fz", side: "top" } },
    { id: "fdb", label: "db", shape: "cylinder" },
  ],
  zones: [{ id: "fz", label: "Group" }],
  edges: [{ from: "fgw", to: "fw1" }, { from: "fw2", to: "fdb" }, { from: "fw1", to: "fdb", weight: "secondary" }],
});
const feel = await t((x) => {
  const els = x.api().getSceneElements().filter((e) => !e.isDeleted);
  const byId = (id) => els.find((e) => e.id === id);
  const zone = byId("fz");
  const gw = byId("fgw");
  return {
    paper: els.some((e) => e.type === "image" && e.customData?.mydrawPaper === "grid" && e.locked),
    card: els.some((e) => e.customData?.mydrawTitleCard),
    side: byId("fw1")?.customData?.mydrawCaptionSide?.side ?? null,
    gwMid: gw ? gw.y + gw.height / 2 : null,
    zoneTop: zone ? zone.y : null,
  };
});
assert.ok(feel.paper, "look whiteboard puts the diagram on locked grid paper");
assert.ok(feel.card, "look whiteboard draws a title card");
assert.equal(feel.side, "right", "labelPosition right stores the caption side");
assert.ok(feel.gwMid !== null && feel.zoneTop !== null && Math.abs(feel.gwMid - feel.zoneTop) < 4, "a mounted node sits on its zone's top edge");
const hub = await call("build_diagram", {
  type: "network",
  algorithm: "radial",
  x: 0,
  y: 900,
  nodes: [{ id: "hc", label: "core" }, ...["n", "e", "s", "w"].flatMap((z) => [{ id: `h${z}1`, label: `${z}1`, zone: `hz${z}` }, { id: `h${z}2`, label: `${z}2`, zone: `hz${z}` }])],
  zones: ["n", "e", "s", "w"].map((z) => ({ id: `hz${z}`, label: `Site ${z}` })),
  edges: ["n", "e", "s", "w"].flatMap((z) => [{ from: "hc", to: `h${z}1` }, { from: `h${z}1`, to: `h${z}2` }]),
});
assert.ok(hub.nodes.length === 9);
scene = await call("get_scene");
const hcx = el("hc").x + el("hc").width / 2;
const sideOfHub = ["n", "e", "s", "w"].map((z) => Math.sign(el(`h${z}1`).x + el(`h${z}1`).width / 2 - hcx));
assert.ok(sideOfHub.includes(1) && sideOfHub.includes(-1), "radial with zones puts sites on both sides of the hub");
const colSeq = await call("build_diagram", {
  type: "sequence",
  look: "sketch",
  lifelines: "column",
  x: 1600,
  y: 0,
  nodes: [{ id: "cu", label: "User", shape: "actor" }, { id: "ca", label: "App" }, { id: "cb", label: "Store" }],
  edges: [{ from: "cu", to: "ca", label: "send", note: "a=1\nb=2" }, { from: "ca", to: "cb", label: "save" }, { from: "cb", to: "ca", reply: true }],
});
assert.equal(colSeq.messages, 3);
const cols = await t((x) => {
  const els = x.api().getSceneElements().filter((e) => !e.isDeleted);
  const a = els.find((e) => e.id === "ca");
  return { tall: a ? a.height > 200 : false, brace: els.some((e) => e.type === "line" && e.customData?.mydrawNoteOf), actor: els.some((e) => e.id === "cu" && e.customData?.mydrawShape === "actor") };
});
assert.ok(cols.tall, "lifelines column draws a tall participant box");
assert.ok(cols.brace, "an edge note is drawn with a brace");
assert.ok(cols.actor, "shape actor draws a person head");
await call("zoom_to_fit");
await call("build_diagram", {
  look: "c4",
  x: 0,
  y: 2200,
  nodes: [{ id: "c4u", label: "Member", c4: "person" }, { id: "c4api", label: "Loans API", c4: "container", tech: "Kotlin", subtitle: "Loans and holds", zone: "c4s" }],
  zones: [{ id: "c4s", label: "Library", c4: "system" }],
  edges: [{ from: "c4u", to: "c4api", label: "Uses [HTTPS]" }],
});
await call("build_diagram", { look: "dark", title: "Dark check", x: 1600, y: 2200, nodes: [{ id: "dk1", label: "In" }, { id: "dk2", label: "Out" }], edges: [{ from: "dk1", to: "dk2", weight: "primary" }] });
const looks = await t((x) => {
  const els = x.api().getSceneElements().filter((e) => !e.isDeleted);
  const api = els.find((e) => e.id === "c4api");
  const apiText = els.filter((e) => e.type === "text" && (e.containerId === "c4api" || e.customData?.mydrawSubtitleOf === "c4api")).map((e) => e.text).join("\n");
  const zone = els.find((e) => e.id === "c4s");
  const zoneTitle = els.find((e) => e.type === "text" && /Library/.test(e.text));
  const dkText = els.find((e) => e.type === "text" && e.containerId === "dk1");
  const panel = els.find((e) => e.type === "image" && e.customData?.mydrawPaper === "dark");
  return { fill: api?.backgroundColor, apiText, textColor: els.find((e) => e.type === "text" && e.containerId === "c4api")?.strokeColor, zoneStyle: zone?.strokeStyle, zoneTitle: zoneTitle?.text, panel: !!panel, dkText: dkText?.strokeColor };
});
assert.equal(looks.fill, "#438dd5", "a c4 container gets the C4 container blue");
assert.match(looks.apiText, /\[Kotlin\]/, "tech shows as a [Kotlin] line");
assert.equal(looks.textColor, "#ffffff", "white text on a C4 box");
assert.match(looks.zoneTitle ?? "", /\[Software System\]/, "a c4 system boundary is labelled [Software System]");
assert.ok(looks.panel, "look dark draws a dark panel behind the diagram");
assert.equal(looks.dkText, "#e6edf3", "look dark uses light text");
await page.screenshot({ path: path.join(shots, "mcp-feels.png") });
await call("activate_drawing", { drawing: "Fixes" });

step("MCP: zone contents follow the zone; auto_layout moves the legend; edges clear zone titles");
scene = await call("get_scene");
const pBefore = el("p").x;
const zBefore = el("zc").x;
await call("update_elements", { updates: [{ id: "zc", dx: 200 }] });
await waitFor(async () => {
  scene = await call("get_scene");
  return Math.abs(el("p").x - (pBefore + 200)) < 1;
}, "zone contents follow the zone");
assert.ok(Math.abs(el("zc").x - (zBefore + 200)) < 1);
await call("undo");
await waitFor(async () => {
  scene = await call("get_scene");
  return Math.abs(el("p").x - pBefore) < 1 && Math.abs(el("zc").x - zBefore) < 1;
}, "one undo puts the zone and its contents back");

await call("new_drawing", { title: "Legend layout" });
await call("build_diagram", {
  nodes: [{ id: "k1", kind: "Web" }, { id: "k2", kind: "DB" }, { id: "k3", kind: "Web" }],
  edges: [{ from: "k1", to: "k2" }, { from: "k1", to: "k3" }],
  legend: true,
  direction: "right",
});
await call("auto_layout", { direction: "down" });
const legendFile = JSON.parse(fs.readFileSync((await call("save", { path: path.join(work, "legend-layout") })).path, "utf8"));
const legendEls = legendFile.elements.filter((e) => e.customData?.mydrawLegend && !e.isDeleted);
const nodeEls = legendFile.elements.filter((e) => ["k1", "k2", "k3"].includes(e.id));
assert.ok(legendEls.length > 0, "legend present");
{
  const lg = { x1: Math.min(...legendEls.map((e) => e.x)), y1: Math.min(...legendEls.map((e) => e.y)), x2: Math.max(...legendEls.map((e) => e.x + e.width)), y2: Math.max(...legendEls.map((e) => e.y + e.height)) };
  assert.ok(nodeEls.every((n) => n.x + n.width <= lg.x1 || n.x >= lg.x2 || n.y + n.height <= lg.y1 || n.y >= lg.y2), "legend stays clear of the laid-out diagram");
}
step("MCP: export WebP, scopes, frames, Mermaid, CSV, Markdown, HTML; copy to clipboard");
await call("new_drawing", { title: "Exports" });
await call("build_diagram", {
  zones: [
    { id: "dmz", label: "DMZ" },
    { id: "core", label: "Core" },
  ],
  nodes: [
    { id: "web", label: "Web | 1", zone: "dmz", kind: "Server", data: { ip: "10.0.0.5", hostname: "web-1", notes: "public, \"edge\"" }, link: "https://example.com/web" },
    { id: "db", label: "Database", shape: "ellipse", zone: "core", data: { ip: "10.0.1.9" } },
    { id: "fw", label: "Firewall", fill: "#ffc9c9" },
  ],
  edges: [
    { from: "fw", to: "web", label: "https" },
    { from: "web", to: "db", style: "dashed" },
  ],
  direction: "right",
});
await call("add_elements", {
  elements: [
    { type: "frame", id: "fa", x: -400, y: -300, width: 260, height: 180, name: "Prod", children: [] },
    { type: "rectangle", id: "fa1", x: -380, y: -260, width: 120, height: 60, label: "In Prod" },
    { type: "frame", id: "fb", x: -400, y: 300, width: 260, height: 180, name: "Staging", children: [] },
    { type: "rectangle", id: "fb1", x: -380, y: 340, width: 120, height: 60, label: "In Staging" },
  ],
});
await call("raw_update", { elements: [{ id: "fa1", frameId: "fa" }, { id: "fb1", frameId: "fb" }] });

const outDir = path.join(work, "exports");
fs.mkdirSync(outDir);
const pngWidth = (f) => fs.readFileSync(f).readUInt32BE(16);
const riff = (f) => {
  const b = fs.readFileSync(f);
  return { head: b.subarray(0, 4).toString("latin1"), webp: b.subarray(8, 12).toString("latin1"), b };
};

const webp = path.join(outDir, "all.webp");
await call("export", { path: webp });
assert.equal(riff(webp).head, "RIFF");
assert.equal(riff(webp).webp, "WEBP", "WebP magic");
const webpT = path.join(outDir, "transparent.webp");
await call("export", { path: webpT, background: false, quality: 0.8 });
const tb = riff(webpT).b;
assert.equal(tb.subarray(8, 12).toString("latin1"), "WEBP");
assert.ok(tb.includes("ALPH") || tb.includes("VP8L"), "transparent WebP carries alpha");

const pngAll = path.join(outDir, "all.png");
const pngFrame = path.join(outDir, "frame.png");
await call("export", { path: pngAll, scale: 1, padding: 0 });
await call("export", { path: pngFrame, scale: 1, scope: "frame", frame: "Staging" });
assert.deepEqual([...fs.readFileSync(pngFrame).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
assert.ok(pngWidth(pngFrame) < pngWidth(pngAll), "a frame export is smaller than the whole drawing");
assert.ok(pngWidth(pngFrame) <= 262, `frame PNG is the frame's size, got ${pngWidth(pngFrame)}`);
const noFrame = await callRaw("export", { path: path.join(outDir, "x.png"), scope: "frame", frame: "Nope" });
assert.ok(noFrame.isError && /no frame "Nope"/.test(noFrame.content[0].text), "unknown frame is reported");

const batchDir = path.join(outDir, "frames");
const batch = await call("export", { path: batchDir, scope: "frames", format: "png", scale: 1 });
assert.deepEqual(batch.files.map((f) => f.frame).sort(), ["Prod", "Staging"]);
for (const f of batch.files) assert.deepEqual([...fs.readFileSync(f.path).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], "frame PNG");
assert.deepEqual(fs.readdirSync(batchDir).sort(), ["Prod.png", "Staging.png"]);

const dark = path.join(outDir, "dark.svg");
await call("export", { path: dark, darkMode: true, background: false });
assert.ok(fs.readFileSync(dark, "utf8").includes("<svg"));

// Mermaid: text, and it reads back through our own parser (mermaid_to_scene).
const mmd = path.join(outDir, "diagram.mmd");
await call("export", { path: mmd });
const mermaidText = fs.readFileSync(mmd, "utf8");
assert.ok(/^flowchart (LR|TD)\n/.test(mermaidText), "Mermaid flowchart header");
assert.ok(mermaidText.includes("subgraph") && mermaidText.includes("-.->") && mermaidText.includes("Database"), "zones, dashed edge, labels");
await call("new_drawing", { title: "Round trip" });
await call("mermaid_to_scene", { mermaid: mermaidText });
const rt = await call("get_scene");
const labels = rt.elements.map((e) => e.label).filter(Boolean);
for (const l of ["Web | 1", "Database", "Firewall"]) assert.ok(labels.includes(l), `round trip keeps "${l}"`);
assert.equal(rt.elements.filter((e) => e.type === "zone").length, 2, "round trip keeps the zones");
assert.equal(rt.elements.filter((e) => e.type === "arrow").length, 2, "round trip keeps the edges");
await call("activate_drawing", { drawing: "Exports" });

const csv = path.join(outDir, "inventory.csv");
await call("export", { path: csv });
const csvLines = fs.readFileSync(csv, "utf8").split("\r\n");
assert.equal(csvLines[0], "name,kind,type,zone,ip,hostname,vlan,role,owner,url,notes", "CSV header");
assert.ok(csvLines.some((l) => l.startsWith("Web | 1,Server,rectangle,DMZ,") && l.includes("10.0.0.5") && l.includes("web-1") && l.includes("DMZ")), "CSV row for the web node");
assert.ok(csvLines.some((l) => l.startsWith("Database,") && l.includes("Core") && l.includes("10.0.1.9")), "CSV row for the database");
assert.ok(fs.readFileSync(csv, "utf8").includes('"public, ""edge"""'), "CSV quotes notes");
const md = path.join(outDir, "inventory.md");
await call("export", { path: md });
const mdLines = fs.readFileSync(md, "utf8").split("\n");
assert.equal(mdLines[0], "| Name | Kind | Type | Zone | Ip | Hostname | Vlan | Role | Owner | Url | Notes |", "Markdown table header");
assert.ok(mdLines.some((l) => l.includes("Web \\| 1") && l.includes("10.0.0.5")), "Markdown row, pipe escaped");

// Excalidraw library file: the drawing as one library item (images are left out), shareable with Excalidraw users.
const libFile = path.join(outDir, "diagram.excalidrawlib");
await call("export", { path: libFile });
const libJson = JSON.parse(fs.readFileSync(libFile, "utf8"));
assert.equal(libJson.type, "excalidrawlib", "library file type");
assert.equal(libJson.libraryItems.length, 1, "one library item");
assert.ok(libJson.libraryItems[0].elements.length >= 2, "the item holds the diagram's elements");
assert.ok(!libJson.libraryItems[0].elements.some((e) => e.type === "image"), "images are left out of libraries");

const html = path.join(outDir, "diagram.html");
await call("export", { path: html });
const htmlText = fs.readFileSync(html, "utf8");
assert.ok(htmlText.startsWith("<!doctype html>") && htmlText.includes("<svg") && htmlText.includes("Database"), "HTML embeds the SVG");
assert.ok(htmlText.includes("https://example.com/web"), "HTML keeps node links clickable");
assert.ok(htmlText.includes('addEventListener("wheel"'), "HTML has pan/zoom");
assert.ok(!/<script src|<link /i.test(htmlText), "HTML is self-contained");

// Selection scope + explicit format override of the path.
await call("select", { ids: ["web", "db"] });
const selCsv = path.join(outDir, "selection.txt");
await call("export", { path: selCsv, format: "csv", scope: "selection" });
const selRows = fs.readFileSync(selCsv, "utf8").trim().split("\r\n");
assert.equal(selRows.length, 3, "selection exports only the selected nodes");
assert.ok(!selRows.join("").includes("Firewall"));
await call("add_elements", { elements: [{ type: "rectangle", id: "bare", x: 900, y: 900, width: 50, height: 50 }] });
const emptySel = await callRaw("export", { path: path.join(outDir, "e.csv"), ids: ["bare"] });
assert.ok(emptySel.isError && /no nodes/.test(emptySel.content[0].text), "inventory without labelled nodes is refused");
assert.ok(!fs.existsSync(path.join(outDir, "e.csv")), "nothing is written on error");
await call("select", { ids: [] });

// PDF, PPTX, draw.io (Phase 6 part 2).
step("MCP: export PDF, PPTX and draw.io; frames become pages/slides");
const pdfPages = (f) => {
  const b = fs.readFileSync(f);
  assert.equal(b.subarray(0, 5).toString("latin1"), "%PDF-", `${f}: PDF magic`);
  return (b.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
};
const mediaBoxes = (f) => [...fs.readFileSync(f).toString("latin1").matchAll(/\/MediaBox\s*\[([^\]]*)\]/g)].map((m) => m[1].trim().split(/\s+/).map(Number));
const zipSlides = (f) => {
  const b = fs.readFileSync(f);
  assert.equal(b.subarray(0, 2).toString("latin1"), "PK", `${f}: zip magic`);
  return new Set(b.toString("latin1").match(/ppt\/slides\/slide\d+\.xml/g) ?? []).size;
};
const pdfAll = path.join(outDir, "all.pdf");
const pdfRes = await call("export", { path: pdfAll });
assert.equal(pdfPages(pdfAll), 1, "whole drawing = one PDF page");
assert.equal(pdfRes.pages, 1);
assert.ok(fs.readFileSync(pdfAll).length > 1000);
const pdfFrames = path.join(outDir, "frames.pdf");
const pf = await call("export", { path: pdfFrames, scope: "frames" });
assert.equal(pf.path, pdfFrames, "paged formats write one file for scope frames");
assert.equal(pdfPages(pdfFrames), 2, "one PDF page per frame");
const pdfA4 = path.join(outDir, "a4.pdf");
await call("export", { path: pdfA4, pageSize: "a4", darkMode: true });
const [a4Box] = mediaBoxes(pdfA4);
assert.ok(Math.abs(Math.max(a4Box[2], a4Box[3]) - 841.9) < 1.5 && Math.abs(Math.min(a4Box[2], a4Box[3]) - 595.3) < 1.5, `A4 page, got ${a4Box}`);
const pdfLetter = path.join(outDir, "letter.pdf");
await call("export", { path: pdfLetter, pageSize: "letter", actualSize: true, scope: "frame", frame: "Prod" });
assert.equal(pdfPages(pdfLetter), 1);
assert.deepEqual(mediaBoxes(pdfLetter)[0].slice(2).sort((a, b) => a - b), [612, 792], "Letter page");
const badPdf = await callRaw("export", { path: path.join(outDir, "bad.pdf"), actualSize: true });
assert.ok(badPdf.isError && /actualSize needs/.test(badPdf.content[0].text), "actualSize without a sheet size is refused");

const pptxAll = path.join(outDir, "all.pptx");
await call("export", { path: pptxAll, slideSize: "4:3" });
assert.equal(zipSlides(pptxAll), 1, "whole drawing = one slide");
assert.ok(fs.readFileSync(pptxAll).toString("latin1").includes("ppt/media/"), "slide carries the picture");
const pptxFrames = path.join(outDir, "frames.pptx");
const ppf = await call("export", { path: pptxFrames, scope: "frames" });
assert.equal(ppf.pages, 2);
assert.equal(zipSlides(pptxFrames), 2, "one slide per frame");

const drawioFile = path.join(outDir, "diagram.drawio");
const dr = await call("export", { path: drawioFile });
const drawioXml = fs.readFileSync(drawioFile, "utf8");
// Well-formed XML (throws otherwise); xmllint ships with macOS, not with Windows.
if (process.platform !== "win32") execFileSync("xmllint", ["--noout", drawioFile]);
assert.ok(drawioXml.includes("<mxfile") && drawioXml.includes("<mxGraphModel"), "draw.io mxfile");
assert.ok(/<object label="Web \| 1"[^>]* ip="10\.0\.0\.5"/.test(drawioXml), "node properties as <object> attributes");
assert.ok(drawioXml.includes("container=1") && drawioXml.includes("edge=\"1\""), "zones as containers, edges");
assert.equal(dr.pages, 1);
const drawioFrames = path.join(outDir, "frames.drawio");
await call("export", { path: drawioFrames, scope: "frames" });
assert.equal((fs.readFileSync(drawioFrames, "utf8").match(/<diagram /g) ?? []).length, 2, "one draw.io page per frame");
const exportsFile = (await call("save", { path: path.join(work, "exports-test.excalidraw") })).path;
// Autosave keeps rewriting that file while later steps edit the drawing; the CLI checks need it as it was.
const frozenDir = path.join(work, "frozen");
fs.mkdirSync(frozenDir, { recursive: true });
const exportsFrozen = path.join(frozenDir, "exports-test.excalidraw");
fs.copyFileSync(exportsFile, exportsFrozen);

// Clipboard (File > Copy As ...): text and image.
const clip = (fn) => app.evaluate(fn);
await t((x) => x.command({ type: "copyAs", format: "mermaid" }));
await waitFor(async () => (await clip(({ clipboard }) => clipboard.readText())).startsWith("flowchart"), "Mermaid on the clipboard");
await t((x) => x.command({ type: "copyAs", format: "svg" }));
await waitFor(async () => (await clip(({ clipboard }) => clipboard.readText())).includes("<svg"), "SVG on the clipboard");
await t((x) => x.command({ type: "copyAs", format: "png" }));
await waitFor(async () => clip(async ({ clipboard }) => (await clipboard.has("image/png")) === true), "PNG on the clipboard");

// The same from MCP: copy_to_clipboard puts the drawing on the system clipboard.
await clip(({ clipboard }) => clipboard.writeText("sentinel"));
const copiedMmd = await call("copy_to_clipboard", { format: "mermaid" });
assert.equal(copiedMmd.copied, "mermaid");
assert.ok((await clip(({ clipboard }) => clipboard.readText())).startsWith("flowchart"), "MCP copied Mermaid");
await call("copy_to_clipboard", { format: "svg" });
assert.ok((await clip(({ clipboard }) => clipboard.readText())).includes("<svg"), "MCP copied SVG");
await clip(({ clipboard }) => clipboard.writeText("sentinel"));
const copiedPng = await call("copy_to_clipboard", { format: "png", scale: 1 });
assert.ok(copiedPng.bytes > 500, "MCP copied a PNG");
assert.equal(await clip(async ({ clipboard }) => (await clipboard.has("image/png")) === true), true, "PNG on the clipboard from MCP");
assert.equal((await callRaw("copy_to_clipboard", { format: "pdf" })).isError, true, "only png, svg and mermaid can be copied");

// ---------- Phase 7: ease of use ----------
step("Phase 7: command palette (⇧⌘P) runs mydraw commands, themes and templates");
const MOD = "ControlOrMeta";
/** What the app calls the Option key on this system (shared/quickBindings.ts keyName). */
const OPTION = process.platform === "darwin" ? "Option" : "Alt";
await page.keyboard.press("Escape");
await page.keyboard.press(`${MOD}+Shift+P`);
await page.waitForSelector(".md-pal-input");
await page.fill(".md-pal-input", "export pdf");
assert.ok((await page.textContent(".md-pal-item.on")).includes("Export as PDF"), "best match is Export as PDF");
await page.keyboard.press("Enter");
await page.waitForSelector(".md-export-options .md-seg button.on:text-is('PDF')", { timeout: 10000 });
await page.keyboard.press("Escape");
await page.click(".md-modal-actions button:text-is('Close'), .md-modal-actions button:text-is('Cancel')").catch(() => {});
await page.waitForSelector(".md-export", { state: "detached", timeout: 5000 }).catch(() => {});
assert.equal(await page.$(".md-pal-input"), null, "palette closes after running a command");

await page.keyboard.press(`${MOD}+Shift+P`);
await page.fill(".md-pal-input", "theme blueprint");
const bgBefore = await t((x) => x.viewBackground());
await page.keyboard.press("Enter");
await waitFor(async () => (await t((x) => x.viewBackground())) !== bgBefore, "palette theme changes the background");

const countBefore = await t((x) => x.elementCount());
await page.keyboard.press(`${MOD}+Shift+P`);
await page.fill(".md-pal-input", "template 3-tier");
await page.keyboard.press("Enter");
await waitFor(async () => (await t((x) => x.elementCount())) > countBefore + 5, "palette template builds a diagram");

await page.keyboard.press(`${MOD}+Shift+P`);
await page.fill(".md-pal-input", "zzzzqqq");
assert.ok(await page.isVisible(".md-pal-empty"), "no-match message");
await page.keyboard.press("Escape");
assert.equal(await page.$(".md-pal-input"), null, "Escape closes the palette");

step("Phase 7: Excalidraw's own search, help and snap still work; ⌘K leaves link editing alone");
await page.waitForFunction(() => document.activeElement?.closest(".excalidraw"), null, { timeout: 5000 }); // focus returns to the drawing
await page.keyboard.press(`${MOD}+f`);
await page.waitForSelector(".layer-ui__search", { timeout: 5000 });
await page.keyboard.press("Escape");
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
const snapBefore = await t((x) => x.appStateValue("objectsSnapModeEnabled"));
await page.keyboard.press("Alt+KeyS");
await waitFor(async () => (await t((x) => x.appStateValue("objectsSnapModeEnabled"))) !== snapBefore, "Alt+S toggles object snapping");
await page.keyboard.press("Alt+KeyS");
await page.keyboard.press("?");
await page.waitForSelector(".HelpDialog", { timeout: 5000 });
// Both helps are reachable from each other: Excalidraw's has a button for ours, ours one for theirs.
await page.waitForSelector(".HelpDialog .md-help-link", { timeout: 5000 });
await page.click(".HelpDialog .md-help-link");
await page.waitForSelector(".md-help h2", { timeout: 5000 });
assert.equal(await page.getAttribute(".md-help .md-help-version", "data-md-version"), pkgVersion, "help shows the version");
await waitFor(async () => (await page.locator(".HelpDialog").count()) === 0, "Excalidraw's help closes when ours opens");
await page.click(".md-help .md-help-link");
await page.waitForSelector(".HelpDialog", { timeout: 5000 });
await waitFor(async () => (await page.locator(".md-help").count()) === 0, "our help closes when Excalidraw's opens");
await page.keyboard.press("Escape");

step("version shown in the menu; a newer release shows the update banner, Skip remembers it");
{
  const VISIBLE = '.md-drawing:not([style*="display: none"])';
  // Excalidraw's help dialog from the step above may still be open.
  await t((x) => x.api().updateScene({ appState: { openDialog: null } }));
  await waitFor(async () => !(await page.$(".HelpDialog")), "Excalidraw's help closes", 5000);
  await page.click(`${VISIBLE} [data-testid="main-menu-trigger"]`);
  await page.waitForSelector(`${VISIBLE} ${MENU} .md-menu-version`);
  assert.equal(await page.getAttribute(`${VISIBLE} ${MENU} .md-menu-version`, "data-md-version"), pkgVersion, "menu shows the version");
  await page.keyboard.press("Escape");
}
await t((x) => x.command({ type: "checkUpdates" }));
await page.waitForSelector('.md-update[data-update-state="available"]', { timeout: 10000 });
assert.match(await page.textContent(".md-update"), /mydraw 99\.0/);
await page.click(".md-update-skip");
await waitFor(async () => (await page.locator(".md-update").count()) === 0, "banner hides after Skip");
assert.equal((await getSettings()).updates.skipped, "99.0.0", "skipped version remembered");

step("Set up mydraw window: opens from the menu command; a dev build explains it can't install");
await t((x) => x.command({ type: "setup" }));
await page.waitForSelector(".md-setup .md-setup-dev", { timeout: 5000 });
// Windows has no Applications step (the installer places the app).
const setupSteps = process.platform === "win32" ? ["command", "claude"] : ["location", "command", "claude"];
for (const stepName of setupSteps) assert.ok(await page.$(`.md-setup-row[data-step="${stepName}"]`), `setup row ${stepName}`);
if (process.platform === "win32") assert.equal(await page.$('.md-setup-row[data-step="location"]'), null, "no Applications step on Windows");
else assert.equal(await page.getAttribute('.md-setup-row[data-step="location"]', "data-state"), "dev");
assert.equal(await page.$(".md-setup-btn[data-action]"), null, "no install buttons in a dev build");
await page.click(".md-setup-done");
await waitFor(async () => !(await page.$(".md-setup")), "setup window closes");
assert.equal((await getSettings()).setupShown, true, "closing it marks setup as shown");
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
// ⌘K opens the palette with nothing selected, but not with a selection (Excalidraw edits the link then).
await t((x) => x.selectType("rectangle"));
await page.keyboard.press(`${MOD}+k`);
await sleep(300);
assert.equal(await page.$(".md-pal-input"), null, "⌘K with a selection does not open the palette");
await page.keyboard.press("Escape");
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await t((x) => x.appStateValue("selectedElementIds")); // (selection stays; cleared next)
await page.keyboard.press("Escape");

step("Ask Claude box (⌥⌘J): runs claude with this app's MCP server, shows steps and the result; Tidy with a selection; Cancel; model setting");
{
  await call("new_drawing", { title: "Ask test" });
  await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
  await page.keyboard.press(`${MOD}+Alt+KeyJ`);
  await page.waitForSelector(".md-ask");
  assert.equal(await page.evaluate(() => window.mydraw.askAvailable()), true, "the (fake) claude command is found");
  await sleep(300);
  assert.equal(!!(await page.$(".md-ask-noclaude")), false, "no Claude Code notice when claude is there");
  assert.equal(await page.$eval(".md-ask-send", (b) => b.disabled), true, "Ask needs text");
  await page.selectOption(".md-ask-model", "haiku");
  await waitFor(async () => (await getSettings()).askClaude.model === "haiku", "model saved in settings");
  await page.fill(".md-ask-input", "add a box");
  await page.keyboard.press(`${MOD}+Enter`);
  await page.waitForSelector('.md-ask[data-ask-state="done"]', { timeout: 30000 });
  const log = JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8"));
  assert.equal(log.prompt, "add a box");
  assert.ok(log.args.includes("--model=haiku") && log.args.includes("--strict-mcp-config") && log.args.includes("--allowedTools=mcp__mydraw"), "claude arguments");
  assert.match(await page.textContent(".md-ask-steps"), /Adding shapes/);
  assert.match(await page.textContent(".md-ask-result"), /Added a box/);
  const scene = JSON.stringify(await call("get_scene", { drawing: "Ask test" }));
  assert.match(scene, /from Claude/, "the fake claude's MCP call reached this drawing");
  assert.ok(!log.args.some((a) => a.startsWith("--resume")), "the first request starts a conversation");
  assert.ok(!log.args.includes("--no-session-persistence"), "sessions are kept for follow-ups");
  assert.match(log.args.find((x) => x.startsWith("--append-system-prompt=")), /get_conventions/);

  // A follow-up continues the conversation (claude --resume) and shows the earlier turn.
  await page.fill(".md-ask-input", "and another one");
  await page.keyboard.press(`${MOD}+Enter`);
  await page.waitForSelector('.md-ask[data-ask-state="done"] .md-ask-thread', { timeout: 30000 });
  const follow = JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8"));
  assert.ok(follow.args.includes("--resume=0f8fad5b-d9cb-469f-a165-70867728950e"), "the follow-up resumes the session");
  assert.match(follow.args.find((x) => x.startsWith("--append-system-prompt=")), /continues the conversation/);
  assert.match(await page.textContent(".md-ask-thread"), /add a box/);
  await page.click(".md-ask-clear");
  assert.equal(await page.$(".md-ask-result"), null, "New conversation empties the log");

  // Ask me first: Claude's outline + questions as chips and style cards; Build sends the answers in the same session.
  await page.fill(".md-ask-input", "3-tier web app on AWS");
  await page.click(".md-ask-outline");
  await page.waitForSelector('.md-ask[data-ask-state="done"] .md-ask-brief', { timeout: 30000 });
  const planned = JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8"));
  const planPrompt = planned.args.find((x) => x.startsWith("--append-system-prompt="));
  assert.match(planPrompt, /ASK FIRST/);
  assert.match(planPrompt, /Conventions for AWS architecture/, "the AWS conventions are added for an AWS request");
  assert.match(await page.textContent(".md-ask-brief-outline"), /Web, API, database/, "the outline is shown");
  assert.equal(await page.$$eval('[data-brief-question="style"] .md-ask-brief-opt.card img', (imgs) => imgs.length), 3, "the style question shows picture cards");
  assert.equal(await page.$eval('[data-brief-question="style"] [aria-checked="true"]', (b) => b.dataset.briefOption), "showcase", "Claude's pick is preselected");
  await waitFor(() => page.$$eval('[data-brief-question="style"] img', (imgs) => imgs.every((i) => i.complete && i.naturalWidth > 0)), "style thumbnails load");
  await page.click('[data-brief-question="style"] [data-brief-option="whiteboard"]');
  await page.click('[data-brief-question="detail"] [data-brief-option="other"]');
  await page.fill(".md-ask-brief-other", "only the checkout path");
  await page.click(".md-ask-brief .md-ask-build");
  await page.waitForSelector('.md-ask[data-ask-state="done"] .md-ask-thread', { timeout: 30000 });
  const built = JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8"));
  assert.match(built.prompt, /^Answers: Style: Whiteboard \(whiteboard\); Detail: only the checkout path\./, "Build sends the chosen answers");
  assert.ok(built.args.some((a) => a.startsWith("--resume=")) && !/ASK FIRST/.test(built.args.find((x) => x.startsWith("--append-system-prompt="))), "Build acts in the same conversation");
  await page.click(".md-ask-clear");

  // A vague request for a new diagram asks first by itself (Preferences: Ask before drawing = When unclear);
  // when Claude has nothing to ask ([]), the panel builds straight on.
  await call("new_drawing", { title: "Ask brief" });
  await page.fill(".md-ask-input", "draw our app NOQUESTIONS");
  await page.keyboard.press(`${MOD}+Enter`);
  await waitFor(() => fs.existsSync(fakeClaudeLog) && JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8")).prompt === "Build it as outlined.", "no questions: the panel builds at once");
  await page.waitForSelector('.md-ask[data-ask-state="done"] .md-ask-thread', { timeout: 30000 });
  await page.click(".md-ask-clear");
  await call("activate_drawing", { drawing: "Ask test" });

  // Tidy with Claude: the recipe, with the drawing and the selection.
  await call("select", { drawing: "Ask test", ids: ["askbox"] });
  await page.click(".md-ask-tidy");
  await page.waitForSelector('.md-ask[data-ask-state="done"]', { timeout: 30000 });
  const tidy = JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8"));
  assert.match(tidy.prompt, /Tidy the mydraw drawing/);
  assert.match(tidy.prompt, /ids askbox/);
  assert.match(tidy.prompt, /do NOT run auto_layout/, "a selection keeps the arrangement");
  // Tidy keeps the arrangement by default; its menu's Re-layout lays the drawing out afresh.
  await call("select", { drawing: "Ask test", ids: [] });
  const lastPrompt = () => JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8")).prompt;
  await page.click(".md-ask-tidy");
  await waitFor(async () => !/ids askbox/.test(lastPrompt()), "Tidy on the whole drawing ran", 30000);
  await page.waitForSelector('.md-ask[data-ask-state="done"]', { timeout: 30000 });
  assert.match(lastPrompt(), /do NOT run auto_layout/, "Tidy keeps the arrangement");
  await page.click(".md-ask-tidy-more");
  await page.click(".md-ask-relayout");
  await waitFor(async () => !/do NOT run auto_layout/.test(lastPrompt()), "Re-layout lays out afresh", 30000);
  await page.waitForSelector('.md-ask[data-ask-state="done"]', { timeout: 30000 });

  // Cancel stops a run; closing the box doesn't.
  await page.fill(".md-ask-input", "SLOW please");
  await page.click(".md-ask-send");
  await waitFor(async () => (await page.locator(".md-ask-steps li").count()) > 0, "first step shown");
  await page.click(".md-ask-cancel");
  await page.waitForSelector('.md-ask[data-ask-state="cancelled"]', { timeout: 10000 });

  // Polish: the design recipe, restyling only.
  await page.click(".md-ask-polish");
  await page.waitForSelector('.md-ask[data-ask-state="done"]', { timeout: 30000 });
  const polish = JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8"));
  assert.match(polish.prompt, /Polish the look of the mydraw drawing/);
  assert.match(polish.prompt, /Design guide/);
  assert.match(polish.args.find((x) => x.startsWith("--append-system-prompt=")), /Design guide/, "every run carries the design guide");

  // Propose as draft (item 31): the run works in a new draft tab; the drawing stays as it was.
  await page.click(".md-ask-clear");
  const askBefore = JSON.stringify((await call("get_scene", { drawing: "Ask test" })).elements.map((e) => e.id).sort());
  const askParent = (await call("get_scene", { drawing: "Ask test" })).drawing.id;
  await page.check(".md-ask-draft input");
  await page.fill(".md-ask-input", "add a box DRAFTBOX");
  await page.click(".md-ask-send");
  await page.waitForSelector('.md-ask[data-ask-state="done"]', { timeout: 30000 });
  const drafted = JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8"));
  assert.match(drafted.args.find((x) => x.startsWith("--append-system-prompt=")), /PROPOSE AS DRAFT/, "the run is told to work in the draft");
  assert.match(drafted.args.find((x) => x.startsWith("--disallowedTools=")), /apply_draft/, "...and may not apply it");
  const askDraftTab = await t((x) => x.state().activeId);
  assert.notEqual(askDraftTab, askParent, "a draft tab is opened for the run");
  assert.equal(JSON.stringify((await call("get_scene", { drawing: askParent })).elements.map((e) => e.id).sort()), askBefore, "the drawing is unchanged");
  assert.match(drafted.args.find((x) => x.startsWith("--append-system-prompt=")), new RegExp(`drawing: "${askDraftTab}"`), "...on the draft tab");
  assert.ok((await call("diff_draft", { drawing: askDraftTab })).added.some((e) => e.id === "askdraftbox"), "Claude's box is in the draft");
  assert.equal(await page.$eval(".md-ask-draft input", (i) => i.disabled), true, "Propose as draft is off inside a draft");
  await call("discard_draft", { drawing: askDraftTab });
  await waitFor(async () => (await t((x) => x.state().activeId)) === askParent, "back on the drawing after discarding");
  await page.uncheck(".md-ask-draft input");
  await page.click(".md-find-close");
  await waitFor(async () => !(await page.$(".md-ask")), "box closes");

  // The tab bar's Ask Claude button opens the box under itself and closes it again; a dot shows while Claude works.
  await page.click(".md-ask-btn");
  await page.waitForSelector(".md-ask.md-ask-drop");
  const btn = await page.$eval(".md-ask-btn", (e) => e.getBoundingClientRect().toJSON());
  const box = await page.$eval(".md-ask", (e) => e.getBoundingClientRect().toJSON());
  assert.ok(box.top >= btn.bottom && box.top - btn.bottom < 20, `box hangs under the button (${box.top} vs ${btn.bottom})`);
  assert.ok(Math.abs(box.right - btn.right) < 2, "box is right-aligned with the button");
  await page.fill(".md-ask-input", "SLOW again");
  await page.click(".md-ask-send");
  await page.waitForSelector(".md-ask-btn.busy .md-ask-btn-dot");
  await page.click(".md-ask-cancel");
  await page.waitForSelector('.md-ask[data-ask-state="cancelled"]', { timeout: 10000 });
  assert.equal(await page.$(".md-ask-btn.busy"), null, "no busy dot after the run");
  await page.click(".md-ask-btn");
  await waitFor(async () => !(await page.$(".md-ask")), "the button closes the box");

  // Show what Claude is changing: MCP changes flash; Ask steps select what they changed.
  await call("new_drawing", { title: "Activity test" });
  await call("add_elements", { elements: [{ type: "rectangle", id: "act1", x: 0, y: 400, width: 120, height: 60, label: "one" }, { type: "ellipse", id: "act2", x: 300, y: 400, width: 80, height: 80 }] });
  await page.waitForSelector('.md-agent-flashes[data-method="add_elements"]', { timeout: 3000 });
  assert.deepEqual(await page.$eval('.md-agent-flashes[data-method="add_elements"]', (e) => e.dataset.ids.split(" ").sort()), ["act1", "act2"], "the touched ids flash, the label counted as its shape");
  assert.equal(await page.locator('.md-agent-flashes[data-method="add_elements"] .md-agent-flash').count(), 2, "one outline per unit");
  assert.equal(await page.$eval(".md-agent-flash", (e) => getComputedStyle(e).pointerEvents), "none", "the flash never takes clicks");
  assert.deepEqual(await page.$$eval('.md-agent-flashes[data-method="add_elements"] .md-agent-flash', (els) => els.map((e) => e.dataset.kind)), ["added", "added"], "new elements flash as added");
  await waitFor(async () => !(await page.$(".md-agent-flash")), "the flash fades", 4000);
  const flashKinds = async (method) => {
    await page.waitForSelector(`.md-agent-flash[data-kind]`, { timeout: 3000 });
    return page.$$eval(`.md-agent-flashes[data-method="${method}"] .md-agent-flash, .md-agent-trace[data-method="${method}"]`, (els) => els.map((e) => `${e.classList.contains("md-agent-trace") ? "trace" : "box"}:${e.dataset.kind}`).sort());
  };
  const flashGone = () => waitFor(async () => !(await page.$(".md-agent-flash")), "the flash fades", 4000);
  await call("update_elements", { updates: [{ id: "act1", label: "one!" }] });
  assert.deepEqual(await flashKinds("update_elements"), ["box:changed"], "a label edit flashes its shape as changed");
  await flashGone();
  await call("connect", { from: "act1", to: "act2" });
  assert.deepEqual(await flashKinds("connect"), ["box:changed", "box:changed", "trace:added"], "a new arrow is traced along its path; its ends changed (bindings)");
  await flashGone();
  await call("delete_elements", { ids: ["act2"] });
  const del = await flashKinds("delete_elements");
  assert.ok(del.includes("box:deleted"), `a deletion shows where it was (${del})`);
  await flashGone();
  // How long highlights stay: "until click" keeps them until a click on the drawing (or Esc).
  await page.evaluate(() => window.mydraw.updateSettings({ askClaude: { highlight: "sticky" } }));
  await waitFor(async () => (await getSettings()).askClaude.highlight === "sticky", "sticky highlights");
  await call("update_elements", { updates: [{ id: "act1", strokeWidth: 4 }] });
  await page.waitForSelector('.md-agent-flashes[data-method="update_elements"]');
  await sleep(2500);
  assert.ok(await page.$('.md-agent-flashes[data-method="update_elements"]'), "a sticky highlight stays");
  assert.equal(await page.$eval(".md-agent-box", (e) => getComputedStyle(e).opacity), "1", "and doesn't fade");
  await page.click(".md-drawing:not([style*='none']) canvas.interactive", { position: { x: 40, y: 500 } });
  await waitFor(async () => !(await page.$(".md-agent-flash")), "a click on the drawing clears it", 2000);
  await page.evaluate(() => window.mydraw.updateSettings({ askClaude: { highlight: "long" } }));
  await waitFor(async () => (await getSettings()).askClaude.highlight === "long", "long highlights");
  await call("update_elements", { updates: [{ id: "act1", strokeWidth: 2 }] });
  await page.waitForSelector(".md-agent-box");
  assert.equal(await page.$eval(".md-agent-box", (e) => e.style.getPropertyValue("--md-agent-fade-at")), "9400ms", "long = fades out after 10 s");
  await page.keyboard.press("Escape");
  await waitFor(async () => !(await page.$(".md-agent-flash")), "Esc clears it", 2000);
  await page.evaluate(() => window.mydraw.updateSettings({ askClaude: { highlight: "short" } }));
  await waitFor(async () => (await getSettings()).askClaude.highlight === "short", "short again");
  // Many changes at once = one outline around the area, with counts.
  await call("add_elements", { elements: Array.from({ length: 45 }, (_, i) => ({ type: "rectangle", id: `many${i}`, x: (i % 9) * 60, y: 600 + Math.floor(i / 9) * 60, width: 40, height: 40 })) });
  await page.waitForSelector('.md-agent-box[data-kind="area"] .md-agent-area-label');
  assert.equal(await page.locator(".md-agent-box").count(), 1, "one outline for 45 new shapes");
  assert.match(await page.textContent(".md-agent-area-label"), /45 added/);
  await flashGone();
  // A tab changed while not shown gets a dot; showing it plays the changes once.
  await call("add_elements", { drawing: "Ask test", elements: [{ type: "ellipse", id: "offtab", x: 600, y: 400, width: 60, height: 60 }] });
  await page.waitForSelector(".md-tab-agent-dot");
  assert.equal(await page.locator(".md-tab-agent-dot").count(), 1, "only the changed tab gets a dot");
  await call("activate_drawing", { drawing: "Ask test" });
  await page.waitForSelector('.md-agent-flashes[data-method="replay"][data-ids~="offtab"]', { timeout: 4000 });
  assert.equal(await page.$(".md-tab-agent-dot"), null, "the dot goes once the tab is shown");
  await flashGone();
  await call("activate_drawing", { drawing: "Activity test" });
  // Follow: the view moves to the change once commands pause, but not while the user holds the mouse.
  await page.evaluate(() => window.mydraw.updateSettings({ askClaude: { follow: true } }));
  await waitFor(async () => (await getSettings()).askClaude.follow === true, "follow on");
  const inView = (id) => t((x, id) => {
    const api = x.api();
    const st = api.getAppState();
    const e = api.getSceneElements().find((m) => m.id === id);
    const z = st.zoom.value;
    return !!e && e.x >= -st.scrollX && e.y >= -st.scrollY && e.x + e.width <= -st.scrollX + st.width / z && e.y + e.height <= -st.scrollY + st.height / z;
  }, id);
  await call("add_elements", { elements: [{ type: "rectangle", id: "far1", x: 6000, y: 5000, width: 100, height: 60 }] });
  await waitFor(() => inView("far1"), "Follow brings a far change into view", 4000);
  const canvasBox = await page.$eval(".md-drawing:not([style*='none']) canvas.interactive", (c) => c.getBoundingClientRect().toJSON());
  await page.mouse.move(canvasBox.x + canvasBox.width - 220, canvasBox.y + canvasBox.height / 2);
  await page.mouse.down();
  await call("add_elements", { elements: [{ type: "rectangle", id: "far2", x: -6000, y: -5000, width: 100, height: 60 }] });
  await sleep(1200);
  assert.equal(await inView("far2"), false, "Follow waits while the mouse is down");
  await page.mouse.up();
  await waitFor(() => inView("far2"), "Follow catches up once the mouse is up", 4000);
  // Follow lives in Preferences (the Ask box no longer has the switch).
  await page.evaluate(() => window.mydraw.updateSettings({ askClaude: { follow: false } }));
  await waitFor(async () => (await getSettings()).askClaude.follow === false, "Follow off");
  await flashGone();
  await call("get_scene", {});
  await sleep(300);
  assert.equal(await page.$(".md-agent-flash"), null, "reading the drawing doesn't flash");
  // The user's own template / import (through the same executor) doesn't flash as Claude.
  await page.evaluate(() => window.mydraw.importDiagram({ format: "mermaid", text: "flowchart LR\n  Q1[Quiet] --> Q2[Also]" }));
  await sleep(300);
  assert.equal(await page.$(".md-agent-flash"), null, "a user import is quiet");
  // An Ask step links to what it changed.
  await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
  await page.keyboard.press(`${MOD}+Alt+KeyJ`);
  await page.waitForSelector(".md-ask");
  await page.fill(".md-ask-input", "add a box");
  await page.keyboard.press(`${MOD}+Enter`);
  await page.waitForSelector('.md-ask[data-ask-state="done"]', { timeout: 30000 });
  await page.waitForSelector('.md-ask-steps li.has-ids[data-step-ids="askbox"]');
  await page.evaluate(() => window.__mydrawTest.api().updateScene({ appState: { selectedElementIds: {} } }));
  await page.click('.md-ask-steps li.has-ids[data-step-ids="askbox"]');
  await waitFor(async () => (await t((x) => x.appStateValue("selectedElementIds")))?.askbox, "an Ask step click selects what it changed");
  await page.click(".md-ask-clear");
  await page.click(".md-ask-btn");
  await waitFor(async () => !(await page.$(".md-ask")), "box closes");
  // Setting off: no flash.
  await page.evaluate(() => window.mydraw.updateSettings({ askClaude: { showActivity: false } }));
  await waitFor(async () => (await getSettings()).askClaude.showActivity === false, "setting saved");
  await call("update_elements", { updates: [{ id: "act1", backgroundColor: "#ffc9c9" }] });
  await sleep(400);
  assert.equal(await page.$(".md-agent-flash"), null, "showActivity off = no flash");
  await page.evaluate(() => window.mydraw.updateSettings({ askClaude: { showActivity: true } }));
  await waitFor(async () => (await getSettings()).askClaude.showActivity === true, "setting back on");

  // build_diagram's default look (polished) colours nodes by role and adds soft shadows; professional stays plain.
  await call("new_drawing", { title: "Polished look" });
  await call("build_diagram", { nodes: [{ id: "pl_web", label: "web-1" }, { id: "pl_db", label: "Postgres", shape: "rectangle" }, { id: "pl_x", label: "Stripe API", role: "external" }], edges: [{ from: "pl_web", to: "pl_db" }, { from: "pl_web", to: "pl_x" }], legend: true });
  const api = await page.evaluate(() => window.__mydrawTest.api().getSceneElements().filter((e) => e.id.startsWith("pl_")).map((e) => ({ id: e.id, bg: e.backgroundColor, stroke: e.strokeColor, sw: e.strokeWidth, shadow: e.customData?.mydrawShadow ?? null, role: e.customData?.mydrawRole, dash: e.strokeStyle })));
  const db = api.find((e) => e.id === "pl_db");
  assert.equal(db.role, "data");
  assert.notEqual(db.bg, "#ffffff", "data node gets a tinted fill");
  assert.ok(db.shadow, "polished nodes get a shadow");
  assert.equal(db.sw, 2);
  assert.equal(api.find((e) => e.id === "pl_x").dash, "dashed", "external nodes get a dashed border");
  assert.notEqual(api.find((e) => e.id === "pl_web").bg, db.bg, "different roles, different fills");
  await call("build_diagram", {
    title: "Shop",
    subtitle: "polished look",
    nodes: [{ id: "pl_users", label: "Users", shape: "actor" }, { id: "pl_lb", label: "Load balancer", emphasis: "primary" }, { id: "pl_app", label: "App", zone: "pl_z" }, { id: "pl_q", label: "Kafka", shape: "queue", zone: "pl_z" }, { id: "pl_cache", label: "Redis", shape: "cylinder", zone: "pl_z" }, { id: "pl_mon", label: "Grafana" }],
    zones: [{ id: "pl_z", label: "VPC" }],
    edges: [{ from: "pl_users", to: "pl_lb", weight: "primary" }, { from: "pl_lb", to: "pl_app", weight: "primary" }, { from: "pl_app", to: "pl_q", kind: "Async" }, { from: "pl_app", to: "pl_cache", kind: "Data" }, { from: "pl_mon", to: "pl_app", kind: "Monitoring", weight: "secondary" }],
    legend: true,
  });
  await call("zoom_to_fit", { drawing: "Polished look" });
  await page.screenshot({ path: path.join(shots, "polished-look.png") });
  // Many tabs scroll inside the tab strip; the buttons on the right stay fully on screen.
  for (const sel of [".md-ask-btn", ".md-style-switch", ".md-tabbar-btn:not(.md-ask-btn)"]) {
    const r = await page.$eval(sel, (e) => e.getBoundingClientRect().toJSON());
    assert.ok(r.right <= (await page.evaluate(() => window.innerWidth)) + 0.5 && r.width > 20, `${sel} fully visible with many tabs`);
  }
  await call("build_diagram", { look: "professional", nodes: [{ id: "pp_db", label: "Postgres" }] });
  const plain = await page.evaluate(() => window.__mydrawTest.api().getSceneElements().find((e) => e.id === "pp_db"));
  assert.equal(plain.backgroundColor, "#ffffff", "professional stays white");
  assert.ok(!plain.customData?.mydrawShadow, "professional has no shadow");
}

step("Document this diagram (item 16): export format doc (.md + .svg), read-only Document run in the Ask box, Save beside the drawing");
{
  await call("new_drawing", { title: "Doc test" });
  await call("build_diagram", {
    nodes: [
      { id: "dc_lb", label: "Edge LB", data: { ip: "10.0.0.1" } },
      { id: "dc_web", label: "Web 1", zone: "dc_z", data: { ip: "10.0.1.5" } },
      { id: "dc_db", label: "Orders DB", zone: "dc_z", shape: "cylinder" },
    ],
    zones: [{ id: "dc_z", label: "App VPC" }],
    edges: [{ from: "dc_lb", to: "dc_web", label: "https", kind: "Traffic", step: 1 }, { from: "dc_web", to: "dc_db", kind: "Data", step: 2 }],
    steps: ["Users reach the LB", "Web reads orders"],
  });
  const docMd = path.join(work, "doc-export.md");
  const exported = await call("export", { format: "doc", path: docMd });
  assert.equal(exported.path, docMd);
  assert.equal(exported.image, path.join(work, "doc-export.svg"), "the picture goes beside the document");
  const md = fs.readFileSync(docMd, "utf8");
  assert.ok(md.includes("](doc-export.svg)"), "the document links the SVG by file name");
  assert.ok(fs.readFileSync(exported.image, "utf8").includes("<svg"), "the SVG is written");
  for (const want of ["# Doc test", "## Zones", "### App VPC", "Orders DB", "Edge LB", "10.0.1.5", "## Connections", "### Traffic", "**1.** Edge LB → Web 1: https", "## Steps", "2. Web reads orders"]) assert.ok(md.includes(want), `doc export has ${want}`);
  assert.ok(!md.includes("## Open questions"), "the template has no Claude-only sections");
  await assert.rejects(call("export", { format: "doc", path: path.join(work, "x.md"), scope: "frames" }), /one document/, "doc is one picture");
  await call("new_drawing", { title: "Doc empty" });
  await assert.rejects(call("export", { format: "doc", path: path.join(work, "empty-doc.md") }), /nothing to export|no nodes/, "no nodes, no document");
  await call("activate_drawing", { drawing: "Doc test" });

  // A saved drawing: the Ask box's Document run reads only, then Save writes <drawing>.md + .svg beside it.
  const docDrawing = (await call("save", { drawing: "Doc test", path: path.join(work, "doc-test.excalidraw") })).path;
  const versions = () => page.evaluate(() => Object.fromEntries(window.__mydrawTest.api().getSceneElements().map((e) => [e.id, e.version])));
  const before = await versions();
  await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
  await page.keyboard.press(`${MOD}+Alt+KeyJ`);
  await page.waitForSelector(".md-ask");
  if (await page.$(".md-ask-clear")) await page.click(".md-ask-clear");
  await page.click(".md-ask-document");
  await page.waitForSelector('.md-ask[data-ask-state="done"] .md-ask-doc-preview', { timeout: 30000 });
  const docRun = JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8"));
  assert.match(docRun.prompt, /Document the mydraw drawing/);
  const allowed = docRun.args.find((a) => a.startsWith("--allowedTools="));
  assert.ok(allowed.includes("mcp__mydraw__get_scene") && !allowed.includes("add_elements") && allowed !== "--allowedTools=mcp__mydraw", "a document run allows read tools only");
  assert.equal(JSON.parse(docRun.args.find((a) => a.startsWith("--mcp-config=")).slice("--mcp-config=".length)).mcpServers.mydraw.env.MYDRAW_READ_ONLY, "1", "its MCP server runs read-only");
  assert.match(docRun.writeRefused ?? "", /read-only/, "the MCP server refused a change during the document run");
  assert.match(await page.textContent(".md-ask-doc-preview"), /## Single points of failure/, "the preview shows Claude's Markdown");
  assert.deepEqual(await versions(), before, "the document run changed nothing (no element version moved)");
  assert.equal(await page.$(".md-agent-flash"), null, "nothing to highlight: Claude changed nothing");
  await page.click(".md-ask-doc-save");
  await page.waitForSelector(".md-ask-doc-saved");
  const besideMd = path.join(work, "doc-test.md");
  const saved = fs.readFileSync(besideMd, "utf8");
  assert.ok(saved.includes("](doc-test.svg)") && fs.existsSync(path.join(work, "doc-test.svg")), "saved beside the drawing with its picture");
  assert.ok(saved.includes("## Single points of failure\n\n- Orders DB is the only database."), "Claude's prose is in the document");
  assert.ok(saved.includes("A three-node web shop.") && saved.includes("| Orders DB |"), "prose and inventory table together");
  await page.click(".md-ask-doc-reveal");
  assert.deepEqual(await versions(), before, "saving the document changed nothing either");
  await page.click(".md-ask-clear");
  await page.click(".md-find-close");
  assert.equal(docDrawing, path.join(work, "doc-test.excalidraw"));
}

step("Phase 7: find & replace (⌥⌘F): counts, replace all in one undo step, selection scope, select matches");
await call("new_drawing", { title: "Find test" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "f1", x: 0, y: 0, width: 160, height: 80, label: "web-1 Web server" },
    { type: "ellipse", id: "f2", x: 300, y: 0, width: 160, height: 90, label: "DB" },
    { type: "text", id: "f3", x: 0, y: 200, text: "WEB notes: web only, website" },
    { type: "arrow", id: "f4", from: "f1", to: "f2", label: "web traffic" },
  ],
});
// Labels wrap inside their shape; compare with line breaks as spaces.
const texts = async () => JSON.stringify(await call("get_scene")).replace(/\\n/g, " ");
await page.waitForFunction(() => document.activeElement !== null);
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Alt+KeyF`);
await page.waitForSelector(".md-find");
await page.fill('.md-find input[placeholder="Find"]', "web");
await waitFor(async () => (await page.textContent(".md-find-count")).trim() === "6 in 3", "case-insensitive count: 6 matches in 3 texts");
await page.check('.md-find-opts label:has-text("Match case") input');
await waitFor(async () => (await page.textContent(".md-find-count")).trim() === "4 in 3", "match case count");
await page.uncheck('.md-find-opts label:has-text("Match case") input');
await page.check('.md-find-opts label:has-text("Whole word") input');
await waitFor(async () => (await page.textContent(".md-find-count")).trim() === "5 in 3", "whole word count");
await page.uncheck('.md-find-opts label:has-text("Whole word") input');

await page.fill('.md-find input[placeholder="Replace with"]', "app");
await page.click('.md-find-btn:text-is("Replace all")');
await waitFor(async () => !(await texts()).toLowerCase().includes("web"), "every web replaced");
let after = await texts();
assert.ok(after.includes("app-1 app server"), "label replaced keeping its case-insensitive match: " + after.slice(0, 300));
assert.ok(after.includes("app notes: app only, appsite"), "standalone text replaced");
assert.ok(after.includes("app traffic"), "arrow label replaced");
await call("undo");
await waitFor(async () => (await texts()).includes("web-1 Web server") && (await texts()).includes("WEB notes: web only, website"), "one undo restores everything");

// Selection scope: only the selected shape's label changes.
await page.fill('.md-find input[placeholder="Find"]', "web");
await call("select", { ids: ["f1"] });
await page.click('.md-find .md-seg button:text-is("Selection")');
await waitFor(async () => (await page.textContent(".md-find-count")).trim() === "2 in 1", "selection count");
await page.click('.md-find-btn:text-is("Replace all")');
await waitFor(async () => (await texts()).includes("app-1 app server"), "selection replaced");
assert.ok((await texts()).includes("WEB notes: web only, website"), "outside the selection untouched");
await call("undo");

// Step through the matches and replace one at a time (each Replace is its own undo step).
await page.click('.md-find .md-seg button:text-is("Drawing")');
await waitFor(async () => (await page.textContent(".md-find-count")).trim() === "6 in 3", "drawing scope count");
await page.click('.md-find button[aria-label="Next match"]');
await waitFor(async () => (await page.textContent(".md-find-count")).trim() === "1 of 6", "first match shown");
await waitFor(async () => (await t((x) => x.selectedCount())) === 1, "stepping selects the match's shape");
await page.click('.md-find button[aria-label="Next match"]');
await waitFor(async () => (await page.textContent(".md-find-count")).trim() === "2 of 6", "second match shown");
await page.click('.md-find button[aria-label="Previous match"]');
await page.click('.md-find-btn:text-is("Replace")');
const countOf = async (w) => ((await texts()).toLowerCase().match(new RegExp(w, "g")) ?? []).length;
await waitFor(async () => (await countOf("app")) === 1 && (await countOf("web")) === 5, "exactly one match replaced");
await waitFor(async () => (await page.textContent(".md-find-count")).trim() === "1 of 5", "moved on to the next match");
await call("undo");
await waitFor(async () => (await texts()).includes("web-1 Web server"), "Replace is one undo step");

// Select matches selects the owning shapes.
await page.fill('.md-find input[placeholder="Find"]', "web");
await page.click('.md-find-btn:text-is("Select matches")');
await waitFor(async () => (await t((x) => x.selectedCount())) >= 3, "matching shapes selected");
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-find")), "Escape closes the find bar");

step("Phase 7: palette jumps to an element by its text");
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Shift+P`);
await page.fill(".md-pal-input", "go to db");
assert.ok((await page.textContent(".md-pal-item.on")).includes("Go to: DB"));
await page.keyboard.press("Enter");
await waitFor(async () => (await t((x) => x.selectedCount())) === 1, "element selected by palette");

step("Phase 7: pages panel (⌥⌘P) adds, renames, reorders and zooms to pages; exports follow the order");
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Alt+KeyP`);
await page.waitForSelector(".md-pages");
assert.ok(await page.isVisible(".md-pages-empty"), "empty hint without frames");
await page.click('.md-pages button[aria-label="Add page"]');
await page.click('.md-pages button[aria-label="Add page"]');
await waitFor(async () => (await t((x) => x.frameNames())).join() === "Page 1,Page 2", "two pages added");
await waitFor(async () => (await page.locator(".md-page").count()) === 2, "two rows listed");
await page.dblclick('.md-page-name:text-is("Page 1")');
await page.fill(".md-page-edit", "Intro");
await page.keyboard.press("Enter");
await waitFor(async () => (await t((x) => x.frameNames())).join() === "Intro,Page 2", "page renamed");
await page.hover('.md-page:has-text("Intro")');
await page.click('.md-page:has-text("Intro") button[aria-label="Move Intro down"]');
await waitFor(async () => (await t((x) => x.frameNames())).join() === "Page 2,Intro", "page moved down");
await call("undo"); // moving a page is one undo step
await waitFor(async () => (await t((x) => x.frameNames())).join() === "Intro,Page 2", "reorder undone in one step");
await call("redo");
await waitFor(async () => (await t((x) => x.frameNames())).join() === "Page 2,Intro", "reorder redone");
// Empty pages are skipped by paged exports, so put a shape in each.
const pageFrames = (await call("get_scene")).elements.filter((e) => e.type === "frame");
assert.equal(pageFrames.length, 2);
await call("add_elements", { elements: pageFrames.map((f, i) => ({ type: "rectangle", id: `pg${i}`, x: f.x + 60, y: f.y + 60, width: 120, height: 60, label: `P${i}` })) });
await call("raw_update", { elements: pageFrames.map((f, i) => ({ id: `pg${i}`, frameId: f.id })) });
const pagesDrawio = path.join(outDir, "pages-order.drawio");
await call("export", { path: pagesDrawio, scope: "frames" });
const diagramNames = [...fs.readFileSync(pagesDrawio, "utf8").matchAll(/<diagram [^>]*name="([^"]*)"/g)].map((m) => m[1]);
assert.deepEqual(diagramNames, ["Page 2", "Intro"], "export follows the page order");
// Each page shows a preview, redrawn when its content changes (the shape above sits in the first page).
await waitFor(async () => (await page.locator(".md-page-thumb img").count()) === 2, "a preview for each page");
const thumbSrcs = () => page.$$eval(".md-page-thumb img", (imgs) => imgs.map((i) => i.src).join("|"));
const thumbBefore = await thumbSrcs();
await call("add_elements", { elements: [{ type: "ellipse", id: "pgx", x: pageFrames[0].x + 300, y: pageFrames[0].y + 200, width: 200, height: 140 }] });
await call("raw_update", { elements: [{ id: "pgx", frameId: pageFrames[0].id }] });
await waitFor(async () => (await thumbSrcs()) !== thumbBefore, "preview redrawn after the page changed");
await page.click('.md-page:has-text("Page 2")');
await waitFor(async () => (await t((x) => x.selectedCount())) === 1, "clicking a page selects it");
await page.keyboard.press(`${MOD}+Alt+KeyP`);
await waitFor(async () => !(await page.$(".md-pages")), "panel toggles closed");

step("Phase 7: drill-down links open another drawing in a tab; bad links are refused");
const linkDir = path.join(work, "links");
fs.mkdirSync(linkDir, { recursive: true });
fs.writeFileSync(
  path.join(linkDir, "rack-target.excalidraw"),
  JSON.stringify({ type: "excalidraw", version: 2, source: "smoke", elements: [], appState: {}, files: {} }),
);
await call("new_drawing", { title: "Link A" });
await call("add_elements", {
  elements: [
    // Away from the top edge, where Excalidraw's toolbars would cover the link badge.
    { type: "rectangle", id: "ra", x: 300, y: 300, width: 160, height: 80, label: "Rack", link: "rack-target.excalidraw" },
    { type: "rectangle", id: "rb", x: 700, y: 300, width: 160, height: 80, label: "Gone", link: "missing.excalidraw" },
  ],
});
await call("save", { path: path.join(linkDir, "a.excalidraw") });
assert.equal((await callRaw("update_elements", { updates: [{ id: "ra", link: "javascript:alert(1)" }] })).isError, true, "javascript: links are refused");
assert.equal((await callRaw("update_elements", { updates: [{ id: "ra", link: "notes.txt" }] })).isError, true, "non-drawing links are refused");
assert.equal((await callRaw("add_elements", { elements: [{ type: "rectangle", id: "bad", x: 0, y: 300, width: 50, height: 50, link: "data:text/html,x" }] })).isError, true, "add_elements refuses bad links");
assert.equal((await callRaw("build_diagram", { nodes: [{ id: "n", label: "N", link: "javascript:1" }] })).isError, true, "build_diagram refuses bad links");
await call("update_elements", { updates: [{ id: "ra", link: "https://example.com/docs" }] });
await call("update_elements", { updates: [{ id: "ra", link: "rack-target.excalidraw" }] });
const linkOf = async (id) => (await call("get_element", { id }))[0].element.link;
assert.equal(await linkOf("ra"), "rack-target.excalidraw");

// The main process validates and opens: web addresses (not launched in tests), drawings as tabs, nothing else.
const follow = (link, base) => page.evaluate(([l, b]) => window.mydraw.openLink(l, b), [link, base]);
assert.deepEqual(await follow("https://example.com/x", null), { type: "external" });
assert.equal((await follow("javascript:alert(1)", null)).type, "error");
assert.equal((await follow("/etc/hosts", null)).type, "error");
assert.equal((await follow("../../outside.excalidraw", path.join(linkDir, "a.excalidraw"))).type, "error", "missing drawing");

// Click the real link badge on the canvas.
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
const badge = await t((x) => x.linkBadge("ra"));
await page.mouse.move(badge.x, badge.y);
await sleep(200);
await page.mouse.move(badge.x + 1, badge.y + 1);
await sleep(150);
await page.mouse.click(badge.x + 1, badge.y + 1);
await waitFor(async () => {
  const st = await t((x) => x.state());
  return st.tabs.find((tab) => tab.id === st.activeId)?.title === "rack-target";
}, "clicking the link badge opens the linked drawing in a tab");
const tabsBefore = (await t((x) => x.state())).tabs.length;

// Back in A: following the same link again focuses the existing tab instead of opening a second one.
const clickBadge = async (id) => {
  const bd = await t((x, i) => x.linkBadge(i), id);
  await page.mouse.move(bd.x - 30, bd.y + 40);
  await sleep(100);
  await page.mouse.move(bd.x, bd.y);
  await sleep(200);
  await page.mouse.move(bd.x + 1, bd.y + 1);
  await sleep(150);
  await page.mouse.click(bd.x + 1, bd.y + 1);
};
const tabA = (await t((x) => x.state())).tabs.find((tab) => tab.title === "a");
await call("activate_drawing", { drawing: tabA.id });
await waitFor(async () => (await t((x) => x.state())).activeId === tabA.id, "A active again");
await clickBadge("ra");
await waitFor(async () => {
  const st = await t((x) => x.state());
  return st.tabs.find((tab) => tab.id === st.activeId)?.title === "rack-target";
}, "second click focuses the linked drawing");
assert.equal((await t((x) => x.state())).tabs.length, tabsBefore, "no duplicate tab");

// A link to a drawing that is gone shows an error instead of failing silently.
await call("activate_drawing", { drawing: tabA.id });
await waitFor(async () => (await t((x) => x.state())).activeId === tabA.id, "A active for the broken link");
await clickBadge("rb");
await page.waitForSelector(".md-toast.error", { timeout: 5000 });
assert.ok((await page.textContent(".md-toast.error")).includes("not found"), "missing drawing is reported");

// Authoring from the palette: link the selection to a chosen drawing, then remove it.
await call("activate_drawing", { drawing: tabA.id });
await app.evaluate(({ dialog }, file) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
}, path.join(linkDir, "rack-target.excalidraw"));
await call("select", { ids: ["rb"] });
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Shift+P`);
await page.fill(".md-pal-input", "link selection");
await page.keyboard.press("Enter");
await waitFor(async () => (await linkOf("rb")) === "rack-target.excalidraw", "palette links the selection (relative path)");
await page.keyboard.press(`${MOD}+Shift+P`);
await page.fill(".md-pal-input", "remove links");
await page.keyboard.press("Enter");
await waitFor(async () => !(await linkOf("rb")), "palette removes the link");

step("Diagram quality: fonts load before text is measured, zone kinds, AZ x tier grid, numbered steps, views as pages, compact legend");
{
  await call("new_drawing", { title: "Grid test" });
  const r = await call("build_diagram", {
    drawing: "Grid test",
    title: "3-Tier Web Application on AWS",
    subtitle: "Route 53 → ALB → web → app → RDS Multi-AZ",
    direction: "down",
    zones: [{ id: "gt_region", label: "AWS Cloud — Region us-east-1" }, { id: "gt_vpc", label: "VPC 10.0.0.0/16", parent: "gt_region" }],
    grid: {
      id: "gt",
      parent: "gt_vpc",
      rows: [{ id: "pub", label: "Public subnet" }, { id: "web", label: "Private subnet — web" }, { id: "data", label: "Private subnet — data" }],
      columns: [{ id: "a", label: "Availability Zone A" }, { id: "b", label: "Availability Zone B" }],
    },
    nodes: [
      { id: "gt_users", label: "Users", shape: "actor" },
      { id: "gt_alb", label: "ALB", cell: "pub/*", role: "edge" },
      { id: "gt_wa", label: "Web A", cell: "web/a" },
      { id: "gt_wb", label: "Web B", cell: "web/b" },
      { id: "gt_dba", label: "RDS primary", shape: "cylinder", cell: "data/a" },
      { id: "gt_dbb", label: "RDS standby", shape: "cylinder", cell: "data/b" },
    ],
    edges: [
      { from: "gt_users", to: "gt_alb", weight: "primary", kind: "Traffic", step: 1 },
      { from: "gt_alb", to: "gt_wa", weight: "primary", kind: "Traffic", step: 2 },
      { from: "gt_alb", to: "gt_wb", weight: "primary", kind: "Traffic" },
      { from: "gt_wa", to: "gt_dba", kind: "SQL", step: 3 },
      { from: "gt_wb", to: "gt_dba", kind: "SQL" },
      { from: "gt_dba", to: "gt_dbb", kind: "Replication", style: "dashed" },
    ],
    steps: ["Users reach the load balancer", "The ALB sends the request to a web server", "The web server queries the primary database"],
    views: [{ name: "Request flow", steps: true }],
    legend: true,
  });
  assert.deepEqual(r.pages, ["3-Tier Web Application on AWS", "Request flow"]);
  assert.ok(!r.quality.gridSwapped, "a grid that follows the flow keeps its rows and columns");
  const els = await page.evaluate(() => window.__mydrawTest.api().getSceneElements().map((e) => ({ id: e.id, type: e.type, x: e.x, y: e.y, width: e.width, height: e.height, text: e.text, fontSize: e.fontSize, fontFamily: e.fontFamily, frameId: e.frameId, opacity: e.opacity, cd: e.customData ?? null })));
  const byId = new Map(els.map((e) => [e.id, e]));
  // The title's box is as wide as the title drawn in its real font.
  const title = els.find((e) => e.type === "text" && e.text === "3-Tier Web Application on AWS");
  const real = await page.evaluate(async ({ text, size, family }) => {
    const name = window.__mydrawTest.fonts().list.find((f) => f.id === family)?.family;
    if (!name) return { width: 0, known: false };
    await document.fonts.load(`${size}px "${name}"`, text);
    const c = document.createElement("canvas").getContext("2d");
    c.font = `${size}px "${name}"`;
    return { width: c.measureText(text).width, known: true };
  }, { text: title.text, size: title.fontSize, family: title.fontFamily });
  if (real.known) assert.ok(title.width >= real.width - 2, `title box ${title.width} fits the drawn title ${real.width}`);
  // Zones: kinds from the labels; AZ columns dashed; cells are subnets.
  const kind = (id) => byId.get(id)?.cd?.mydrawZoneKind;
  assert.equal(kind("gt_region"), "region");
  assert.equal(kind("gt_vpc"), "vpc");
  assert.equal(kind("gt.a"), "az");
  assert.equal(kind("gt.pub.a"), "subnet-public");
  assert.equal(kind("gt.web.b"), "subnet-private");
  // Grid: rows line up across AZs; nodes sit in their cells.
  const box = (id) => byId.get(id);
  assert.equal(Math.round(box("gt.web.a").y), Math.round(box("gt.web.b").y), "cells of a row line up");
  const inside = (n, z) => box(n).x >= box(z).x && box(n).x + box(n).width <= box(z).x + box(z).width && box(n).y >= box(z).y && box(n).y + box(n).height <= box(z).y + box(z).height;
  assert.ok(inside("gt_wa", "gt.web.a") && inside("gt_wb", "gt.web.b") && inside("gt_dbb", "gt.data.b"), "nodes are in their cells");
  assert.ok(box("gt_alb").x + box("gt_alb").width / 2 > box("gt.a").x + box("gt.a").width && box("gt_alb").x + box("gt_alb").width / 2 < box("gt.b").x, "the ALB spans both AZs");
  assert.equal(box("gt_wa").cd.mydrawZoneId, "gt.web.a");
  // Steps: badges on arrows and the list under the diagram.
  const badges = els.filter((e) => e.type === "ellipse" && e.cd?.mydrawStep && !e.frameId?.startsWith?.("x"));
  assert.ok(badges.some((b) => b.cd.mydrawStepOf), "step badges on arrows");
  assert.ok(els.some((e) => e.type === "text" && e.text === "The web server queries the primary database"), "steps listed");
  // Legend: arrow kinds and roles only (captions explain the nodes), at most 8 rows per column.
  const legendRows = els.filter((e) => e.cd?.mydrawLegend && e.type === "text" && e.frameId === box("gt_wa").frameId).length - 1;
  assert.ok(legendRows > 0 && legendRows <= 8, `legend rows ${legendRows}`);
  // Views: two frames; the copy fades what is not in the view.
  const frames = els.filter((e) => e.type === "frame");
  assert.equal(frames.length, 2);
  const inView = els.filter((e) => e.frameId === frames.find((f) => f.id !== box("gt_wa").frameId)?.id);
  assert.ok(inView.some((e) => e.opacity <= 18), "the view fades arrows outside it");
  const lint = await call("lint_diagram", { drawing: "Grid test", rules: ["zone-colors", "legend-too-big"] });
  assert.equal(lint.issues.length, 0, JSON.stringify(lint.issues));
  // The diagram keeps its spec; a rebuild with replace swaps it in place (one undo step).
  assert.ok(r.diagram, "build_diagram returns the diagram id");
  const stored = await call("get_diagram_spec", { drawing: "Grid test" });
  assert.equal(stored.diagram, r.diagram);
  assert.equal(stored.spec.nodes.find((n) => n.id === "gt_wa").cell, "web/a");
  assert.ok(!stored.spec.zones.some((z) => z.grid), "grid zones are not stored (made from the grid)");
  const noAuto = await callRaw("auto_layout", { drawing: "Grid test" });
  assert.ok(noAuto.isError && /grid/.test(noAuto.content[0].text), "auto_layout refuses to flatten a grid");
  const respec = { ...stored.spec, views: undefined, title: "Rebuilt", drawing: "Grid test", replace: r.diagram };
  respec.nodes = respec.nodes.filter((n) => n.id !== "gt_dbb");
  respec.edges = respec.edges.filter((e) => e.to !== "gt_dbb" && e.from !== "gt_dbb");
  const r2 = await call("build_diagram", respec);
  assert.equal(r2.diagram, r.diagram, "the rebuild keeps the diagram id");
  const after = await page.evaluate(() => window.__mydrawTest.api().getSceneElements().map((e) => ({ id: e.id, type: e.type, text: e.text, frameId: e.frameId, cd: e.customData ?? null, x: e.x, y: e.y, width: e.width, height: e.height })));
  assert.ok(!after.some((e) => e.id === "gt_dbb"), "the removed node is gone");
  assert.equal(after.filter((e) => e.type === "frame").length, 0, "the old pages are gone");
  assert.equal(after.filter((e) => e.type === "text" && e.text === "3-Tier Web Application on AWS").length, 0);
  assert.ok(after.some((e) => e.type === "text" && e.text === "Rebuilt"));
  // A step badge follows its arrow when the arrow's nodes move.
  await call("move", { drawing: "Grid test", ids: ["gt_users"], dx: -120, dy: 0 });
  const moved = await page.evaluate(() => {
    const els = window.__mydrawTest.api().getSceneElements();
    const badge = els.find((e) => e.type === "ellipse" && e.customData?.mydrawStep === 1 && e.customData?.mydrawStepOf);
    const arrow = els.find((e) => e.id === badge.customData.mydrawStepOf);
    const pts = arrow.points.map(([x, y]) => ({ x: arrow.x + x, y: arrow.y + y }));
    const c = { x: badge.x + badge.width / 2, y: badge.y + badge.height / 2 };
    const dist = Math.min(...pts.slice(1).map((p, i) => {
      const a = pts[i];
      const l2 = (p.x - a.x) ** 2 + (p.y - a.y) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((c.x - a.x) * (p.x - a.x) + (c.y - a.y) * (p.y - a.y)) / l2));
      return Math.hypot(c.x - (a.x + t * (p.x - a.x)), c.y - (a.y + t * (p.y - a.y)));
    }));
    return dist;
  });
  assert.ok(moved < 2, `step badge stays on its arrow after a move (${moved}px off)`);
  const conv = await callRaw("get_conventions", { domain: "aws" });
  assert.match(conv.content[0].text, /Conventions for AWS architecture[\s\S]*grid/);
}

step("Layout search: a fan-out of one kind is drawn as one trunk; quality.layouts counts the distinct layouts; layoutChoice picks another and the spec keeps it");
{
  await call("new_drawing", { title: "Trunk test" });
  const spec = {
    drawing: "Trunk test",
    direction: "right",
    nodes: [{ id: "tk_lb", label: "Load balancer" }, ...["a", "b", "c", "d"].map((x) => ({ id: `tk_${x}`, label: `Service ${x}` }))],
    edges: ["a", "b", "c", "d"].map((x) => ({ from: "tk_lb", to: `tk_${x}`, kind: "Traffic" })),
  };
  const r = await call("build_diagram", spec);
  const arrows = (await call("get_scene", { drawing: "Trunk test" })).elements.filter((e) => e.type === "arrow" && e.from === "tk_lb");
  assert.equal(arrows.length, 4, "four arrows");
  const starts = new Set(arrows.map((a) => `${Math.round(a.x)},${Math.round(a.y)}`));
  assert.equal(starts.size, 1, `the fan-out leaves from one point (a trunk): ${[...starts].join(" ")}`);
  assert.ok(r.quality.layouts >= 1 && r.quality.layoutChoice === 0, `layouts counted (${r.quality.layouts})`);
  if (r.quality.layouts > 1) {
    const r2 = await call("build_diagram", { ...spec, replace: r.diagram, layoutChoice: 1 });
    assert.equal(r2.quality.layoutChoice, 1, "the next layout");
    const kept = await call("get_diagram_spec", { drawing: "Trunk test" });
    assert.equal(kept.spec.layoutChoice, 1, "the spec keeps the choice");
  }
}

step("Zones by hand: a click on a zone title unlocks and selects the zone; drag moves it with its contents; it locks again after");
{
  await call("new_drawing", { title: "Zone edit" });
  await call("add_elements", { drawing: "Zone edit", elements: [{ type: "rectangle", id: "ze_n", x: 400, y: 420, width: 140, height: 70, label: "web" }] });
  await call("create_zone", { drawing: "Zone edit", id: "ze_z", label: "Subnet", ids: ["ze_n"], padding: 60 });
  const toView = (sx, sy) =>
    page.evaluate(([x, y]) => {
      const st = window.__mydrawTest.api().getAppState();
      return { x: (x + st.scrollX) * st.zoom.value + st.offsetLeft, y: (y + st.scrollY) * st.zoom.value + st.offsetTop };
    }, [sx, sy]);
  const state = () =>
    page.evaluate(() => {
      const api = window.__mydrawTest.api();
      const els = api.getSceneElements();
      const z = els.find((e) => e.id === "ze_z");
      const t = els.find((e) => e.customData?.mydrawZoneTitle === "ze_z");
      const n = els.find((e) => e.id === "ze_n");
      return { zone: { x: z.x, y: z.y, w: z.width, h: z.height, locked: z.locked }, title: { x: t.x, y: t.y, w: t.width, h: t.height, locked: t.locked }, node: { x: n.x, y: n.y }, selected: Object.keys(api.getAppState().selectedElementIds) };
    });
  await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
  await call("select", { drawing: "Zone edit", ids: [] });
  let st = await state();
  assert.equal(st.zone.locked, true, "zones start locked");
  // A click inside the zone (not on its title) does not select it.
  // An empty spot inside the zone, below its node.
  const spot = (z) => ({ x: z.x + 30, y: z.y + z.h - 20 });
  const inner = await toView(spot(st.zone).x, spot(st.zone).y);
  await page.mouse.click(inner.x, inner.y);
  assert.ok(!(await state()).selected.includes("ze_z"), "a click inside a locked zone doesn't grab it");
  // A click on the title selects the zone and unlocks it.
  const tv = await toView(st.title.x + st.title.w / 2, st.title.y + st.title.h / 2);
  await page.mouse.click(tv.x, tv.y);
  await waitFor(async () => (await state()).selected.includes("ze_z"), "title click selects the zone");
  st = await state();
  assert.equal(st.zone.locked, false, "the zone is unlocked while selected");
  assert.equal(st.title.locked, false);
  // Drag it by its body: contents and title follow.
  const from = await toView(spot(st.zone).x, spot(st.zone).y);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 8 });
  await page.mouse.up();
  const moved = await state();
  const dx = moved.zone.x - st.zone.x;
  assert.ok(Math.abs(dx) > 20, `zone moved (${dx})`);
  assert.ok(Math.abs(moved.node.x - st.node.x - dx) < 1, "its contents moved with it");
  assert.ok(Math.abs(moved.title.x - st.title.x - dx) < 1, "its title moved with it");
  // Clicking elsewhere locks it again.
  const away = await toView(moved.zone.x - 120, moved.zone.y + 40);
  await page.mouse.click(away.x, away.y);
  await waitFor(async () => (await state()).zone.locked === true, "the zone locks again once deselected");
  assert.equal((await state()).title.locked, true);
}

step("Zones by hand: a zone selected by its title and duplicated (⌘D, Alt-drag) is a zone of its own: dragging it leaves the original, it has its own title; one undo");
{
  await call("new_drawing", { title: "Zone copy" });
  await call("create_zone", { drawing: "Zone copy", id: "zc_vpc", label: "VPC", kind: "vpc", x: 340, y: 300, width: 760, height: 440 });
  await call("create_zone", { drawing: "Zone copy", id: "zc_az", label: "AZ", kind: "az", x: 380, y: 360, width: 200, height: 280 });
  const zc = () => page.evaluate(() => window.__mydrawTest.api().getSceneElements().map((e) => ({ id: e.id, x: e.x, y: e.y, w: e.width, group: e.groupIds[0], zone: !!e.customData?.mydrawZone, kind: e.customData?.mydrawZoneKind, titleOf: e.customData?.mydrawZoneTitle })));
  const at = (sx, sy) =>
    page.evaluate(([x, y]) => {
      const st = window.__mydrawTest.api().getAppState();
      return { x: (x + st.scrollX) * st.zoom.value + st.offsetLeft, y: (y + st.scrollY) * st.zoom.value + st.offsetTop };
    }, [sx, sy]);
  for (const alt of [false, true]) {
    await call("select", { drawing: "Zone copy", ids: [] });
    const before = await zc();
    const az = before.find((e) => e.id === "zc_az");
    const title = before.find((e) => e.titleOf === "zc_az");
    const tp = await at(title.x + title.w / 2, title.y + 8);
    await page.mouse.click(tp.x, tp.y);
    await waitFor(() => page.evaluate(() => !!window.__mydrawTest.api().getAppState().selectedElementIds.zc_az), "title click selects the zone");
    await page.evaluate(() => document.querySelector('.md-drawing:not([style*="display: none"]) .excalidraw')?.focus());
    if (!alt) {
      await page.keyboard.press(`${MOD}+d`);
      await waitFor(async () => (await zc()).length === before.length + 2, "the copy comes with its title");
    }
    const off = alt ? 0 : 10;
    const p = await at(az.x + az.w + off, az.y + 150);
    await page.mouse.move(p.x, p.y);
    if (alt) await page.keyboard.down("Alt");
    await page.mouse.down();
    await page.mouse.move(p.x + 240, p.y, { steps: 10 });
    await page.mouse.up();
    if (alt) await page.keyboard.up("Alt");
    await sleep(400);
    const after = await zc();
    const azs = after.filter((e) => e.kind === "az").sort((a, b) => a.x - b.x);
    assert.equal(azs.length, 2, "two zones");
    assert.equal(azs[0].x, az.x, "one stays where the original was");
    assert.ok(azs[1].x - azs[0].x > 150, "the other is dragged away from it");
    assert.notEqual(azs[0].group, azs[1].group, "each has its own group");
    for (const z of azs) {
      const own = after.filter((e) => e.titleOf === z.id);
      assert.equal(own.length, 1, "each has one title");
      assert.ok(Math.abs(own[0].x - z.x - (title.x - az.x)) < 1 && own[0].group === z.group, "...beside it, in its group");
    }
    if (!alt) await page.keyboard.press(`${MOD}+z`);
    await page.keyboard.press(`${MOD}+z`);
    await waitFor(async () => (await zc()).length === before.length, "undo removes the copy and its title");
  }
}

step("Zones by hand: toolbar Zone picker + drag a box -> zone of that kind holding the shapes inside, title ready to type; shape dragged in joins, dragged out leaves; Zone kind / Fit / Select contents / Remove keep contents; Put selection in a zone; undo");
{
  await call("new_drawing", { title: "Zone tool" });
  await call("add_elements", { elements: [
    { type: "rectangle", id: "zt_a", x: 420, y: 420, width: 120, height: 60, label: "web" },
    { type: "rectangle", id: "zt_b", x: 600, y: 420, width: 120, height: 60, label: "app" },
    { type: "rectangle", id: "zt_c", x: 1000, y: 420, width: 120, height: 60, label: "db" },
  ] });
  const view = (sx, sy) =>
    page.evaluate(([x, y]) => {
      const st = window.__mydrawTest.api().getAppState();
      return { x: (x + st.scrollX) * st.zoom.value + st.offsetLeft, y: (y + st.scrollY) * st.zoom.value + st.offsetTop };
    }, [sx, sy]);
  const scene = () => page.evaluate(() => window.__mydrawTest.api().getSceneElements().map((e) => ({ id: e.id, x: e.x, y: e.y, w: e.width, h: e.height, zone: e.customData?.mydrawZoneId ?? null, isZone: !!e.customData?.mydrawZone, kind: e.customData?.mydrawZoneKind ?? null, title: e.customData?.mydrawZoneTitle ?? null, text: e.text, stroke: e.strokeColor })));
  const zones = async () => (await scene()).filter((e) => e.isZone);
  const of = async (id) => (await scene()).find((e) => e.id === id);
  const tool = '.md-drawing:not([style*="display: none"]) .App-toolbar [data-md-tool="zone"]';
  await page.waitForSelector(tool);
  await page.click(tool);
  await page.click('.md-zone-picker [data-zone-kind="subnet-public"]');
  assert.equal(await page.locator(".md-zone-picker").count(), 0, "the picker closes on a pick");
  const p0 = await view(380, 340);
  const p1 = await view(780, 540);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p1.x, p1.y, { steps: 8 });
  await page.mouse.up();
  await waitFor(async () => (await zones()).length === 1, "dragging a box makes a zone");
  const z = (await zones())[0];
  assert.equal(z.kind, "subnet-public", "...of the picked kind");
  assert.equal(z.stroke, "#7aa116", "...with its colour");
  assert.equal((await of("zt_a")).zone, z.id, "a shape inside the box joins the zone");
  assert.equal((await of("zt_b")).zone, z.id);
  assert.equal((await of("zt_c")).zone, null, "a shape outside does not");
  // The title opens for typing with the default name selected.
  await waitFor(() => page.evaluate(() => !!document.querySelector("textarea.excalidraw-wysiwyg")), "the title opens for typing");
  await page.keyboard.type("Web tier");
  // The font size slider works on the title being typed (the selection is empty while editing).
  const zTitle = () => page.evaluate((zid) => { const t = window.__mydrawTest.api().getSceneElements().find((e) => e.customData?.mydrawZoneTitle === zid); return { fs: t.fontSize, x: t.x, y: t.y }; }, z.id);
  // Windows: focusing the number box ends the editing without the title selected, and the popover
  // closes (docs/notes/windows.md, "Smoke on Windows").
  if (process.platform !== "win32") {
    const zt0 = await zTitle();
    await ftOpen("fontSize");
    assert.equal(await page.locator(".md-ft-pop .md-ft-note", { hasText: "Nothing selected" }).count(), 0, "the slider targets the text being edited");
    // Focusing the number box ends Excalidraw's text editing (the title is then selected); the popover
    // can close in the moment nothing is selected, so open it again when that happened.
    await page.fill(".md-ft-pop .md-ft-num", "40");
    await sleep(300);
    if (!(await page.locator(".md-ft-pop .md-ft-num").count())) {
      await ftOpen("fontSize");
      await page.fill(".md-ft-pop .md-ft-num", "40");
    }
    await page.press(".md-ft-pop .md-ft-num", "Enter");
    await waitFor(async () => (await zTitle()).fs === 40, "the slider sets the size of the title being edited");
    assert.deepEqual([(await zTitle()).x, (await zTitle()).y], [zt0.x, zt0.y], "...which keeps its top-left corner");
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await waitFor(async () => (await scene()).find((e) => e.title === z.id)?.text === "Web tier", "typing renames the zone");
  // The panel's Zone section: title size (Excalidraw's own text controls only show for text), Title text… selects the title alone.
  await call("select", { ids: [z.id] });
  await page.waitForSelector('.md-zone-section [data-zone-title-size="large"]');
  await page.click('.md-zone-section [data-zone-title-size="large"]');
  await waitFor(() => page.evaluate((zid) => window.__mydrawTest.api().getSceneElements().find((e) => e.customData?.mydrawZoneTitle === zid)?.fontSize === 28, z.id), "Zone section sets the title size");
  await page.click('.md-zone-section [data-zone-action="title"]');
  await waitFor(() => page.evaluate((zid) => { const s = Object.keys(window.__mydrawTest.api().getAppState().selectedElementIds); return s.length === 1 && s[0] === `${zid}.title`; }, z.id), "Title text… selects the title alone");
  assert.ok(await page.locator('.App-menu__left [data-testid="fontSize-large"]').count(), "...so Excalidraw's font controls show for it");
  await call("undo");
  await waitFor(() => page.evaluate((zid) => window.__mydrawTest.api().getSceneElements().find((e) => e.customData?.mydrawZoneTitle === zid)?.fontSize !== 28, z.id), "undo restores the title size");
  // Drag db into the zone: it joins; drag it out again: it leaves.
  await call("select", { ids: [] });
  const c = await of("zt_c");
  const cFrom = await view(c.x + 20, c.y + 15);
  const cTo = await view(z.x + z.w - 80, z.y + z.h - 40);
  await page.mouse.move(cFrom.x, cFrom.y);
  await page.mouse.down();
  await page.mouse.move(cTo.x, cTo.y, { steps: 10 });
  await page.mouse.up();
  await waitFor(async () => (await of("zt_c")).zone === z.id, "a shape dragged into a zone joins it");
  // The join (a sync after the drag) must not take the shape out of undo for later agent changes
  // (web/src/afterCommit.ts): an update_elements on it is undone.
  const cIn = await of("zt_c");
  await call("update_elements", { updates: [{ id: "zt_c", dx: 15 }] });
  await waitFor(async () => (await of("zt_c")).x === cIn.x + 15, "agent moves the shape that just joined");
  await call("undo");
  await waitFor(async () => (await of("zt_c")).x === cIn.x, "undo moves it back (the join sync kept the undo snapshot in step)");
  const c2 = await of("zt_c");
  const outFrom = await view(c2.x + 20, c2.y + 15);
  await page.mouse.move(outFrom.x, outFrom.y);
  await page.mouse.down();
  const outTo = await view(c2.x + 20, z.y + z.h + 160);
  await page.mouse.move(outTo.x, outTo.y, { steps: 10 });
  await page.mouse.up();
  await waitFor(async () => (await of("zt_c")).zone === null, "...and leaves when dragged out");
  // Zone commands on the selected zone.
  await call("select", { ids: [z.id] });
  await page.evaluate(() => window.__mydrawTest.command({ type: "zoneOp", op: "kind", kind: "subnet-private" }));
  await waitFor(async () => (await zones())[0].kind === "subnet-private" && (await zones())[0].stroke === "#00a4a6", "Zone kind restyles the zone");
  await call("select", { ids: [z.id] });
  await page.evaluate(() => window.__mydrawTest.command({ type: "zoneOp", op: "fit" }));
  await waitFor(async () => (await zones())[0].w < z.w - 20, "Fit to contents shrinks the zone around its shapes");
  await call("select", { ids: [z.id] });
  await page.evaluate(() => window.__mydrawTest.command({ type: "zoneOp", op: "selectContents" }));
  await waitFor(() => page.evaluate(() => { const s = window.__mydrawTest.api().getAppState().selectedElementIds; return s.zt_a && s.zt_b && !s.zt_c; }), "Select contents selects what is inside");
  await call("select", { ids: [z.id] });
  await page.evaluate(() => window.__mydrawTest.command({ type: "zoneOp", op: "remove" }));
  await waitFor(async () => (await zones()).length === 0, "Remove zone deletes the zone");
  assert.equal((await of("zt_a")).zone, null, "...its contents stay, outside any zone");
  assert.ok(await of("zt_a"), "...and are kept");
  await call("undo");
  await waitFor(async () => (await zones()).length === 1 && (await of("zt_a")).zone === z.id, "undo brings the zone back with its members");
  // Put the selection in a zone (right-click menu).
  await call("select", { ids: ["zt_c"] });
  const cc = await of("zt_c");
  const ccAt = await view(cc.x + cc.w / 2, cc.y + cc.h / 2);
  await page.mouse.click(ccAt.x, ccAt.y, { button: "right" });
  await page.hover(".context-menu .md-ctx-zonearoundsub");
  await page.hover(".context-menu .md-ctx-zonearoundsub .md-ctx-zonegroup-network");
  await page.locator(".context-menu .md-ctx-zonearound-network").click();
  await waitFor(async () => (await zones()).length === 2 && (await of("zt_c")).zone, "Put in a zone wraps the selection");
  const nz = (await zones()).find((e) => e.kind === "network");
  assert.ok(nz && nz.x < cc.x && nz.y < cc.y && nz.x + nz.w > cc.x + cc.w, "...around it");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // The agent sees hand-made zones.
  const sz = (await call("get_scene")).elements.filter((e) => e.type === "zone");
  assert.equal(sz.length, 2, "get_scene lists the hand-made zones");
}

step("Phase 7: quick connect: hover handles, connected copy as one undo step, stencil search, zones");
await call("new_drawing", { title: "Quick connect" });
await call("add_elements", {
  elements: [
    // Below the toolbars. "qblock" takes the spot right of "qa", so the copy has to slide.
    { type: "rectangle", id: "qa", x: 300, y: 360, width: 160, height: 80, label: "App", strokeColor: "#1971c2", backgroundColor: "#a5d8ff", fillStyle: "solid" },
    { type: "ellipse", id: "qblock", x: 560, y: 330, width: 120, height: 70, label: "Busy" },
  ],
});
const qcHandles = () => page.$$eval(".md-qc-handle", (els) => els.map((e) => e.dataset.side).sort());
const hoverQa = async () => {
  await call("select", { ids: [] }); // handles of a selected shape would show at once
  await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
  const c = await t((x) => x.toScreen(380, 400));
  await page.mouse.move(c.x - 40, c.y + 5);
  await page.mouse.move(c.x, c.y);
  await sleep(250);
  assert.equal((await qcHandles()).length, 0, "passing over a shape shows no handles: the pointer has to rest on it");
  await waitFor(async () => (await qcHandles()).length === 4, "4 quick connect handles once the pointer rests on the shape");
};
await hoverQa();
assert.deepEqual(await qcHandles(), ["bottom", "left", "right", "top"]);
const qcCount = await t((x) => x.elementCount());
// Moving from the shape to a handle keeps the handles up; clicking adds copy + label + arrow.
const rightHandle = await page.$eval('.md-qc-handle[data-side="right"]', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
await page.mouse.move(rightHandle.x - 15, rightHandle.y, { steps: 3 });
await page.mouse.move(rightHandle.x, rightHandle.y, { steps: 2 });
await page.keyboard.down("Alt"); // Option-click: a copy joined by an arrow
await page.mouse.click(rightHandle.x, rightHandle.y);
await page.keyboard.up("Alt");
await waitFor(async () => (await t((x) => x.elementCount())) === qcCount + 3, "copy, its label and the arrow added");
scene = await call("get_scene");
const qArrow = scene.elements.find((e) => e.type === "arrow" && e.from === "qa");
assert.ok(qArrow, "a bound arrow starts at the source");
const qCopy = el(qArrow.to);
assert.ok(qCopy && qCopy.type === "rectangle" && qCopy.label === "App 2", "the arrow ends at a copy, its label counted up: " + qCopy?.label);
assert.equal(qCopy.backgroundColor, "#a5d8ff", "copy keeps the fill");
assert.equal(qCopy.strokeColor, "#1971c2", "copy keeps the stroke");
assert.equal(qCopy.width, 160);
assert.ok(qCopy.x >= el("qa").x + el("qa").width + 40, "copy is to the right of the source");
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
assert.ok(!overlaps(qCopy, el("qblock")) && !overlaps(qCopy, el("qa")), "copy does not overlap anything");
const [qArrowFull] = await call("get_element", { id: qArrow.id });
assert.equal(qArrowFull.element.startBinding.elementId, "qa");
assert.equal(qArrowFull.element.endBinding.elementId, qCopy.id);
assert.ok(qArrowFull.element.elbowed && qArrowFull.element.endBinding.fixedPoint, "elbow arrow with fixed-point bindings");
const [qaFull] = await call("get_element", { id: "qa" });
assert.ok(qaFull.element.boundElements.some((b) => b.id === qArrow.id), "source lists the arrow");
assert.equal(await t((x) => x.selectedCount()), 1, "the new node is selected");
await call("undo");
await waitFor(async () => (await t((x) => x.elementCount())) === qcCount, "ONE undo removes everything quick connect added");
assert.ok(!(await call("get_element", { id: "qa" }))[0].element.boundElements?.some((b) => b.id === qArrow.id), "undo unbinds the source");

// The key rebinding checks use the Mac's keys (⌘, Control as a free modifier); Windows has its own
// defaults (Ctrl links) and clash rules: covered by tests/quickBindings.test.ts there.
if (process.platform === "darwin") {
  // Rebinding (settings persist): physical keys, sides, Control on a Mac, function keys; the tooltip follows.
  const setQuick = (bindings) => page.evaluate((b) => window.mydraw.updateSettings({ quickConnect: { bindings: b } }), bindings);
  await setQuick({ copy: { keys: ["F5"] }, connectedCopy: { keys: ["MetaRight"] }, linkTo: { keys: ["Meta"] }, pickStencil: { keys: ["Control"] } });
  await waitFor(async () => (await getSettings()).quickConnect.bindings.connectedCopy.keys[0] === "MetaRight", "rebinding saved");
  await page.evaluate(() => window.mydraw.updateSettings({ quickConnect: { bindings: { copy: { keys: ["Hyper"] }, connectedCopy: { keys: ["Meta"] } } } }));
  await waitFor(async () => (await getSettings()).quickConnect.bindings.connectedCopy.keys[0] === "Alt", "clashing settings fall back to the defaults");
  await setQuick({ copy: { keys: ["F5"] }, connectedCopy: { keys: ["MetaRight"] }, linkTo: { keys: ["Meta"] }, pickStencil: { keys: ["Control"] } });
  await waitFor(async () => (await getSettings()).quickConnect.bindings.copy.keys[0] === "F5", "rebinding saved again");
  /** Hover qa, point at its right handle, hold `keys` and click. */
  const clickHandleHolding = async (keys) => {
    const away = await t((x) => x.toScreen(380, 700)); // empty canvas: the handles of the last hover go first
    await page.mouse.move(away.x, away.y, { steps: 2 });
    await waitFor(async () => (await qcHandles()).length === 0, "handles gone");
    await hoverQa();
    const h = await page.$eval('.md-qc-handle[data-side="right"]', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await page.mouse.move(h.x - 15, h.y, { steps: 3 });
    await page.mouse.move(h.x, h.y, { steps: 2 });
    for (const k of keys) await page.keyboard.down(k);
    await page.mouse.down();
    await page.mouse.up();
    for (const k of [...keys].reverse()) await page.keyboard.up(k);
  };
  await hoverQa();
  await waitFor(
    async () => (await page.$eval('.md-qc-handle[data-side="right"]', (e) => e.title)).includes("Right ⌘-click: add a copy joined by an arrow"),
    "handle tooltip shows the new shortcuts",
  );
  await clickHandleHolding(["MetaRight"]);
  await waitFor(async () => (await t((x) => x.elementCount())) === qcCount + 3, "right ⌘-click adds a connected copy");
  await call("undo");
  await waitFor(async () => (await t((x) => x.elementCount())) === qcCount, "undone");
  await clickHandleHolding(["MetaLeft"]); // left ⌘ = the either-side ⌘ binding: link mode
  await page.waitForSelector(".md-qc-linkmode");
  await page.keyboard.press("Escape");
  await waitFor(async () => !(await page.$(".md-qc-linkmode")), "link mode ends");
  assert.equal(await t((x) => x.elementCount()), qcCount, "left ⌘ did not add a copy");
  await clickHandleHolding(["F5"]);
  await waitFor(async () => (await t((x) => x.elementCount())) === qcCount + 2, "F5-click adds a plain copy (shape + label)");
  await call("undo");
  await waitFor(async () => (await t((x) => x.elementCount())) === qcCount, "undone");
  await clickHandleHolding(["Control"]);
  await page.waitForSelector(".md-qc-search .md-qc-input");
  await page.keyboard.press("Escape");
  await waitFor(async () => !(await page.$(".md-qc-search")), "search closes");
  await clickHandleHolding([]); // a plain click is bound to nothing now
  await sleep(200);
  assert.equal(await t((x) => x.elementCount()), qcCount, "plain click does nothing when unbound");
  await page.evaluate(() => window.mydraw.updateSettings({ quickConnect: {} })); // back to the defaults
  await waitFor(async () => (await getSettings()).quickConnect.bindings.connectedCopy.keys[0] === "Alt", "defaults restored");
}

// Help Center: searchable topics, Try it runs the command, Esc closes.
await t((x) => x.command({ type: "help" }));
await page.waitForSelector(".md-help h2");
assert.match(await page.textContent(".md-help h2"), /Help Center/, "help title");
const helpTopicIds = await page.$$eval(".md-help-topic-link", (els) => els.map((e) => e.getAttribute("data-topic")));
for (const id of ["getting-started", "palette", "shortcuts", "zones", "swimlanes", "export", "claude"]) assert.ok(helpTopicIds.includes(id), `help has the "${id}" topic`);
await page.fill(".md-help-search", "swimlane");
await waitFor(async () => (await page.$$eval(".md-help-topic-link", (els) => els.map((e) => e.getAttribute("data-topic")))).includes("swimlanes"), "help search finds swimlanes");
await page.click('.md-help-topic-link[data-topic="swimlanes"]');
await page.waitForSelector('.md-help-section[data-help="swimlanes"] .md-help-try-btn');
await page.click('.md-help-topic-link[data-topic="swimlanes"]');
const laneCount = await t((x) => x.elementCount());
await page.click('.md-help-section[data-help="swimlanes"] .md-help-try-btn[data-cmd="insert.swimlanesRows"]');
await waitFor(async () => (await page.locator(".md-help").count()) === 0, "Try it closes the Help Center");
await waitFor(async () => (await t((x) => x.elementCount())) > laneCount, "Try it inserts swimlanes");
await page.keyboard.press(`${MOD}+z`);
await waitFor(async () => (await t((x) => x.elementCount())) === laneCount, "undo removes the swimlanes in one step");
await t((x) => x.command({ type: "help", topic: "pages" }));
await page.waitForSelector('.md-help-section[data-help="pages"]');
// Try it runs the command (here: open the Pages panel, which leaves the drawing as it is).
await page.click('.md-help-section[data-help="pages"] .md-help-try-btn[data-cmd="view.pages"]');
await waitFor(async () => (await page.locator(".md-help").count()) === 0, "Try it closes the Help Center");
await page.waitForSelector(".md-pages");
// A panel's ? opens its help topic.
await page.click(".md-pages .md-panel-help");
await page.waitForSelector('.md-help-section[data-help="pages"]');
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-help").count()) === 0, "Esc closes help from a panel");
await t((x) => x.command({ type: "togglePages" }));
await waitFor(async () => !(await page.$(".md-pages")), "pages closed again");
await t((x) => x.command({ type: "help", topic: "quick-connect" }));
await page.waitForSelector('.md-help-section[data-help="quick-connect"]');
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-help").count()) === 0, "Esc closes help");
await waitFor(() => page.evaluate(() => !!document.activeElement?.closest(".excalidraw")), "focus returns to the drawing after help closes");

// Settings, What's new and the tour open from commands; none of them opens by itself in tests.
assert.equal(await page.locator(".md-tour, .md-whatsnew").count(), 0, "no tour or What's new on a test start");
await t((x) => x.command({ type: "settings" }));
await page.waitForSelector('.md-settings section[data-settings="Help"]');
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-settings").count()) === 0, "Esc closes Settings");
await t((x) => x.command({ type: "whatsNew" }));
await page.waitForSelector(".md-whatsnew li");
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-whatsnew").count()) === 0, "Esc closes What's new");
await t((x) => x.command({ type: "tour" }));
await page.waitForSelector(".md-tour-card");
await page.click(".md-tour-next");
await waitFor(async () => /2 of/.test(await page.textContent(".md-tour-count")), "tour moves on");
await page.click(".md-tour-skip");
await waitFor(async () => (await page.locator(".md-tour").count()) === 0, "Skip ends the tour");
await waitFor(async () => (await getSettings()).help.tourDone === true, "tour remembered as done");

// Right-click a tab: its own menu.
await page.click(".md-tab.active", { button: "right" });
await page.waitForSelector('.md-popup-menu[data-popup="tab"]');
assert.ok(await page.isVisible('.md-popup-menu[data-popup="tab"] >> text=Close other tabs'), "tab menu has Close other tabs");
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-popup-menu").count()) === 0, "Esc closes the tab menu");

// Right-click empty canvas: mydraw's Insert / Select / Tidy / Ask Claude, zone kinds grouped.
{
  const before = (await t((x) => x.state())).activeId;
  await t((x) => x.command({ type: "new" }));
  await waitFor(async () => (await t((x) => x.state())).activeId !== before, "a new empty tab");
  const fresh = (await t((x) => x.state())).activeId;
  const canvas = page.locator(`[data-md-tab="${fresh}"] canvas.interactive`);
  await canvas.waitFor({ state: "visible" });
  // An empty drawing welcomes: ways to start, from the command registry.
  await page.waitForSelector(`[data-md-tab="${fresh}"] .welcome-screen-center .md-welcome-item[data-cmd="claude.ask"]`);
  assert.ok(await page.isVisible(`[data-md-tab="${fresh}"] .md-welcome-item[data-cmd="insert.template"]`), "welcome offers templates");
  assert.ok(await page.isVisible(`[data-md-tab="${fresh}"] .md-welcome-item[data-cmd="claude.setup"]`), "welcome offers Claude Code set up");
  const box = await canvas.boundingBox();
  await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.45, { button: "right" }); // beside the welcome screen
  await page.waitForSelector(".context-menu .md-ctx-insertsub");
  const subs = await page.$$eval(".context-menu > .md-ctx-sub", (els) => els.map((e) => e.querySelector(".context-menu-item__label").textContent));
  for (const want of ["Insert", "Select", "View"]) assert.ok(subs.includes(want), `empty-canvas menu has ${want} ›: ${subs}`);
  assert.equal(await page.locator(".context-menu .md-ctx-ask").count(), 1, "empty-canvas menu has Ask Claude");
  await page.hover(".context-menu .md-ctx-insertsub");
  await page.hover(".context-menu .md-ctx-insert-zonesub");
  assert.deepEqual(
    await page.$$eval(".context-menu .md-ctx-insert-zonesub > .md-ctx-submenu > .md-ctx-sub", (els) => els.map((e) => e.querySelector(".context-menu-item__label").textContent)),
    ["Cloud", "Network", "Platform"],
    "zone kinds grouped",
  );
  await page.keyboard.press("Escape");
  await waitFor(async () => (await page.locator(".context-menu").count()) === 0, "Esc closes the canvas menu");
  await t((x) => x.command({ type: "tabOp", op: "close", tabId: x.state().activeId }));
  await waitFor(async () => (await t((x) => x.state())).activeId === before, "back to the drawing");
}

// The shortcuts dialog records held keys (sides kept) and saves them.
await t((x) => x.command({ type: "quickConnectSettings" }));
await page.waitForSelector(".md-qcs");
await page.click('.md-qcs-row[data-action="connectedCopy"] .md-qcs-change');
await page.waitForSelector(".md-qcs-capture");
await page.keyboard.down("AltRight");
await page.keyboard.down("F7");
await page.keyboard.up("F7");
await page.keyboard.up("AltRight");
await waitFor(async () => (await page.$$eval('.md-qcs-row[data-action="connectedCopy"] .md-qcs-chip', (els) => els.map((e) => e.textContent))).join() === `Right ${OPTION},F7`, "recorded Right Option + F7");
await page.click(`.md-qcs-row[data-action="connectedCopy"] .md-qcs-chip >> text=Right ${OPTION}`); // right -> either side
await page.click(".md-qcs .md-modal-actions button.primary");
await waitFor(async () => (await getSettings()).quickConnect.bindings.connectedCopy.keys.join() === "Alt,F7", "dialog saved Option + F7");
await page.evaluate(() => window.mydraw.updateSettings({ quickConnect: {} }));
await waitFor(async () => (await getSettings()).quickConnect.bindings.connectedCopy.keys.join() === "Alt", "defaults restored");
{
  const away = await t((x) => x.toScreen(380, 700));
  await page.mouse.move(away.x, away.y, { steps: 2 });
  await waitFor(async () => (await qcHandles()).length === 0, "handles gone");
}

// In a zone: Shift-click opens the stencil search; the chosen icon joins the zone, which grows to fit.
const qz = await call("create_zone", { label: "Tier", ids: ["qa"] });
scene = await call("get_scene");
const zoneBefore = el(qz.zone);
const qcCount2 = await t((x) => x.elementCount());
await hoverQa();
await page.click('.md-qc-handle[data-side="bottom"]', { modifiers: ["Shift"] });
await page.waitForSelector(".md-qc-search .md-qc-input");
await page.keyboard.type("testrouter");
await page.waitForSelector(".md-qc-result >> text=TestRouter");
await page.keyboard.press("Enter");
await waitFor(async () => (await t((x) => x.elementCount())) === qcCount2 + 4, "icon node (container, image, caption) + arrow added");
assert.ok(!(await page.$(".md-qc-search")), "search closes");
scene = await call("get_scene");
const sArrow = scene.elements.find((e) => e.type === "arrow" && e.from === "qa");
const sNode = el(sArrow?.to);
assert.ok(sNode && sNode.type === "icon-node" && sNode.icon.stencil === "TestRouter", "arrow to a TestRouter icon node");
assert.ok(sNode.y >= el("qa").y + el("qa").height + 40, "icon node is below the source");
assert.equal(sNode.zone, qz.zone, "icon node joins the zone");
assert.ok(inside(sNode, el(qz.zone)) && el(qz.zone).height > zoneBefore.height, "zone grew to contain it");
await call("undo");
await waitFor(async () => (await t((x) => x.elementCount())) === qcCount2, "one undo removes the icon node");
scene = await call("get_scene");
assert.equal(el(qz.zone).height, zoneBefore.height, "undo shrinks the zone back");

step("Phase 7: quick connect on stencils and groups; selection shows handles; click copies, Option-click connects, ⌘-click links to a shape");
await call("new_drawing", { title: "QC stencil" });
const clickRightHandle = (mods) => page.click('.md-qc-handle[data-side="right"]', mods ? { modifiers: mods } : {});
// A stencil from the panel is a bare image + a free caption in one group (not an icon node).
await t((x, id) => x.insertStencil(id), routerId);
await waitFor(async () => (await t((x) => x.elementCount())) === 2, "stencil inserted (image + caption)");
await sleep(200);
scene = await call("get_scene");
const stImg = scene.elements.find((e) => e.type === "image");
const stCap = scene.elements.find((e) => e.type === "text");
assert.ok(stImg && stCap, "image and caption");
await waitFor(async () => (await qcHandles()).length === 4, "the selected stencil shows its handles at once (no rest needed)");
const stCount = await t((x) => x.elementCount());

// Option-click: connected copy to the right: image + caption + a bound arrow between the two images.
await clickRightHandle(["Alt"]);
await waitFor(async () => (await t((x) => x.elementCount())) === stCount + 3, "copy (image + caption) and arrow added");
scene = await call("get_scene");
let stArrow = scene.elements.find((e) => e.type === "arrow");
assert.equal(stArrow.from, stImg.id, "arrow starts at the stencil's image");
const stCopy = scene.elements.find((e) => e.type === "image" && e.id !== stImg.id);
assert.equal(stArrow.to, stCopy.id, "arrow ends at the copy's image");
assert.equal((await call("get_element", { id: stCopy.id }))[0].element.fileId, (await call("get_element", { id: stImg.id }))[0].element.fileId, "same icon");
assert.ok(stCopy.x >= stImg.x + stImg.width + 40, "copy is to the right");
await call("undo");
await waitFor(async () => (await t((x) => x.elementCount())) === stCount, "one undo removes the copy and the arrow");

// Bottom: the arrow starts at the caption, so it doesn't run through the text.
await call("select", { ids: [stImg.id, stCap.id] });
await waitFor(async () => (await qcHandles()).length === 4, "handles again");
await page.click('.md-qc-handle[data-side="bottom"]', { modifiers: ["Alt"] });
await waitFor(async () => (await t((x) => x.elementCount())) === stCount + 3, "bottom copy added");
scene = await call("get_scene");
stArrow = scene.elements.find((e) => e.type === "arrow");
assert.equal(stArrow.from, stCap.id, "bottom arrow leaves from the caption");
assert.equal(el(stArrow.to).type, "image", "and arrives at the copy's image");
await call("undo");
await waitFor(async () => (await t((x) => x.elementCount())) === stCount, "undone");

// Plain click: a copy only, no arrow.
await call("select", { ids: [stImg.id, stCap.id] });
await waitFor(async () => (await qcHandles()).length === 4, "handles for the Option test");
await clickRightHandle();
await waitFor(async () => (await t((x) => x.elementCount())) === stCount + 2, "a plain click adds image + caption only");
scene = await call("get_scene");
assert.equal(scene.elements.filter((e) => e.type === "arrow").length, 0, "no arrow");
assert.equal(scene.elements.filter((e) => e.type === "image").length, 2);
assert.equal(await t((x) => x.selectedCount()), 2, "the new copy is selected");
const plainCopy = scene.elements.find((e) => e.type === "image" && e.id !== stImg.id);
assert.ok(plainCopy.x > stImg.x + stImg.width && plainCopy.x - (stImg.x + stImg.width) < 45, `a plain copy sits close beside the original (gap ${plainCopy.x - (stImg.x + stImg.width)})`);
await call("undo");
await waitFor(async () => (await t((x) => x.elementCount())) === stCount, "one undo removes the plain copy");

// A group of shapes is one unit: copied together, kept as a group.
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "g1", x: 300, y: 600, width: 120, height: 60, label: "One" },
    { type: "rectangle", id: "g2", x: 440, y: 600, width: 120, height: 60, label: "Two" },
  ],
});
await call("select", { ids: ["g1", "g2"] });
await waitFor(async () => (await page.locator('.md-qc-handle[data-units="2"]').count()) === 4, "two selected shapes: handles around both");
{
  // Several selected: each gets its own copy on that side, one undo step.
  const n = await t((x) => x.elementCount());
  await page.click('.md-qc-handle[data-side="bottom"]', { modifiers: ["Alt"] });
  await waitFor(async () => (await t((x) => x.elementCount())) === n + 6, "two copies (shape + label) and two arrows");
  scene = await call("get_scene");
  const fromG = scene.elements.filter((e) => e.type === "arrow" && (e.from === "g1" || e.from === "g2"));
  assert.equal(fromG.length, 2, "one arrow from each selected shape");
  assert.deepEqual(fromG.map((a) => el(a.to).label).sort(), ["One 2", "Two 2"], "each copy is labelled after its own source");
  assert.ok(fromG.every((a) => el(a.to).y > 660), "both copies below");
  assert.equal(await t((x) => x.selectedCount()), 2, "both copies are selected");
  await call("undo");
  await waitFor(async () => (await t((x) => x.elementCount())) === n, "one undo removes both copies");
  await call("select", { ids: ["g1", "g2"] });
  await waitFor(async () => (await qcHandles()).length === 4, "handles again");
}
await call("group", { ids: ["g1", "g2"] }); // same selected ids, but now one unit
await waitFor(async () => (await page.locator('.md-qc-handle[data-units="1"]').count()) === 4, "grouping the selection: handles for the one group");
const gCount = await t((x) => x.elementCount());
// Connected: the arrow leaves from the member on the clicked side, not through the other one.
await clickRightHandle(["Alt"]);
await waitFor(async () => (await t((x) => x.elementCount())) === gCount + 5, "group copied (2 shapes, 2 labels) plus an arrow");
scene = await call("get_scene");
const gArrow = scene.elements.find((e) => e.type === "arrow");
assert.equal(gArrow.from, "g2", "arrow starts at the right-hand member");
const gCopies = scene.elements.filter((e) => e.type === "rectangle" && e.id !== "g1" && e.id !== "g2").sort((a, b) => a.x - b.x);
assert.equal(gArrow.to, gCopies[0].id, "and ends at the left-hand member of the copy");
await call("undo");
await waitFor(async () => (await t((x) => x.elementCount())) === gCount, "group copy undone");
await call("select", { ids: ["g1", "g2"] });
await waitFor(async () => (await qcHandles()).length === 4, "handles again");
await clickRightHandle();
await waitFor(async () => (await t((x) => x.elementCount())) === gCount + 4, "both shapes and both labels copied");
scene = await call("get_scene");
const copies = scene.elements.filter((e) => e.type === "rectangle" && e.id !== "g1" && e.id !== "g2");
assert.equal(copies.length, 2);
assert.ok(copies[0].groupIds?.length && copies[0].groupIds[0] === copies[1].groupIds?.[0], "the copies are a group of their own");
assert.ok(!copies[0].groupIds.includes(el("g1").groupIds[0]), "...not the original's group");
await call("undo");
await waitFor(async () => (await t((x) => x.elementCount())) === gCount, "undone");
// Clearing the selection hides the handles again.
await call("select", { ids: [] });
await waitFor(async () => (await qcHandles()).length === 0, "no selection, no handles");

// A shape around the source is where it lives, not an obstacle: the copy stays inside it when there is room.
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "qcont", x: 700, y: 300, width: 420, height: 260 },
    { type: "rectangle", id: "qin", x: 730, y: 330, width: 80, height: 60, label: "In" },
  ],
});
const within = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
// Resting on the empty inside of the box picks nothing (not the box); resting on the shape in it
// shows its handles with an outline that says whose they are.
await call("select", { ids: [] });
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
const emptyInside = await t((x) => x.toScreen(1000, 480));
await page.mouse.move(emptyInside.x - 20, emptyInside.y);
await page.mouse.move(emptyInside.x, emptyInside.y);
await sleep(1000);
assert.equal((await qcHandles()).length, 0, "the empty inside of a box that holds things shows no handles");
const onQin = await t((x) => x.toScreen(770, 360));
await page.mouse.move(onQin.x - 5, onQin.y);
await page.mouse.move(onQin.x, onQin.y);
await waitFor(async () => (await qcHandles()).length === 4, "resting on the shape inside the box shows its handles");
const outline = await page.$eval(".md-qc-outline", (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
const qinTopLeft = await t((x) => x.toScreen(730, 330));
assert.ok(Math.abs(outline.x - (qinTopLeft.x - 4)) < 3 && Math.abs(outline.y - (qinTopLeft.y - 4)) < 3, "the outline is around the shape that owns the handles");
await page.mouse.move(5, 5);
for (const side of ["bottom", "right"]) {
  // Let the handles of whatever was selected before (the undone copy) go away first, so the click lands on qin's.
  await call("select", { ids: [] });
  await waitFor(async () => (await qcHandles()).length === 0, "handles gone");
  await call("select", { ids: ["qin"] });
  await waitFor(async () => (await qcHandles()).length === 4, `handles on the shape inside a container (${side})`);
  const n = await t((x) => x.elementCount());
  await page.click(`.md-qc-handle[data-side="${side}"]`, { modifiers: ["Alt"] });
  await waitFor(async () => (await t((x) => x.elementCount())) === n + 3, `copy inside the container (${side})`);
  scene = await call("get_scene");
  const arrow = scene.elements.find((e) => e.type === "arrow" && e.from === "qin");
  const copy = el(arrow.to);
  assert.ok(within(copy, el("qcont")), `the ${side} copy stays inside the container`);
  assert.deepEqual([el("qcont").x, el("qcont").y, el("qcont").width, el("qcont").height], [700, 300, 420, 260], "the container is not resized");
  await call("undo");
  await waitFor(async () => (await t((x) => x.elementCount())) === n, `${side} copy undone`);
}
// No room inside a small container: the copy goes outside it, as before.
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "qsmall", x: 700, y: 620, width: 110, height: 90 },
    { type: "rectangle", id: "qin2", x: 720, y: 640, width: 50, height: 30, label: "x" },
  ],
});
await call("select", { ids: [] });
await waitFor(async () => (await qcHandles()).length === 0, "handles gone");
await call("select", { ids: ["qin2"] });
await waitFor(async () => (await qcHandles()).length === 4, "handles in the small container");
const n2 = await t((x) => x.elementCount());
await page.click('.md-qc-handle[data-side="right"]', { modifiers: ["Alt"] });
await waitFor(async () => (await t((x) => x.elementCount())) === n2 + 3, "copy added beside the small container");
scene = await call("get_scene");
const arrow2 = scene.elements.find((e) => e.type === "arrow" && e.from === "qin2");
assert.ok(!within(el(arrow2.to), el("qsmall")) && el(arrow2.to).x >= 810, "with no room inside, the copy goes outside");
await call("undo");
await call("select", { ids: [] });

// ⌘-click: connect to something already there. A line follows the pointer; the target gets an outline.
await call("add_elements", { elements: [{ type: "rectangle", id: "lkT", x: 300, y: 700, width: 140, height: 70, label: "Target" }] });
await page.mouse.move(5, 5); // a pointer resting on another shape would show that one's handles instead
await call("select", { ids: [] });
await waitFor(async () => (await qcHandles()).length === 0, "old handles gone");
await call("select", { ids: ["qin"] });
await waitFor(async () => (await qcHandles()).length === 4, "handles for linking");
const lkCount = await t((x) => x.elementCount());
await page.click('.md-qc-handle[data-side="bottom"]', { modifiers: ["ControlOrMeta"] });
await page.waitForSelector(".md-qc-linkmode");
assert.equal((await qcHandles()).length, 0, "handles hide while picking the target");
const lkCenter = await t((x) => x.toScreen(370, 735));
await page.mouse.move(lkCenter.x - 30, lkCenter.y - 30);
await page.mouse.move(lkCenter.x, lkCenter.y);
await page.waitForSelector(".md-qc-target");
await page.mouse.click(lkCenter.x, lkCenter.y);
await waitFor(async () => !(await page.$(".md-qc-linkmode")), "link mode ends");
await waitFor(async () => (await t((x) => x.elementCount())) === lkCount + 1, "only an arrow is added");
scene = await call("get_scene");
const lkArrow = scene.elements.find((e) => e.type === "arrow" && e.from === "qin" && e.to === "lkT");
assert.ok(lkArrow, "a bound arrow from the source to the chosen shape: " + JSON.stringify(scene.elements.filter((e) => e.type === "arrow")));
await call("undo");
await waitFor(async () => (await t((x) => x.elementCount())) === lkCount, "one undo removes the link");
// Esc cancels; a click on empty canvas adds a bend point (Backspace takes it back); right-click cancels.
await call("select", { ids: ["qin"] });
await waitFor(async () => (await qcHandles()).length === 4, "handles again");
await page.click('.md-qc-handle[data-side="right"]', { modifiers: ["ControlOrMeta"] });
await page.waitForSelector(".md-qc-linkmode");
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-qc-linkmode")), "Esc cancels linking");
await waitFor(async () => (await qcHandles()).length === 4, "handles back after cancelling");
await page.click('.md-qc-handle[data-side="right"]', { modifiers: ["ControlOrMeta"] });
await page.waitForSelector(".md-qc-linkmode");
const emptySpot = await t((x) => x.toScreen(1000, 480)); // empty inside of the big box
await page.mouse.move(emptySpot.x, emptySpot.y);
await page.mouse.click(emptySpot.x, emptySpot.y);
await waitFor(async () => (await page.locator(".md-qc-wp").count()) === 1, "a click on empty canvas adds a bend point");
await page.keyboard.press("Backspace");
await waitFor(async () => (await page.locator(".md-qc-wp").count()) === 0, "Backspace removes it");
await page.mouse.click(emptySpot.x, emptySpot.y, { button: "right" });
await waitFor(async () => !(await page.$(".md-qc-linkmode")), "right-click cancels");
await sleep(200);
assert.equal(await page.$(".context-menu"), null, "...without opening Excalidraw's context menu");
assert.equal(await t((x) => x.elementCount()), lkCount, "nothing added when cancelled");
await call("select", { ids: [] });

step("Quick connect: preview, right-click menu, lines, link bar, drag to drop, shapes in the picker, keyboard, Tab, edit label");
await call("new_drawing", { title: "QC more" });
await page.evaluate(() => localStorage.removeItem("mydraw.linkStyle"));
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "mA", x: 300, y: 400, width: 140, height: 70, label: "web-1" },
    { type: "rectangle", id: "mB", x: 700, y: 600, width: 140, height: 70, label: "db" },
  ],
});
{
  const selectOnly = async (id) => {
    await page.mouse.move(5, 5);
    await call("select", { ids: [] });
    await waitFor(async () => (await qcHandles()).length === 0, "no handles");
    await call("select", { ids: [id] });
    await waitFor(async () => (await qcHandles()).length === 4, `handles on ${id}`);
    await page.evaluate(() => document.querySelector('.md-drawing:not([style*="display: none"]) .excalidraw')?.focus());
  };
  const handleAt = (side) => page.$eval(`.md-qc-handle[data-side="${side}"]`, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const count = () => t((x) => x.elementCount());
  const arrowFull = async (a) => (await call("get_element", { id: a.id }))[0].element;

  // Hovering a handle previews where the copy goes (Option: with its arrow).
  await selectOnly("mA");
  let h = await handleAt("right");
  await page.mouse.move(h.x - 10, h.y);
  await page.mouse.move(h.x, h.y);
  await page.waitForSelector(".md-qc-ghost .md-qc-ghost-box");
  assert.equal(await page.locator(".md-qc-ghost .md-qc-ghost-path").count(), 0, "a plain copy has no arrow in the preview");
  await page.keyboard.down("Alt");
  await waitFor(async () => (await page.locator(".md-qc-ghost .md-qc-ghost-path").count()) === 1, "Option previews the arrow too");
  await page.keyboard.up("Alt");
  await page.mouse.move(5, 5);
  await waitFor(async () => !(await page.$(".md-qc-ghost")), "the preview goes when the pointer leaves the handle");

  // Right-click: the menu; "Straight line" links with a plain line.
  const n0 = await count();
  h = await handleAt("right");
  await page.mouse.click(h.x, h.y, { button: "right" });
  await page.waitForSelector(".md-qc-menu");
  await sleep(150);
  assert.equal(await page.$(".context-menu"), null, "Excalidraw's context menu stays closed");
  await page.screenshot({ path: path.join(shots, "quick-menu.png") });
  await page.click('.md-qc-menu-item[data-item="line"]');
  await page.waitForSelector('.md-qc-linkmode[data-routing="straight"]');
  const onB = await t((x) => x.toScreen(770, 635));
  await page.mouse.move(onB.x - 10, onB.y - 10);
  await page.mouse.move(onB.x, onB.y);
  await page.waitForSelector(".md-qc-target");
  await page.mouse.click(onB.x, onB.y);
  await waitFor(async () => !(await page.$(".md-qc-linkmode")), "link mode ends");
  scene = await call("get_scene");
  const line = scene.elements.find((e) => e.type === "arrow" && e.from === "mA" && e.to === "mB");
  assert.ok(line, "a line from A to B");
  const lineFull = await arrowFull(line);
  assert.equal(lineFull.endArrowhead, null, "a line has no arrowhead");
  assert.equal(lineFull.startArrowhead, null);
  assert.equal(lineFull.elbowed, false, "straight");
  await call("undo");
  await waitFor(async () => (await count()) === n0, "line undone");

  // Connected copies use the same style (a plain straight line now); the label counts up.
  await selectOnly("mA");
  await page.click('.md-qc-handle[data-side="bottom"]', { modifiers: ["Alt"] });
  await waitFor(async () => (await count()) === n0 + 3, "connected copy");
  scene = await call("get_scene");
  const cArrow = scene.elements.find((e) => e.type === "arrow" && e.from === "mA");
  assert.equal(el(cArrow.to).label, "web-2", "label counted up");
  assert.equal((await arrowFull(cArrow)).endArrowhead, null, "the copy's link is a line, like the last link style");
  await call("undo");
  await waitFor(async () => (await count()) === n0, "undone");

  // An icon whose caption is still the stencil's name ("EC2") keeps it on copies.
  {
    const rtr = (await call("search_stencils", { query: "testrouter" })).items[0];
    const iconNode = (await call("place_stencil", { id: rtr.id, x: 1000, y: 400 })).node;
    scene = await call("get_scene");
    assert.equal(el(iconNode).label, rtr.name, "caption = stencil name");
    const before = await count();
    await selectOnly(iconNode);
    await page.click('.md-qc-handle[data-side="right"]', { modifiers: ["Alt"] });
    await waitFor(async () => (await count()) > before, "icon copied");
    scene = await call("get_scene");
    const iArrow = scene.elements.find((e) => e.type === "arrow" && e.from === iconNode);
    assert.equal(el(iArrow.to).label, rtr.name, "an icon's own name is not counted up: " + el(iArrow.to).label);
    await call("undo");
    await call("delete_elements", { ids: [iconNode] });
    await waitFor(async () => (await count()) === n0, "icon removed");
  }

  // The link bar sets the style by mouse.
  await selectOnly("mA");
  await page.click('.md-qc-handle[data-side="right"]', { modifiers: ["ControlOrMeta"] });
  await page.waitForSelector(".md-qc-link-bar");
  await page.click('.md-qc-link-opt[data-routing="curved"]');
  await page.click('.md-qc-link-opt[data-heads="end"]');
  await page.waitForSelector('.md-qc-linkmode[data-routing="curved"]');
  assert.ok(await page.$(".md-qc-linkmode"), "clicking the bar keeps linking");
  await page.keyboard.press("Escape");
  await waitFor(async () => !(await page.$(".md-qc-linkmode")), "Esc ends");
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("mydraw.linkStyle"))).routing, "curved", "the bar's choice is remembered");
  await page.evaluate(() => localStorage.removeItem("mydraw.linkStyle"));

  // Dashed in the menu sticks without picking a row: the next copy's link is dashed.
  await selectOnly("mA");
  h = await handleAt("right");
  await page.mouse.click(h.x, h.y, { button: "right" });
  await page.waitForSelector(".md-qc-menu");
  assert.ok(await page.$('.md-qc-menu-item.current[data-item="around"]'), "the menu marks the style in use");
  await page.click('.md-qc-menu-chip[data-chip="dashed"]');
  await page.keyboard.press("Escape");
  await waitFor(async () => !(await page.$(".md-qc-menu")), "menu closed");
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("mydraw.linkStyle"))).dashed, true, "Dashed is saved at once");
  await selectOnly("mA");
  await page.click('.md-qc-handle[data-side="bottom"]', { modifiers: ["Alt"] });
  await waitFor(async () => (await count()) === n0 + 3, "connected copy after closing the menu");
  scene = await call("get_scene");
  assert.equal((await arrowFull(scene.elements.find((e) => e.type === "arrow" && e.from === "mA"))).strokeStyle, "dashed", "the copy's link is dashed");
  await call("undo");
  await waitFor(async () => (await count()) === n0, "undone");
  await page.evaluate(() => localStorage.removeItem("mydraw.linkStyle"));

  // Drag a handle to empty canvas: a connected copy there. Onto a shape: connects to it.
  await selectOnly("mA");
  h = await handleAt("right");
  const drop = await t((x) => x.toScreen(1000, 430));
  await page.mouse.move(h.x, h.y);
  await page.mouse.down();
  await page.mouse.move(drop.x, drop.y, { steps: 10 });
  await page.waitForSelector(".md-qc-ghost .md-qc-ghost-box");
  await page.waitForSelector(".md-qc-drag-hint");
  assert.equal(await page.textContent(".md-qc-drag-hint [data-drag-style]"), "Arrow around shapes", "the drag tip shows the link style");
  assert.match(await page.textContent(".md-qc-drag-hint"), /Right-click a “\+” to change the style/, "and how to change it");
  await page.mouse.up();
  await waitFor(async () => !(await page.$(".md-qc-drag-hint")), "the tip goes with the drag");
  await waitFor(async () => (await count()) === n0 + 3, "dropped a connected copy");
  scene = await call("get_scene");
  const dArrow = scene.elements.find((e) => e.type === "arrow" && e.from === "mA");
  const dropped = el(dArrow.to);
  assert.ok(Math.abs(dropped.x + dropped.width / 2 - 1000) < 3 && Math.abs(dropped.y + dropped.height / 2 - 430) < 3, "centred where it was dropped: " + JSON.stringify(dropped));
  await call("undo");
  await waitFor(async () => (await count()) === n0, "undone");
  await selectOnly("mA");
  h = await handleAt("right");
  await page.mouse.move(h.x, h.y);
  await page.mouse.down();
  await page.mouse.move(onB.x, onB.y, { steps: 10 });
  await page.waitForSelector(".md-qc-ghost .md-qc-ghost-target");
  await page.mouse.up();
  await waitFor(async () => (await count()) === n0 + 1, "dragging onto a shape adds only an arrow");
  scene = await call("get_scene");
  assert.ok(scene.elements.some((e) => e.type === "arrow" && e.from === "mA" && e.to === "mB"), "connected to B");
  await call("undo");
  await waitFor(async () => (await count()) === n0, "undone");

  // The picker's basic shapes: a diamond, its label open for typing.
  await selectOnly("mA");
  await page.click('.md-qc-handle[data-side="bottom"]', { modifiers: ["Shift"] });
  await page.waitForSelector('.md-qc-shape[data-shape="diamond"]');
  await page.click('.md-qc-shape[data-shape="diamond"]');
  try {
    // Diamond + arrow; + its label's text when the label editor (opened next) is already up.
    await waitFor(async () => { const n = await count(); return n === n0 + 2 || (n === n0 + 3 && !!(await t((x) => x.api().getAppState().editingTextElement))); }, "diamond + arrow");
  } catch (err) {
    console.log("DIAG", n0, await count(), JSON.stringify(await t((x) => { const st = x.api().getAppState(); return { tool: st.activeTool.type, sel: Object.keys(st.selectedElementIds), editing: !!st.editingTextElement }; })), await page.evaluate(() => [...document.querySelectorAll(".md-qc-search, .md-qc-shape, .md-toast")].map((e) => e.className + ":" + (e.textContent ?? "").slice(0, 60))));
    await page.screenshot({ path: path.join(shots, "diag-diamond.png") });
    throw err;
  }
  await waitFor(async () => !!(await t((x) => x.api().getAppState().editingTextElement)), "the new shape's label is open for typing");
  await page.keyboard.type("Ok?");
  await page.keyboard.press("Escape");
  await waitFor(async () => (await call("get_scene")).elements.some((e) => e.type === "diamond" && e.label === "Ok?"), "the typed label is on the diamond");
  await call("undo");
  await call("undo");
  await waitFor(async () => (await count()) === n0, "diamond undone");
  await selectOnly("mA");
  await page.click('.md-qc-handle[data-side="top"]', { modifiers: ["Shift"] });
  await page.click('.md-qc-shape[data-shape="cylinder"]');
  await waitFor(async () => (await call("get_scene")).elements.some((e) => e.type === "shape-node" && e.shape === "cylinder"), "a cylinder shape node");
  await call("undo");
  await waitFor(async () => (await count()) === n0, "cylinder undone");

  // Keyboard: ⌥⌘→ twice builds a chain; Tab walks along it.
  await selectOnly("mA");
  await page.keyboard.press("Alt+ControlOrMeta+ArrowRight");
  await waitFor(async () => (await count()) === n0 + 3, "first keyboard copy");
  await page.keyboard.press("Alt+ControlOrMeta+ArrowRight");
  await waitFor(async () => (await count()) === n0 + 6, "second keyboard copy, from the first");
  scene = await call("get_scene");
  const labels = scene.elements.filter((e) => e.type === "rectangle").map((e) => e.label);
  assert.ok(labels.includes("web-2") && labels.includes("web-3"), "web-2 and web-3: " + labels);
  const w2 = scene.elements.find((e) => e.label === "web-2");
  const w3 = scene.elements.find((e) => e.label === "web-3");
  assert.ok(scene.elements.some((e) => e.type === "arrow" && e.from === w2.id && e.to === w3.id), "the second copy hangs off the first");
  await selectOnly("mA");
  await page.keyboard.press("Tab");
  await waitFor(async () => (await t((x) => Object.keys(x.api().getAppState().selectedElementIds))).includes(w2.id), "Tab selects the connected shape");
  await page.keyboard.press("Tab");
  await waitFor(async () => (await t((x) => Object.keys(x.api().getAppState().selectedElementIds))).includes(w3.id), "Tab again walks on");
  await page.keyboard.press("Shift+Tab");
  await waitFor(async () => (await t((x) => Object.keys(x.api().getAppState().selectedElementIds))).includes(w2.id), "Shift+Tab walks back");
  await call("undo");
  await call("undo");
  await waitFor(async () => (await count()) === n0, "keyboard copies undone");

  // Setting: open the label for typing after every add.
  await page.evaluate(() => window.mydraw.updateSettings({ quickConnect: { editLabel: true } }));
  await waitFor(async () => (await getSettings()).quickConnect.editLabel === true, "editLabel saved");
  await selectOnly("mA");
  await page.click('.md-qc-handle[data-side="bottom"]', { modifiers: ["Alt"] });
  await waitFor(async () => !!(await t((x) => x.api().getAppState().editingTextElement)), "label open after Option-click");
  await page.keyboard.press("Escape");
  await call("undo");
  // The drag tip can be turned off.
  await page.evaluate(() => window.mydraw.updateSettings({ quickConnect: { dragHint: false } }));
  await waitFor(async () => (await getSettings()).quickConnect.dragHint === false, "dragHint off saved");
  await selectOnly("mA");
  {
    const hh = await handleAt("right");
    const far = await t((x) => x.toScreen(1000, 430));
    await page.mouse.move(hh.x, hh.y);
    await page.mouse.down();
    await page.mouse.move(far.x, far.y, { steps: 10 });
    await page.waitForSelector(".md-qc-ghost .md-qc-ghost-box");
    assert.equal(await page.$(".md-qc-drag-hint"), null, "no drag tip when turned off");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await count(), n0, "Esc cancelled the drag");
  }
  await page.evaluate(() => window.mydraw.updateSettings({ quickConnect: {} }));
  await waitFor(async () => (await getSettings()).quickConnect.editLabel === false, "back to the defaults");
  assert.equal((await getSettings()).quickConnect.dragHint, true, "the drag tip is on by default");
  await call("select", { ids: [] });
}

step("Phase 7: ⌘-link routes around shapes: preview, sides, bend points, styles, drag, chaining, free end; route_around");
await call("new_drawing", { title: "Route around" });
await page.evaluate(() => localStorage.removeItem("mydraw.linkStyle"));
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "rA", x: 300, y: 400, width: 120, height: 60, label: "A" },
    { type: "rectangle", id: "rB", x: 900, y: 400, width: 120, height: 60, label: "B" },
    { type: "rectangle", id: "rWall", x: 600, y: 300, width: 60, height: 260, label: "Wall" },
  ],
});
const absPts = (a) => a.points.map(([x, y]) => ({ x: a.x + x, y: a.y + y }));
const crossesBox = (pts, b) =>
  pts.some((p, i) => {
    if (!i) return false;
    const q = pts[i - 1];
    const inX = (x) => x > b.x + 1 && x < b.x + b.width - 1;
    const inY = (y) => y > b.y + 1 && y < b.y + b.height - 1;
    if (Math.abs(p.y - q.y) < 0.5) return inY(p.y) && Math.max(p.x, q.x) > b.x + 1 && Math.min(p.x, q.x) < b.x + b.width - 1;
    if (Math.abs(p.x - q.x) < 0.5) return inX(p.x) && Math.max(p.y, q.y) > b.y + 1 && Math.min(p.y, q.y) < b.y + b.height - 1;
    for (let k = 1; k < 20; k++) if (inX(q.x + ((p.x - q.x) * k) / 20) && inY(q.y + ((p.y - q.y) * k) / 20)) return true;
    return false;
  });
const elFull = async (id) => (await call("get_element", { id }))[0].element;
const arrowsNow = async () => (await call("get_scene")).elements.filter((e) => e.type === "arrow");
const screenOf = (x, y) => t((h, p) => h.toScreen(p[0], p[1]), [x, y]);
const startLinkFrom = async (id, side) => {
  await page.mouse.move(5, 5);
  await call("select", { ids: [] });
  await waitFor(async () => (await qcHandles()).length === 0, "no handles before selecting");
  await call("select", { ids: [id] });
  await waitFor(async () => (await qcHandles()).length === 4, `handles on ${id}`);
  await page.click(`.md-qc-handle[data-side="${side}"]`, { modifiers: ["ControlOrMeta"] });
  await page.waitForSelector(".md-qc-linkmode");
};
const pointAt = async (x, y) => {
  const s = await screenOf(x, y);
  await page.mouse.move(s.x - 6, s.y - 6);
  await page.mouse.move(s.x, s.y);
  return s;
};

// 1) Around the wall, with a live preview of the real route.
await startLinkFrom("rA", "right");
const bCenter = await pointAt(960, 430);
await page.waitForSelector(".md-qc-target");
await waitFor(async () => (await page.$eval(".md-qc-path", (e) => e.getAttribute("d")))?.split("L").length > 2, "the preview shows a bent route, not a straight line");
await page.screenshot({ path: path.join(shots, "link-preview.png") });
await page.mouse.click(bCenter.x, bCenter.y);
await waitFor(async () => !(await page.$(".md-qc-linkmode")), "linking ends after connecting");
let ra = (await arrowsNow())[0];
assert.ok(ra && ra.from === "rA" && ra.to === "rB", "arrow from A to B");
let raFull = await elFull(ra.id);
assert.ok(raFull.elbowed, "a native elbow arrow");
assert.ok(raFull.fixedSegments?.length >= 1, "its middle segments are fixed (they survive moves)");
assert.equal(raFull.customData?.mydrawAvoid, true);
scene = await call("get_scene");
assert.ok(!crossesBox(absPts(raFull), el("rWall")), "the arrow goes around the wall");

// 2) Moving a shape: the agent's move re-routes around shapes; a mouse drag keeps the fixed middle.
const endBefore = absPts(raFull).at(-1);
const bBefore = el("rB");
await call("move", { ids: ["rB"], dy: 120 });
raFull = await elFull(ra.id);
scene = await call("get_scene");
assert.equal(raFull.endBinding?.elementId, "rB", "still bound after moving B");
assert.ok(!crossesBox(absPts(raFull), el("rWall")), "re-routed around the wall after the move");
const raEnd = absPts(raFull).at(-1);
assert.ok(
  Math.abs(raEnd.x - el("rB").x - (endBefore.x - bBefore.x)) < 2 && Math.abs(raEnd.y - el("rB").y - (endBefore.y - bBefore.y)) < 2,
  "still arrives at the same place on B after the move: " + JSON.stringify([endBefore, raEnd]),
);
const bNow = await screenOf(960, 550);
await page.mouse.move(bNow.x, bNow.y);
await page.mouse.down();
await page.mouse.move(bNow.x + 40, bNow.y + 30, { steps: 6 });
await page.mouse.up();
await sleep(300);
raFull = await elFull(ra.id);
assert.equal(raFull.endBinding?.elementId, "rB", "still bound after dragging B");
assert.ok(raFull.elbowed && raFull.points.length >= 3, "still an elbow arrow after the drag");
await call("select", { ids: [] });

// 3) Choosing the target side (near its top edge) and a bend point.
scene = await call("get_scene");
const rbBox = el("rB");
await startLinkFrom("rA", "bottom");
await pointAt(450, 720); // empty canvas below: a bend point
const wpScreen = await screenOf(450, 720);
await page.mouse.click(wpScreen.x, wpScreen.y);
await waitFor(async () => (await page.locator(".md-qc-wp").count()) === 1, "bend point added");
const topOfB = await pointAt(rbBox.x + rbBox.width * 0.75, rbBox.y + 3);
await page.waitForSelector(".md-qc-port");
await page.screenshot({ path: path.join(shots, "link-preview-bend-side.png") });
await page.mouse.click(topOfB.x, topOfB.y);
await waitFor(async () => (await arrowsNow()).length === 2, "second arrow");
const rb2 = (await arrowsNow()).find((a) => a.id !== ra.id);
const rb2Full = await elFull(rb2.id);
const rb2Pts = absPts(rb2Full);
const onRoute = (pts, x, y) =>
  pts.some((p, i) => {
    if (!i) return false;
    const q = pts[i - 1];
    const within = (v, a, b) => v >= Math.min(a, b) - 1.5 && v <= Math.max(a, b) + 1.5;
    return within(x, p.x, q.x) && within(y, p.y, q.y) && (Math.abs(p.x - q.x) < 0.5 || Math.abs(p.y - q.y) < 0.5);
  });
assert.ok(onRoute(rb2Pts, 450, 720), "the route passes through the bend point: " + JSON.stringify(rb2Pts));
const last = rb2Pts.at(-1);
assert.ok(last.y < rbBox.y + 1, "it arrives on B's top side, as pointed at");
assert.ok(Math.abs(last.x - (rbBox.x + rbBox.width * 0.75)) < 2, "at the quarter point nearest the pointer");

await page.mouse.move(5, 5);
await page.screenshot({ path: path.join(shots, "link-created.png") });
// 4) Style keys: straight arrows, then a free end with a double-click.
await startLinkFrom("rA", "top");
await page.keyboard.press("r");
await page.keyboard.press("r");
await waitFor(async () => (await page.textContent(".md-qc-link-keys"))?.includes("Straight"), "R cycles to straight");
const cOnWall = await pointAt(630, 430);
await page.mouse.click(cOnWall.x, cOnWall.y);
await waitFor(async () => (await arrowsNow()).length === 3, "straight arrow added");
const straight = (await arrowsNow()).find((a) => a.to === "rWall");
assert.equal((await elFull(straight.id)).elbowed, false, "straight style is not an elbow");
await page.evaluate(() => localStorage.removeItem("mydraw.linkStyle"));
await startLinkFrom("rA", "left");
const freeSpot = await pointAt(500, 780); // clear canvas (the properties panel covers the left side)
await page.mouse.dblclick(freeSpot.x, freeSpot.y);
await waitFor(async () => (await arrowsNow()).length === 4, "free-ended arrow added");
const free = (await arrowsNow()).find((a) => !a.to && a.from === "rA");
assert.ok(free, "a double-click on empty canvas ends the arrow there, unattached");

// 5) ⌘-drag from a handle onto a target; Shift-click keeps linking.
await page.mouse.move(5, 5);
await call("select", { ids: [] });
await waitFor(async () => (await qcHandles()).length === 0, "no handles");
await call("select", { ids: ["rWall"] });
await waitFor(async () => (await qcHandles()).length === 4, "handles on the wall");
const wallRight = await page.$eval('.md-qc-handle[data-side="right"]', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
const bDrop = await screenOf(rbBox.x + 60, rbBox.y + 30);
await page.keyboard.down("ControlOrMeta");
await page.mouse.move(wallRight.x, wallRight.y);
await page.mouse.down();
await page.mouse.move(bDrop.x, bDrop.y, { steps: 8 });
await page.mouse.up();
await page.keyboard.up("ControlOrMeta");
await waitFor(async () => (await arrowsNow()).some((a) => a.from === "rWall" && a.to === "rB"), "⌘-drag from a handle onto B connects");
const before5 = (await arrowsNow()).length;
await startLinkFrom("rWall", "bottom");
const aAgain = await pointAt(360, 430);
await page.keyboard.down("Shift");
await page.mouse.click(aAgain.x, aAgain.y);
await page.keyboard.up("Shift");
await waitFor(async () => (await arrowsNow()).length === before5 + 1, "Shift-click connects...");
assert.ok(await page.$(".md-qc-linkmode"), "...and keeps linking from the same shape");
const bAgain = await pointAt(rbBox.x + 60, rbBox.y + 30);
await page.mouse.click(bAgain.x, bAgain.y);
await waitFor(async () => (await arrowsNow()).length === before5 + 2, "second link from the same shape");
await waitFor(async () => !(await page.$(".md-qc-linkmode")), "a plain click ends linking");

// 6) Existing arrows: the palette command and the MCP tools route them around shapes.
await call("delete_elements", { ids: (await arrowsNow()).map((a) => a.id) });
await call("move", { ids: ["rB"], x: 900, y: 400 });
const through = (await call("connect", { from: "rA", to: "rB" })).id;
scene = await call("get_scene");
assert.ok(crossesBox(absPts(await elFull(through)), el("rWall")), "a plain straight arrow crosses the wall");
await call("select", { ids: [through] });
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Shift+P`);
await page.fill(".md-pal-input", "route arrows around");
await page.keyboard.press("Enter");
await waitFor(async () => !crossesBox(absPts(await elFull(through)), el("rWall")), "the palette command routes it around the wall");
await call("undo");
await waitFor(async () => crossesBox(absPts(await elFull(through)), el("rWall")), "one undo puts it back");
await call("route_around", { ids: [through] });
assert.ok(!crossesBox(absPts(await elFull(through)), el("rWall")), "MCP route_around");
const avoided = (await call("connect", { from: "rB", to: "rA", avoid: true })).id;
assert.ok(!crossesBox(absPts(await elFull(avoided)), el("rWall")), "MCP connect with avoid:true");
assert.equal((await callRaw("route_around", { ids: ["rA"] })).isError, true, "only arrows");
// auto_layout keeps arrows that go around shapes doing so (and their Excalidraw segments match the new route).
await call("auto_layout");
const avoidedAfter = await elFull(avoided);
assert.equal(avoidedAfter.customData?.mydrawAvoid, true, "still routed around shapes after auto_layout");
assert.ok((avoidedAfter.fixedSegments ?? []).every((f) => f.index >= 2 && f.index <= avoidedAfter.points.length - 2), "fixed segments fit the new route");
await call("select", { ids: [] });

step("Phase 7: ⌘-link between shapes side by side (slightly out of line) or stacked close together draws a straight arrow");
await call("new_drawing", { title: "Straight link" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "s1", x: 300, y: 400, width: 64, height: 64 },
    { type: "rectangle", id: "s2", x: 520, y: 406, width: 64, height: 64 }, // 6px lower
    { type: "rectangle", id: "s3", x: 760, y: 396, width: 64, height: 64 }, // 4px higher than s1
    { type: "rectangle", id: "s4", x: 300, y: 500, width: 64, height: 64 }, // right below s1, only 36px apart
  ],
});
for (const [from, to, how, side] of [["s1", "s2", "auto", "right"], ["s2", "s3", "side", "right"], ["s1", "s4", "auto", "bottom"]]) {
  await startLinkFrom(from, side);
  scene = await call("get_scene");
  const tb = el(to);
  // auto: over the middle of the target; side: near its left edge (an explicit side).
  const aim = how === "auto" ? await pointAt(tb.x + tb.width / 2, tb.y + tb.height / 2) : await pointAt(tb.x + 3, tb.y + tb.height / 2);
  await page.waitForSelector(".md-qc-target");
  await page.mouse.click(aim.x, aim.y);
  await waitFor(async () => (await arrowsNow()).some((a) => a.from === from && a.to === to), `arrow ${from} -> ${to}`);
  const arrow = (await arrowsNow()).find((a) => a.from === from && a.to === to);
  const pts = absPts(await elFull(arrow.id));
  assert.equal(pts.length, 2, `${from} -> ${to} (${how}) is one straight segment: ` + JSON.stringify(pts));
  assert.ok(side === "right" ? Math.abs(pts[0].y - pts[1].y) < 0.5 : Math.abs(pts[0].x - pts[1].x) < 0.5, "and straight across");
}
await call("select", { ids: [] });

step("Phase 7: diagram lint (⌥⌘L): rules over MCP, fix:true is one undo step, panel rows select and fix");
await call("new_drawing", { title: "Lint" });
await call("add_elements", {
  elements: [
    // Below the toolbars. "lb" overlaps "la"; the free arrow ends 20px left of "lc".
    { type: "rectangle", id: "la", x: 300, y: 320, width: 160, height: 80, label: "Web" },
    { type: "rectangle", id: "lb", x: 420, y: 350, width: 160, height: 80, label: "App" },
    { type: "rectangle", id: "lc", x: 800, y: 320, width: 160, height: 80, label: "DB" },
    { type: "arrow", id: "lar", x: 650, y: 360, points: [[0, 0], [130, 0]] },
    { type: "rectangle", id: "lu", x: 300, y: 560, width: 120, height: 60 },
    { type: "rectangle", id: "ld", x: 800, y: 560, width: 160, height: 80, label: "Cache", strokeColor: "#123457" },
  ],
});
await call("update_elements", { updates: [{ id: "la", data: { ip: "10.0.0.1" } }, { id: "lb", data: { ip: "10.0.0.2" } }] });
let lint = await call("lint_diagram");
const hasIssue = (r, rule, id) => r.issues.some((i) => i.rule === rule && i.id === id);
assert.ok(lint.issues.some((i) => i.rule === "overlap" && [i.id, i.other].sort().join() === "la,lb"), "overlap reported");
const freeArrow = lint.issues.find((i) => i.rule === "unconnected-arrow" && i.id === "lar");
assert.ok(freeArrow && freeArrow.ends.join() === "start,end" && freeArrow.fix?.end === "lc" && !freeArrow.fix.start, "free arrow, end can attach to DB");
assert.ok(hasIssue(lint, "unlabeled-node", "lu"), "unlabeled node reported");
assert.ok(hasIssue(lint, "missing-ip", "lc") && hasIssue(lint, "missing-ip", "ld") && !hasIssue(lint, "missing-ip", "la"), "missing IPs reported");
const offColor = lint.issues.find((i) => i.rule === "off-palette-color" && i.id === "ld");
assert.ok(offColor && offColor.fix?.property === "strokeColor", "off-palette color reported");
assert.equal(lint.issues[0].severity, "warning", "warnings first");
assert.equal(lint.summary.overlap, 1);
assert.deepEqual((await call("lint_diagram", { rules: ["missing-ip"] })).issues.map((i) => i.rule).filter((r) => r !== "missing-ip"), [], "rules limit the check");
assert.equal((await callRaw("lint_diagram", { rules: ["nope"] })).isError, true, "unknown rules are refused");
const fixedLint = await call("lint_diagram", { fix: true });
assert.ok(fixedLint.fixed >= 2, "fixes applied");
assert.ok(!fixedLint.issues.some((i) => i.rule === "off-palette-color"), "colors snapped");
assert.ok(hasIssue(fixedLint, "overlap", "lb") || hasIssue(fixedLint, "overlap", "la"), "overlaps are left alone");
const [ldFixed] = await call("get_element", { id: "ld" });
assert.equal(ldFixed.element.strokeColor, offColor.fix.color, "stroke snapped to the nearest palette color");
let [larFull] = await call("get_element", { id: "lar" });
assert.equal(larFull.element.endBinding?.elementId, "lc", "arrow end bound to DB");
assert.ok((await call("get_element", { id: "lc" }))[0].element.boundElements.some((b) => b.id === "lar"), "DB lists the arrow");
await call("undo");
await waitFor(async () => (await call("get_element", { id: "ld" }))[0].element.strokeColor === "#123457", "ONE undo restores the color");
[larFull] = await call("get_element", { id: "lar" });
assert.ok(!larFull.element.endBinding, "and unbinds the arrow");

// The panel: open with ⌥⌘L, click a row to select its element, fix all from the panel.
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Alt+KeyL`);
await page.waitForSelector(".md-lint");
await waitFor(async () => (await page.locator(".md-lint-row").count()) >= 6, "lint rows listed");
assert.ok(await page.isVisible('.md-lint-row[data-rule="unconnected-arrow"] .md-lint-fix'), "fixable row has a Fix button");
await page.click('.md-lint-row[data-rule="unlabeled-node"][data-id="lu"]');
await waitFor(async () => (await t((x) => x.appStateValue("selectedElementIds")))?.lu === true, "clicking a row selects the element");
await page.click(".md-lint-fixall");
await waitFor(async () => (await page.locator(".md-lint-fix").count()) === 0, "fixable rows gone");
assert.equal(await page.locator('.md-lint-row[data-rule="off-palette-color"]').count(), 0);
assert.equal(await page.locator('.md-lint-row[data-rule="unconnected-arrow"][data-id="lar"]').count(), 1, "arrow start is still free (nothing near)");
assert.equal((await call("get_element", { id: "lar" }))[0].element.endBinding?.elementId, "lc", "panel fix bound the arrow");
assert.ok(await page.isVisible('.md-lint-row[data-rule="overlap"]'), "unfixable rows stay");
await call("delete_elements", { ids: ["la", "lb", "lc", "lar", "lu", "ld"] });
await page.waitForSelector(".md-lint-empty >> text=No problems found");
await page.keyboard.press(`${MOD}+Alt+KeyL`);
await waitFor(async () => !(await page.$(".md-lint")), "lint panel toggles closed");

// ---------- Phase 8: data features ----------
step("Phase 8: properties panel edits a node's hostname/IP/role; get_inventory and set_properties agree");
await call("new_drawing", { title: "Props" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "p1", x: 300, y: 300, width: 160, height: 80, label: "Core" },
    { type: "rectangle", id: "p2", x: 700, y: 300, width: 160, height: 80, label: "Edge" },
  ],
});
await call("select", { ids: ["p1"] });
const propInput = (key) => `.md-props [data-prop="${key}"]`;
// Properties starts collapsed and sits last in the panel (data, not style).
await page.waitForSelector(".md-props.md-collapsed", { timeout: 10000 });
assert.equal(await page.evaluate(() => {
  const col = document.querySelector('.md-drawing:not([style*="display: none"]) .App-menu__left');
  const shown = [...col.querySelectorAll("fieldset")].filter((f) => f.offsetParent && !f.parentElement.closest("fieldset"));
  shown.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  return shown[shown.length - 1]?.classList.contains("md-props");
}), true, "Properties is the last panel section");
await page.click(".md-props legend .md-legend-text");
await page.waitForSelector(propInput("ip"), { timeout: 10000 });
await page.fill(propInput("ip"), "10.0.0.1");
await page.fill(propInput("hostname"), "core-1");
await page.press(propInput("hostname"), "Enter");
await waitFor(async () => {
  const d = (await call("get_element", { id: "p1" }))[0].element.customData ?? {};
  return d.ip === "10.0.0.1" && d.hostname === "core-1";
}, "typing in the panel stores ip and hostname");
await page.fill(propInput("role"), "core switch");
await page.press(propInput("role"), "Tab");
await waitFor(async () => (await call("get_element", { id: "p1" }))[0].element.customData?.role === "core switch", "blur commits");
let inv = await call("get_inventory");
let core = inv.nodes.find((n) => n.name === "Core");
assert.equal(core.ip, "10.0.0.1");
assert.equal(core.hostname, "core-1");
assert.equal(core.role, "core switch");
assert.ok(inv.columns.includes("vlan") && inv.columns.includes("owner"));

await call("set_properties", { id: "p2", properties: { ip: "10.0.0.2", rack: "A1", vlan: "20" } });
inv = await call("get_inventory");
const edge = inv.nodes.find((n) => n.name === "Edge");
assert.deepEqual([edge.ip, edge.vlan, edge.extra.rack], ["10.0.0.2", "20", "A1"]);
await call("select", { ids: ["p2"] });
await waitFor(async () => (await page.inputValue(propInput("ip"))) === "10.0.0.2", "panel follows the selection");
// Typed-but-uncommitted text in one field survives an outside edit of another field.
await page.fill(propInput("owner"), "draft owner");
await call("set_properties", { id: "p2", properties: { ip: null, role: "edge router" } });
await waitFor(async () => (await page.inputValue(propInput("ip"))) === "" && (await page.inputValue(propInput("role"))) === "edge router", "panel shows an MCP edit without reselecting");
assert.equal(await page.inputValue(propInput("owner")), "draft owner", "text being typed is kept");
await page.fill(propInput("owner"), "");
assert.equal((await call("get_inventory")).nodes.find((n) => n.name === "Edge").ip, "");
assert.equal((await callRaw("set_properties", { id: "p2", properties: { mydrawNode: "x" } })).isError, true, "reserved keys refused");
await page.click(".md-props .md-collapse-btn");
await waitFor(async () => (await page.locator(".md-props [data-prop]").count()) === 0, "Properties collapses");
assert.equal(await page.textContent(".md-props .md-props-count"), "2 set", "collapsed title counts the filled fields (vlan, role)");
await page.screenshot({ path: path.join(shots, "props-collapsed.png") });
await call("select", { ids: ["p1"] });
await waitFor(async () => (await page.locator(".md-props.md-collapsed").count()) === 1, "stays collapsed for another shape");
await page.click(".md-props legend .md-legend-text");
await waitFor(async () => (await page.locator(".md-props [data-prop]").count()) > 0, "clicking the title expands it again");
await call("select", { ids: ["p1", "p2"] });
await waitFor(async () => !(await page.$(".md-props")), "no properties section for a multi-selection");

step("Phase 8: resting the pointer on a node shows its properties, without selecting it");
await call("select", { ids: [] });
const tipEl = (await call("get_element", { id: "p1" }))[0].element;
const tipAt = await screenOf(tipEl.x + tipEl.width / 2, tipEl.y + tipEl.height / 2);
await page.mouse.move(tipAt.x - 40, tipAt.y, { steps: 3 });
await page.mouse.move(tipAt.x, tipAt.y, { steps: 3 });
await page.waitForSelector(".md-proptip", { timeout: 5000 });
const tipText = await page.textContent(".md-proptip");
assert.ok(tipText.includes("10.0.0.1") && tipText.includes("core-1") && tipText.includes("core switch"), `tip lists the properties: ${tipText}`);
assert.ok(tipText.includes("Core"), "tip is titled with the node's label");
assert.equal(await t((x) => x.selectedCount()), 0, "hovering selects nothing");
await page.mouse.move(tipAt.x + 30, tipAt.y + 6);
await waitFor(async () => !(await page.$(".md-proptip")), "tip hides as soon as the pointer moves");
await call("select", { ids: ["p1"] });
await page.mouse.move(tipAt.x + 1, tipAt.y + 1, { steps: 2 });
await page.waitForTimeout(1200);
assert.ok(!(await page.$(".md-proptip")), "no tip on the selected shape (the Properties section shows it)");
await call("select", { ids: [] });

step("Phase 8: inventory table (⌥⌘T) lists nodes, filters, sorts, and edits the diagram");
await call("select", { ids: [] });
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Alt+KeyT`);
await page.waitForSelector(".md-inv");
const invNames = () => page.$$eval('.md-inv-cell[data-col="name"]', (els) => els.map((e) => e.value));
await waitFor(async () => (await invNames()).join() === "Core,Edge", "both nodes listed");
await page.fill(".md-inv-filter", "core");
await waitFor(async () => (await invNames()).join() === "Core", "filter narrows the rows");
assert.ok((await page.textContent(".md-inv-count")).includes("1 of 2"));
await page.fill(".md-inv-filter", "");
await page.fill('.md-inv-cell[data-row="p2"][data-col="ip"]', "10.0.0.20");
await page.press('.md-inv-cell[data-row="p2"][data-col="ip"]', "Enter");
await waitFor(async () => (await call("get_inventory")).nodes.find((n) => n.id === "p2").ip === "10.0.0.20", "ip edit reaches the diagram");
await page.fill('.md-inv-cell[data-row="p2"][data-col="name"]', "Edge-1");
await page.press('.md-inv-cell[data-row="p2"][data-col="name"]', "Enter");
await waitFor(async () => JSON.stringify(await call("get_scene")).includes("Edge-1"), "rename edits the label on the canvas");
await page.click('.md-inv-table th:has-text("IP")');
await waitFor(async () => (await invNames()).join() === "Core,Edge-1", "sorted by IP ascending");
await page.click('.md-inv-table th:has-text("IP")');
await waitFor(async () => (await invNames()).join() === "Edge-1,Core", "sorted by IP descending");
await page.click('.md-modal-actions button:text-is("Export CSV…")');
await page.waitForSelector(".md-export-options .md-seg button.on:text-is('CSV')", { timeout: 10000 });
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-export")), "export dialog closed");

step("Phase 8: import_diagram builds CSV, YAML and Mermaid; the import dialog (⌥⌘U) does the same");
await call("new_drawing", { title: "Import" });
const csvText = [
  "name,zone,ip,hostname,role,connects_to",
  "core,Prod,10.0.1.1,core-1,switch,web-1;web-2;Internet",
  "web-1,Prod / DMZ,10.0.1.10,,web,",
  "web-2,Prod / DMZ,10.0.1.11,,web,core",
].join("\n");
let imp = await call("import_diagram", { format: "csv", text: csvText });
assert.equal(imp.nodes.length, 4, "three rows plus the linked-to Internet node");
assert.equal(imp.edges.length, 3, "core-web-1, core-web-2 (both ways merged), core-Internet");
assert.equal(imp.zones.length, 2, "Prod and Prod / DMZ");
assert.ok(imp.warnings.some((w) => w.includes("Internet")), "unlisted link target is reported");
inv = await call("get_inventory");
core = inv.nodes.find((n) => n.name === "core");
assert.deepEqual([core.ip, core.hostname, core.role, core.zone], ["10.0.1.1", "core-1", "switch", "Prod"]);
assert.equal(inv.nodes.find((n) => n.name === "web-1").zone, "Prod / DMZ");

const yamlFile = path.join(work, "net.yaml");
fs.writeFileSync(yamlFile, "direction: right\nnodes:\n  users: Users\n  api: { label: API, data: { ip: 10.9.0.1 } }\n  db: Database\nedges:\n  - users -> api: HTTPS\n  - api -> db: SQL\n");
imp = await call("import_diagram", { path: yamlFile });
assert.equal(imp.format, "yaml");
assert.equal(imp.nodes.length, 3);
assert.equal(imp.edges.length, 2);
assert.equal((await call("get_inventory")).nodes.find((n) => n.name === "API").ip, "10.9.0.1");

imp = await call("import_diagram", { format: "mermaid", text: "flowchart LR\n  A[Alpha] --> B[Beta]\n  B --> C[Gamma]" });
assert.equal(imp.nodes.length, 3);

for (const [args, what] of [
  [{ format: "csv", text: "a,b\n1,2" }, "csv without a name column"],
  [{ format: "yaml", text: "nodes: [a\n" }, "invalid yaml"],
  [{ text: "x" }, "no format"],
  [{ format: "csv", path: path.join(work, "does-not-exist.csv") }, "missing file"],
]) {
  assert.equal((await callRaw("import_diagram", args)).isError, true, what);
}

// The dialog.
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
const beforeCount = (await call("get_inventory")).nodes.length;
await page.keyboard.press(`${MOD}+Alt+KeyU`);
await page.waitForSelector(".md-import");
await page.click('.md-import .md-seg button:text-is("YAML")');
await page.fill(".md-import-text", "nodes: [a\n");
await page.click('.md-import .md-modal-actions button:text-is("Import")');
await page.waitForSelector(".md-import-error", { timeout: 10000 });
assert.ok((await page.textContent(".md-import-error")).includes("invalid YAML"), "errors show in the dialog");
await page.fill(".md-import-text", "nodes: [Router A, Router B]\nedges:\n  - Router A -> Router B");
await page.click('.md-import .md-modal-actions button:text-is("Import")');
await waitFor(async () => !(await page.$(".md-import")), "dialog closes after a successful import");
await waitFor(async () => (await call("get_inventory")).nodes.length === beforeCount + 2, "two nodes imported from the dialog");
await page.waitForSelector(".md-toast", { timeout: 5000 });
assert.ok((await page.textContent(".md-toast")).includes("Imported 2 nodes, 1 connection"), "toast summarises the import");

step("Phase 8: version history keeps a snapshot per changed save; preview and restore (one undo step)");
await call("new_drawing", { title: "Snap" });
const snapFile = path.join(work, "snap", "versions.excalidraw");
fs.mkdirSync(path.dirname(snapFile), { recursive: true });
await call("add_elements", { elements: [{ type: "rectangle", id: "s1", x: 300, y: 300, width: 160, height: 80, label: "One" }] });
await call("save", { path: snapFile });
await call("add_elements", { elements: [{ type: "rectangle", id: "s2", x: 600, y: 300, width: 160, height: 80, label: "Two" }] });
await call("save", { path: snapFile });
await call("save", { path: snapFile }); // unchanged: no new snapshot
const snapList = await page.evaluate((f) => window.mydraw.listSnapshots(f), snapFile);
assert.equal(snapList.length, 2, "one snapshot per changed save, none for an identical one");
assert.ok(snapList[0].time > snapList[1].time, "newest first");

await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Alt+KeyV`);
await page.waitForSelector(".md-hist");
await waitFor(async () => (await page.locator(".md-hist-item").count()) === 2, "two versions listed");
await page.waitForSelector(".md-hist-preview img", { timeout: 10000 });
await page.click(".md-hist-item >> nth=1"); // the older version
await page.waitForSelector(".md-hist-preview img", { timeout: 10000 });
await page.click('.md-hist .md-modal-actions button:text-is("Restore this version")');
await waitFor(async () => !(await page.$(".md-hist")), "dialog closes after restoring");
await waitFor(async () => (await call("get_inventory")).nodes.map((n) => n.name).join() === "One", "the older version is back (Two is gone)");
await call("undo");
await waitFor(async () => (await call("get_inventory")).nodes.map((n) => n.name).sort().join() === "One,Two", "one undo brings the newer state back");

await call("new_drawing", { title: "Never saved" });
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Alt+KeyV`);
await page.waitForSelector(".md-toast.error", { timeout: 5000 });
assert.ok((await page.textContent(".md-toast.error")).includes("Save the drawing first"), "unsaved drawings have no history yet");
assert.equal(await page.$(".md-hist"), null);

step("Portable drawings: custom colors and version history live in the file and survive a rename");
const portDir = path.join(work, "portable");
fs.mkdirSync(portDir, { recursive: true });
const portA = path.join(portDir, "a.excalidraw");
const portId = "5a1e5a1e-0000-4000-8000-00000000cafe";
fs.writeFileSync(
  portA,
  JSON.stringify({ type: "excalidraw", version: 2, source: "test", elements: [], appState: { viewBackgroundColor: "#ffffff" }, files: {}, mydraw: { version: 1, id: portId, palette: ["#123456", "#abcdef", "#fedcba"] } }),
);
await call("open_drawing", { path: portA });
await call("add_elements", { elements: [{ type: "rectangle", id: "pt1", x: 300, y: 300, width: 160, height: 80, label: "Port" }] });
await call("select", { ids: ["pt1"] });
const PSEC = ".md-drawing:not([style*='none']) .md-style";
await page.waitForSelector(`${PSEC} .md-swatch-slot[title*="#123456"]`, { timeout: 10000 });
assert.equal(await page.locator(`${PSEC} .md-drawing-palette .md-palette-swatch`).count(), 2, "the file's other custom colors are listed");
await call("save", { path: portA });
const savedA = JSON.parse(fs.readFileSync(portA, "utf8"));
assert.equal(savedA.type, "excalidraw");
assert.equal(savedA.mydraw.id, portId, "history id kept in the file");
assert.deepEqual(savedA.mydraw.palette, ["#123456", "#abcdef", "#fedcba"], "palette kept in the file");
await call("add_elements", { elements: [{ type: "rectangle", id: "pt2", x: 600, y: 300, width: 160, height: 80, label: "Port 2" }] });
await call("save", { path: portA });
const portB = path.join(portDir, "renamed.excalidraw");
fs.renameSync(portA, portB);
await call("open_drawing", { path: portB });
assert.equal((await page.evaluate((f) => window.mydraw.listSnapshots(f), portB)).length, 2, "version history follows the renamed file");

step("Phase 8: presentation mode shows each frame as a slide; keys and clicks navigate; Esc leaves");
await call("new_drawing", { title: "Deck" });
await call("add_elements", {
  elements: [
    { type: "frame", id: "d-intro", x: 0, y: 300, width: 600, height: 340, name: "Intro", children: [] },
    { type: "frame", id: "d-net", x: 700, y: 300, width: 600, height: 340, name: "Network", children: [] },
    { type: "rectangle", id: "d-a", x: 80, y: 380, width: 160, height: 80, label: "Hello" },
    { type: "rectangle", id: "d-b", x: 780, y: 380, width: 160, height: 80, label: "Core" },
  ],
});
await call("raw_update", { elements: [{ id: "d-a", frameId: "d-intro" }, { id: "d-b", frameId: "d-net" }] });
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Shift+P`);
await page.fill(".md-pal-input", "start presentation");
await page.keyboard.press("Enter");
await page.waitForSelector(".md-present");
const slideState = () => page.evaluate(() => {
  const el = document.querySelector(".md-present");
  return el ? `${el.dataset.index}/${el.dataset.count}|${document.querySelector(".md-present-hud span:nth-child(2)")?.textContent}` : null;
});
assert.equal(await slideState(), "0/2|Intro");
await page.waitForSelector(".md-present-slide", { timeout: 15000 });
await page.keyboard.press("ArrowRight");
await waitFor(async () => (await slideState()) === "1/2|Network", "arrow right goes to the next slide");
await page.waitForSelector(".md-present-slide", { timeout: 15000 });
await page.keyboard.press("ArrowRight");
assert.equal(await slideState(), "1/2|Network", "stays on the last slide");
await page.keyboard.press("ArrowLeft");
await waitFor(async () => (await slideState()) === "0/2|Intro", "arrow left goes back");
await page.mouse.click(1100, 400); // right part of the window: next
await waitFor(async () => (await slideState()) === "1/2|Network", "clicking the right side advances");
await page.mouse.click(100, 400); // left third: back
await waitFor(async () => (await slideState()) === "0/2|Intro", "clicking the left side goes back");
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-present")), "Escape leaves the presentation");

// Without frames the whole drawing is one slide.
await call("new_drawing", { title: "One slide" });
await call("add_elements", { elements: [{ type: "rectangle", id: "o1", x: 300, y: 300, width: 160, height: 80, label: "Only" }] });
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+Alt+Enter`);
await page.waitForSelector(".md-present");
assert.equal(await slideState(), "0/1|Drawing");
await page.waitForSelector(".md-present-slide", { timeout: 15000 });
// L: laser pointer on (a canvas over the slide, no cursor), drawn where the mouse goes; L again: off.
await page.keyboard.press("l");
await page.waitForSelector(".md-present.laser .md-laser");
await page.mouse.move(400, 400);
await page.mouse.move(500, 420, { steps: 5 });
assert.equal(await page.getAttribute(".md-present-laser", "aria-pressed"), "true", "the HUD button shows the laser is on");
assert.equal(await slideState(), "0/1|Drawing", "the laser key doesn't change slides");
await page.keyboard.press("l");
await waitFor(async () => !(await page.$(".md-laser")), "L again turns the laser off");
await page.click('.md-present-hud button[aria-label="End presentation"]');
await waitFor(async () => !(await page.$(".md-present")), "the close button leaves too");

step("Phase 8: a .drawio file opens as a new unsaved drawing (labels, properties, zones, edges), never saved back into the .drawio");
const opened = await call("open_drawing", { path: drawioFile });
assert.equal(opened.path, null, "an imported drawing has no file yet");
assert.equal((await t((x) => x.state())).tabs.find((tab) => tab.id === opened.id)?.dirty, true, "unsaved import: closing asks, recovery keeps it");
const importedInv = await call("get_inventory");
assert.ok(importedInv.nodes.some((n) => n.name === "Web | 1" && n.ip === "10.0.0.5"), "labels and properties survive");
assert.ok(importedInv.nodes.some((n) => n.name === "Database"));
const importedScene = await call("get_scene");
assert.ok(importedScene.elements.some((e) => e.type === "arrow" && e.from && e.to), "edges come in bound");
assert.ok((await page.evaluate(() => window.mydraw.getSettings())).recentFiles.every((f) => !f.endsWith(".drawio")), "not added to the recent files");
const importedSave = path.join(work, "from-drawio.excalidraw");
await call("save", { path: importedSave });
assert.equal(JSON.parse(fs.readFileSync(importedSave, "utf8")).type, "excalidraw");
assert.ok(fs.readFileSync(drawioFile, "utf8").startsWith("<"), "the .drawio file itself is untouched");

step("A file that is not a drawing: plain-words error, not kept in Open Recent");
const notDrawing = path.join(work, "not-a-drawing.excalidraw");
fs.writeFileSync(notDrawing, "this is not json");
const tabsBeforeBad = (await t((x) => x.state())).tabs.length;
await assert.rejects(call("open_drawing", { path: notDrawing }), "open_drawing reports the failure");
await waitFor(async () => !(await page.evaluate(() => window.mydraw.getSettings())).recentFiles.includes(notDrawing), "a file that failed to open leaves Open Recent");
assert.match(await page.textContent(".md-toast.error"), /isn't an Excalidraw drawing, or it is damaged/, "the error says so in plain words");
assert.equal((await t((x) => x.state())).tabs.length, tabsBeforeBad, "no tab for a file that failed to open");

step("File → New from template opens a new tab; the current drawing keeps its shapes");
const tplFrom = (await t((x) => x.state())).activeId;
const tplCount = (await call("get_scene")).elements.length;
assert.ok(tplCount > 0, "the current drawing has shapes");
await t((x) => x.command({ type: "commandPalette", query: "Template: ", newDrawing: true }));
await waitFor(async () => (await t((x) => x.state())).activeId !== tplFrom, "a new tab opens");
await page.waitForSelector(".md-pal-input");
assert.equal(await page.inputValue(".md-pal-input"), "Template: ", "the palette shows the templates");
await page.keyboard.press("Enter");
await waitFor(async () => (await call("get_scene")).elements.length > 0, "the template fills the new tab");
await call("activate_drawing", { drawing: tplFrom });
assert.equal((await call("get_scene")).elements.length, tplCount, "the drawing that was open is untouched");

step("File → Print: the PDF pages go to the print dialog (skipped in tests), no error");
assert.equal(await page.evaluate(() => window.mydraw.printDocument("<!doctype html><p>x</p>")), false, "print IPC loads the page; tests skip the dialog");
await assert.rejects(page.evaluate(() => window.mydraw.printDocument("not html")), "print refuses anything but the PDF page");
// A small drawing of its own keeps the step quick. Checks compare text, not element handles: a failed
// assert.equal on a Playwright handle makes Node format its whole object graph (gigabytes).
await call("new_drawing", { title: "Print" });
await call("add_elements", { elements: [{ type: "rectangle", id: "pr1", x: 300, y: 300, width: 160, height: 80, label: "Print me" }] });
await t((x) => x.command({ type: "print" })); // resolves once the print run is over
const printToast = await page.$eval(".md-toast.error", (e) => e.textContent).catch(() => "");
assert.ok(!/print/i.test(printToast), `printing the drawing reports no error: ${printToast}`);

step("File → Save as template: the drawing goes into My Templates and the palette offers it with the built-in templates");
await t((x) => x.command({ type: "saveTemplate" }));
await page.waitForSelector(".md-form input");
assert.equal(await page.$(".md-form select"), null, "a template has no collection to pick");
await page.fill(".md-form input", "Smoke template");
await page.click(".md-form button.primary");
const myTpl = await waitFor(async () => (await t((x) => x.library())).items.find((i) => i.collection === "My Templates" && i.name === "Smoke template"), "template saved to My Templates");
assert.equal(myTpl.kind, "stencil");
await t((x) => x.command({ type: "commandPalette", query: "Template: Smoke" }));
await page.waitForSelector(".md-pal-input");
await waitFor(async () => (await page.textContent(".md-pal-list")).includes("Template: Smoke template"), "the palette lists your template");
await page.keyboard.press("Escape");

step("Layout grid: painted inside Excalidraw's canvas behind shapes, Excalidraw's own grid hidden, live snapping, ⌘', clean files, fallback");
// If this step fails after an Excalidraw upgrade, read EXCALIDRAW-UPGRADE.md.
// Pixel on screen (after CSS filters), via a screenshot.
/** Screen pixel at a scene point (after CSS filters); with r > 0, all pixels of the (2r+1)² square around it. */
const screenPixel = async (sx, sy, r = 0) => {
  // The "what Claude is changing" outline (item 15) tints what an MCP call just touched for 1.5 s.
  await waitFor(async () => !(await page.$(".md-agent-flash")), "the agent flash to fade", 4000);
  const png = await page.screenshot();
  return page.evaluate(
    async ([b64, sx, sy, r]) => {
      const bm = await createImageBitmap(await (await fetch("data:image/png;base64," + b64)).blob());
      const c = new OffscreenCanvas(bm.width, bm.height);
      const g = c.getContext("2d");
      g.drawImage(bm, 0, 0);
      const st = window.__mydrawTest.api().getAppState();
      const k = bm.width / window.innerWidth;
      const px = Math.round(((sx + st.scrollX) * st.zoom.value + st.offsetLeft) * k);
      const py = Math.round(((sy + st.scrollY) * st.zoom.value + st.offsetTop) * k);
      const d = g.getImageData(px - r, py - r, 2 * r + 1, 2 * r + 1).data;
      const out = [];
      for (let i = 0; i < d.length; i += 4) out.push([d[i], d[i + 1], d[i + 2]]);
      return r ? out : out[0];
    },
    [png.toString("base64"), sx, sy, r],
  );
};
const near = (a, hex, tol = 4) => [1, 3, 5].every((i, k) => Math.abs(a[k] - parseInt(hex.slice(i, i + 2), 16)) <= tol);
await page.evaluate(() => window.mydraw.updateSettings({ theme: "light" }));
await call("new_drawing", { title: "Grid" });
await call("add_elements", { elements: [{ type: "rectangle", id: "gbox", x: 333, y: 357, width: 160, height: 80, backgroundColor: "#ffd8a8", fillStyle: "solid" }] });
const gridOn = { enabled: true, snap: true, size: 25, majorEvery: 4, style: "lines", color: "#ff0000", opacity: 1 };
await page.evaluate((g) => window.mydraw.updateSettings({ grid: g }), gridOn);
const gridStatus = () => t((x) => x.canvasStatus());
await waitFor(async () => (await gridStatus())?.mode === "in-canvas", "grid hook reports in-canvas");
assert.equal((await gridStatus()).snapOk, true, "Excalidraw's grid lines were recognised and hidden (snapping usable)");
assert.ok((await gridStatus()).gridModeRendersSuppressed > 0, "Excalidraw grid strokes were suppressed");
// Read pixels of the active tab's static canvas around a scene point (±1 device px).
const staticPixels = (sx, sy) =>
  page.evaluate(([sx, sy]) => {
    const api = window.__mydrawTest.api();
    const st = api.getAppState();
    const dpr = window.devicePixelRatio || 1;
    const c = document.querySelector('.md-drawing:not([style*="display: none"]) canvas.excalidraw__canvas.static');
    const px = Math.round((sx + st.scrollX) * st.zoom.value * dpr);
    const py = Math.round((sy + st.scrollY) * st.zoom.value * dpr);
    const d = c.getContext("2d").getImageData(px - 1, py - 1, 3, 3).data;
    const out = [];
    for (let i = 0; i < d.length; i += 4) out.push([d[i], d[i + 1], d[i + 2]]);
    return out;
  }, [sx, sy]);
const isRed = ([r, g, b]) => r > 200 && g < 90 && b < 90;
const isGray = ([r, g, b]) => Math.abs(r - g) < 6 && Math.abs(g - b) < 6 && r > 180 && r < 240;
// A grid line away from the shape: red (ours), never Excalidraw's grey.
assert.ok((await staticPixels(600, 625)).some(isRed), "our grid line is painted in the canvas");
assert.ok(!(await staticPixels(600, 612)).some(isGray), "Excalidraw's own grey grid is hidden");
// The same line inside the filled shape: covered by the fill, i.e. the grid is BEHIND the shape.
assert.ok(!(await staticPixels(400, 400)).some(isRed), "the grid is behind filled shapes");
// With a shape selected (style panel open), the main menu must open ON TOP of the panel.
await page.mouse.click(...Object.values(await t((x) => x.toScreen(340, 400))));
await page.waitForSelector(".md-style");
await page.click('.md-drawing:not([style*="display: none"]) .dropdown-menu-button');
const menuOnTop = await page.evaluate(() => {
  const m = document.querySelector(".md-drawing:not([style*='display: none']) .dropdown-menu");
  const r = m.getBoundingClientRect();
  return !!document.elementFromPoint(r.left + 60, r.top + 150)?.closest(".dropdown-menu");
});
assert.ok(menuOnTop, "the main menu opens above the style panel");
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-drawing:not([style*='display: none']) .dropdown-menu")), "menu closed");
// Live snapping: drag the box by an odd amount; it lands on the 25px grid.
const gStart = await t((x) => x.toScreen(353, 377));
await page.mouse.move(gStart.x, gStart.y);
await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(gStart.x + i * 13.3, gStart.y + i * 7.9, { steps: 2 });
await page.mouse.up();
const gBox = await t((x) => x.api().getSceneElements().find((e) => e.id === "gbox"));
assert.ok(gBox.x !== 333 && gBox.x % 25 === 0 && gBox.y % 25 === 0, `snapped while dragging (${gBox.x}, ${gBox.y})`);
// ⌘' toggles our grid (and Excalidraw's own ⌘' never runs).
await page.keyboard.press(`${MOD}+Quote`);
await waitFor(async () => !(await page.evaluate(() => window.mydraw.getSettings())).grid.enabled, "⌘' hides the grid");
await waitFor(async () => (await t((x) => x.appStateValue("gridModeEnabled"))) === false, "grid mode (snapping) off with the grid hidden");
await page.keyboard.press(`${MOD}+Quote`);
await waitFor(async () => (await page.evaluate(() => window.mydraw.getSettings())).grid.enabled, "⌘' shows it again");
await waitFor(async () => (await t((x) => x.appStateValue("gridModeEnabled"))) === true, "snapping back on");
// Saved files don't carry the app's grid state.
const gridFile = path.join(work, "grid.excalidraw");
await call("save", { path: gridFile });
const gridSaved = JSON.parse(fs.readFileSync(gridFile, "utf8")).appState;
assert.equal(gridSaved.gridModeEnabled, false, "grid mode is not saved into the drawing");
assert.equal(gridSaved.gridSize, 20, "Excalidraw's default grid size is saved, not ours");
// Excalidraw's own "Toggle grid" (context menu) toggles ours instead.
await t((x) => x.api().updateScene({ appState: { gridModeEnabled: false } }));
await waitFor(async () => !(await page.evaluate(() => window.mydraw.getSettings())).grid.enabled, "Excalidraw's toggle hides our grid");
await page.evaluate((g) => window.mydraw.updateSettings({ grid: g }), gridOn);
await waitFor(async () => (await t((x) => x.appStateValue("gridModeEnabled"))) === true, "grid back on");
// Dark mode: the theme is applied inside the canvas and the grid painted unfiltered, so the grid
// shows exactly the chosen colour on screen (vertical line at x=600).
const themedBefore = (await gridStatus()).themedRenders;
await page.evaluate(() => window.mydraw.updateSettings({ theme: "dark" }));
await waitFor(async () => (await gridStatus()).themedRenders > themedBefore, "dark render done in-canvas");
await sleep(300);
const darkGridPx = await screenPixel(600, 612, 2);
assert.ok(darkGridPx.some((p) => near(p, "#ff0000", 6)), `dark mode: grid shows the chosen colour exactly (got ${JSON.stringify(darkGridPx.slice(0, 5))}, status ${JSON.stringify(await gridStatus())}, css ${await page.evaluate(() => document.querySelector('.md-drawing:not([style*="display: none"]) canvas.excalidraw__canvas.static').style.filter)})`);
await page.screenshot({ path: path.join(shots, "grid-dark.png") });
await page.evaluate(() => window.mydraw.updateSettings({ theme: "light" }));
// Fallback: if the hook stops seeing renders (Excalidraw changed), the overlay draws and snapping is off.
await page.evaluate(() => (window.__mydrawNoGridHook = true));
await page.evaluate(() => window.mydraw.updateSettings({ grid: { opacity: 0.9 } }));
await waitFor(async () => (await gridStatus())?.mode === "overlay", "falls back to the overlay grid", 5000);
assert.equal((await gridStatus()).snapOk, false, "no live snapping in the fallback");
await waitFor(async () => (await t((x) => x.appStateValue("gridModeEnabled"))) === false, "grid mode off in the fallback");
const overlayRed = await page.evaluate(() => {
  const c = document.querySelector('.md-drawing:not([style*="display: none"]) .md-grid-canvas');
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 90 && d[i + 3] > 100) n++;
  return n;
});
assert.ok(overlayRed > 1000, "the overlay grid is drawn");
await t((x) => x.command({ type: "gridSettings" }));
await page.waitForSelector(".md-gridpanel-warn");
await page.screenshot({ path: path.join(shots, "grid-fallback.png") });
await page.evaluate(() => (window.__mydrawNoGridHook = false));
await page.evaluate(() => window.mydraw.updateSettings({ grid: { enabled: false } }));
await page.click('.md-gridpanel-x');

step("Align & distribute: Excalidraw's section sits just above Edges; palette Arrange commands work");
await call("new_drawing", { title: "Arrange" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "ar1", x: 300, y: 317, width: 120, height: 60 },
    { type: "rectangle", id: "ar2", x: 520, y: 334, width: 120, height: 60 },
    { type: "rectangle", id: "ar3", x: 980, y: 351, width: 120, height: 60 },
  ],
});
await call("select", { ids: ["ar1", "ar2", "ar3"] });
await page.waitForSelector('.md-drawing:not([style*="display: none"]) .md-arrange');
const arrangePlace = await page.evaluate(() => {
  const root = document.querySelector('.md-drawing:not([style*="display: none"])');
  const align = root.querySelector(".md-arrange").getBoundingClientRect();
  const edges = root.querySelector('fieldset input[name="edges"]').closest("fieldset").getBoundingClientRect();
  const sloppiness = [...root.querySelectorAll(".panelColumn > fieldset")].find((f) => f.querySelector('input[name="sloppiness"]'))?.getBoundingClientRect();
  return { aboveEdges: align.bottom <= edges.top + 1 && edges.top - align.bottom < 40, belowSloppiness: !sloppiness || sloppiness.bottom <= align.top + 1 };
});
assert.ok(arrangePlace.aboveEdges && arrangePlace.belowSloppiness, `Align sits just above Edges (${JSON.stringify(arrangePlace)})`);
const arrangeRun = async (query) => {
  await page.keyboard.press(`${MOD}+Shift+KeyP`);
  await waitFor(() => t((x) => x.paletteOpen()), "palette open");
  await page.keyboard.type(query);
  await page.keyboard.press("Enter");
  await waitFor(async () => !(await t((x) => x.paletteOpen())), "palette closed");
};
const arrangeBoxes = () => t((x) => x.api().getSceneElements().filter((e) => e.id.startsWith("ar")).sort((a, b) => a.x - b.x).map((e) => [Math.round(e.x), Math.round(e.y)]));
await arrangeRun("distribute horizontally");
await waitFor(async () => JSON.stringify((await arrangeBoxes()).map((b) => b[0])) === "[300,640,980]", "equal gaps after distribute");
await arrangeRun("align top");
await waitFor(async () => (await arrangeBoxes()).every((b) => b[1] === 317), "aligned to the top edge");

step("Re-layout: palette command lays out the selection with its arrows, follows the drawing's flow, one undo step");
await call("new_drawing", { title: "Tidy" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "td1", x: 300, y: 600, width: 120, height: 60, label: "a" },
    { type: "rectangle", id: "td2", x: 900, y: 320, width: 120, height: 60, label: "b" },
    { type: "rectangle", id: "td3", x: 360, y: 900, width: 120, height: 60, label: "c" },
    { type: "rectangle", id: "tdOut", x: 1400, y: 1400, width: 80, height: 40 },
    { type: "arrow", id: "tdA", from: "td1", to: "td2" },
    { type: "arrow", id: "tdB", from: "td2", to: "td3" },
  ],
});
const tidyBox = (id) => t((x, i) => { const e = x.api().getSceneElements().find((el) => el.id === i); return [Math.round(e.x), Math.round(e.y)]; }, id);
const tidyBefore = { td2: await tidyBox("td2"), out: await tidyBox("tdOut") };
await call("select", { ids: ["td1", "td2", "td3"] });
await arrangeRun("re-layout");
await waitFor(async () => JSON.stringify(await tidyBox("td2")) !== JSON.stringify(tidyBefore.td2), "re-layout moved the selection");
assert.deepEqual(await tidyBox("tdOut"), tidyBefore.out, "re-layout leaves unselected shapes alone");
const tidyScene = await call("get_scene");
const tdArrow = tidyScene.elements.find((e) => e.id === "tdA");
assert.ok(tdArrow.from === "td1" && tdArrow.to === "td2", "arrows stay bound after re-layout");
await call("undo");
assert.deepEqual(await tidyBox("td2"), tidyBefore.td2, "re-layout undoes as one step");
// A clean layout is left alone when asked (the Re-layout command always asks).
await call("auto_layout", { ids: ["td1", "td2", "td3"] });
const relayoutAgain = await call("auto_layout", { ids: ["td1", "td2", "td3"], onlyIfBetter: true });
assert.equal(relayoutAgain.unchanged, true, "onlyIfBetter keeps a layout that is already clean");
// A top-down drawing is laid out top-down.
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "vd1", x: 300, y: 1700, width: 100, height: 50 },
    { type: "rectangle", id: "vd2", x: 330, y: 1900, width: 100, height: 50 },
    { type: "rectangle", id: "vd3", x: 280, y: 2150, width: 100, height: 50 },
    { type: "arrow", id: "vdA", from: "vd1", to: "vd2" },
    { type: "arrow", id: "vdB", from: "vd2", to: "vd3" },
  ],
});
const vd = await call("auto_layout", { ids: ["vd1", "vd2", "vd3"] });
assert.equal(vd.direction, "down", "re-layout reads a top-down flow");

step("Tidy: keeps the arrangement, lines up a ragged row, fixes an overlap, one undo step; MCP tidy");
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "tg1", x: 1700, y: 400, width: 120, height: 60, label: "r1" },
    { type: "rectangle", id: "tg2", x: 1900, y: 409, width: 120, height: 60, label: "r2" },
    { type: "rectangle", id: "tg3", x: 2100, y: 394, width: 120, height: 60, label: "r3" },
    { type: "rectangle", id: "tg4", x: 2150, y: 420, width: 120, height: 60, label: "on top" },
    { type: "arrow", id: "tgA", from: "tg1", to: "tg2" },
  ],
});
const tg1Before = await tidyBox("tg1");
await call("select", { ids: ["tg1", "tg2", "tg3", "tg4"] });
await arrangeRun("tidy keep");
await waitFor(async () => (await tidyBox("tg2"))[1] !== 409, "tidy lined up the row");
const tgScene = await call("get_scene");
const tgEls = ["tg1", "tg2", "tg3", "tg4"].map((id) => tgScene.elements.find((e) => e.id === id));
const tgOverlap = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
assert.ok(!tgOverlap(tgEls[2], tgEls[3]), "tidy pushed the overlapping shape away");
assert.ok(Math.abs(tgEls[0].x - tg1Before[0]) < 30, "tidy keeps the arrangement (small moves)");
assert.equal(tgScene.elements.find((e) => e.id === "tgA").from, "tg1", "arrows stay bound after tidy");
await call("undo");
assert.equal((await tidyBox("tg2"))[1], 409, "tidy undoes as one step");
const viaMcp = await call("tidy", { ids: ["tg1", "tg2", "tg3", "tg4"] });
assert.ok(viaMcp.overlaps >= 1 && viaMcp.rows >= 1, `MCP tidy reports what it did (${JSON.stringify(viaMcp)})`);
const second = await call("tidy", { ids: ["tg1", "tg2", "tg3", "tg4"] });
assert.equal(second.unchanged, true, "tidying a tidy drawing changes nothing");

step("Pin in place: pinned shapes stay put for Re-layout, tidy, align and snap; palette, ⇧⌥⌘P, right-click, pin mark, Properties; MCP pin and rebuilds");
await call("new_drawing", { title: "Pins" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "pn1", x: 300, y: 520, width: 120, height: 60, label: "a" },
    { type: "rectangle", id: "pn2", x: 760, y: 340, width: 120, height: 60, label: "pinned" },
    { type: "rectangle", id: "pn3", x: 380, y: 860, width: 120, height: 60, label: "c" },
    { type: "rectangle", id: "pn4", x: 1100, y: 700, width: 120, height: 60, label: "d" },
    { type: "rectangle", id: "pn5", x: 620, y: 1040, width: 120, height: 60, label: "e" },
    { type: "arrow", id: "pnA", from: "pn1", to: "pn2" },
    { type: "arrow", id: "pnB", from: "pn2", to: "pn3" },
    { type: "arrow", id: "pnC", from: "pn3", to: "pn4" },
    { type: "arrow", id: "pnD", from: "pn4", to: "pn5" },
  ],
});
const pinOf = async (id) => (await call("get_scene")).elements.find((e) => e.id === id)?.pinned === true;
// Palette pins the selection; the pin mark shows on it; Properties says so.
await call("select", { ids: ["pn2"] });
await arrangeRun("pin unpin selection");
await waitFor(() => pinOf("pn2"), "palette pinned pn2");
await waitFor(async () => (await page.locator(".md-pin-mark").count()) === 1, "a pin mark shows on the selected pinned shape");
await waitFor(async () => (await page.locator(".md-props-pinned").count()) === 1, "Properties shows Pinned");
// ⇧⌥⌘P toggles it off and on again.
await page.locator(".md-drawing:not([style*='none']) .excalidraw").first().focus();
await page.keyboard.press(`${MOD}+Alt+Shift+KeyP`);
await waitFor(async () => !(await pinOf("pn2")), "⇧⌥⌘P unpins");
await waitFor(async () => (await page.locator(".md-pin-mark").count()) === 0, "pin mark gone after unpinning");
// Right-click → Pin in place.
const pnAt = await screenOf(820, 370);
await page.mouse.click(pnAt.x, pnAt.y, { button: "right" });
await waitFor(async () => (await page.locator(".context-menu .md-ctx-pin").count()) === 1, "context menu offers Pin in place");
await page.locator(".context-menu .md-ctx-pin").click();
await waitFor(() => pinOf("pn2"), "context menu pinned pn2");
const pnBox = (id) => t((x, i) => { const e = x.api().getSceneElements().find((el) => el.id === i); return [Math.round(e.x), Math.round(e.y)]; }, id);
// Dragging a pinned shape by hand does not move it; arrow-key nudges skip it while the rest moves.
const pnBefore = await pnBox("pn2");
const heldBefore = (await t((x) => x.pinDragStats())).held;
await page.mouse.move(pnAt.x, pnAt.y);
await page.mouse.down();
await page.mouse.move(pnAt.x + 80, pnAt.y + 40, { steps: 8 });
await page.mouse.move(pnAt.x + 160, pnAt.y + 80, { steps: 8 });
await page.mouse.up();
await sleep(200);
assert.deepEqual(await pnBox("pn2"), pnBefore, "dragging a pinned shape leaves it in place");
assert.ok((await t((x) => x.pinDragStats())).held > heldBefore, "the drag filter held the pinned shape back");
const pn1Before = await pnBox("pn1");
await call("select", { ids: ["pn1", "pn2"] });
await page.locator(".md-drawing:not([style*='none']) .excalidraw").first().focus();
await page.keyboard.press("ArrowRight");
await sleep(200);
assert.deepEqual(await pnBox("pn2"), pnBefore, "an arrow-key nudge skips the pinned shape");
assert.ok((await pnBox("pn1"))[0] > pn1Before[0], "...and moves the unpinned one");
await call("select", { ids: [] });
const pinnedAt = await pnBox("pn2");
const othersAt = await Promise.all(["pn1", "pn3", "pn4", "pn5"].map(pnBox));
// Re-layout (MCP auto_layout, the same code as the menu command) moves the rest, never the pinned one.
const pnLayout = await call("auto_layout", {});
assert.ok(pnLayout.kept?.includes("pn2"), `auto_layout reports the pinned node as kept (${JSON.stringify(pnLayout.kept)})`);
assert.deepEqual(await pnBox("pn2"), pinnedAt, "auto_layout keeps the pinned node exactly where it was");
const othersAfter = await Promise.all(["pn1", "pn3", "pn4", "pn5"].map(pnBox));
assert.notDeepEqual(othersAfter, othersAt, "auto_layout moved the others");
const pnScene = await call("get_scene");
const pnEl = (id) => pnScene.elements.find((e) => e.id === id);
const pnHit = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
for (const id of ["pn1", "pn3", "pn4", "pn5"]) assert.ok(!pnHit(pnEl(id), pnEl("pn2")), `the new layout keeps ${id} off the pinned node`);
assert.equal(pnEl("pnA").to, "pn2", "arrows to the pinned node stay bound");
// The Re-layout command on the whole drawing (palette) also leaves it alone.
await call("select", { ids: [] });
await arrangeRun("re-layout");
await sleep(400);
assert.deepEqual(await pnBox("pn2"), pinnedAt, "Re-layout command keeps the pinned node");
// Tidy keeps it.
await call("update_elements", { updates: [{ id: "pn1", x: pinnedAt[0] - 300, y: pinnedAt[1] + 9 }] });
const pnTidy = await call("tidy", {});
assert.deepEqual(await pnBox("pn2"), pinnedAt, "tidy keeps the pinned node");
assert.ok(pnTidy.kept?.includes("pn2") || pnTidy.unchanged, `tidy reports it as kept (${JSON.stringify(pnTidy)})`);
// Align lines the others up to the pinned one; moving it is refused.
await call("align", { ids: ["pn1", "pn2", "pn3"], edge: "left" });
assert.equal((await pnBox("pn1"))[0], pinnedAt[0], "align lines up to the pinned node");
assert.equal((await pnBox("pn3"))[0], pinnedAt[0], "...all of them");
assert.deepEqual(await pnBox("pn2"), pinnedAt, "...which stays put");
await assert.rejects(call("align", { ids: ["pn2", "pn4"], edge: "top", to: "pn5" }), /pinned/, "align refuses to move a pinned node");
// Snap to grid skips it.
await call("update_elements", { updates: [{ id: "pn2", x: pinnedAt[0] + 3 }] });
const pinnedNow = await pnBox("pn2");
await call("select", { ids: ["pn2", "pn4"] });
await arrangeRun("snap selection to grid");
await sleep(300);
assert.deepEqual(await pnBox("pn2"), pinnedNow, "snap to grid skips pinned shapes (update_elements still moves them when asked)");
// MCP pin / unpin and pinned on add_elements.
await call("pin", { ids: ["pn4"] });
assert.ok(await pinOf("pn4"), "MCP pin");
await call("pin", { ids: ["pn4"], pinned: false });
assert.ok(!(await pinOf("pn4")), "MCP unpin");
await call("add_elements", { elements: [{ type: "rectangle", id: "pn6", x: 2000, y: 400, width: 80, height: 40, pinned: true }] });
assert.ok(await pinOf("pn6"), "add_elements pinned: true");
// A rebuild keeps a pinned node where the user moved it.
const pnDiag = await call("build_diagram", { x: 300, y: 1400, nodes: [{ id: "pq1", label: "one" }, { id: "pq2", label: "two" }, { id: "pq3", label: "three", pinned: true }], edges: [{ from: "pq1", to: "pq2" }, { from: "pq2", to: "pq3" }], zoom: false });
assert.ok(await pinOf("pq3"), "build_diagram node pinned: true");
await call("move", { ids: ["pq3"], dx: 400, dy: 260 });
const pq3At = await pnBox("pq3");
const pnSpec = await call("get_diagram_spec", { diagram: pnDiag.diagram });
assert.equal(pnSpec.spec.nodes.find((n) => n.id === "pq3").pinned, true, "get_diagram_spec shows the pin");
const rebuilt = await call("build_diagram", { ...pnSpec.spec, nodes: [...pnSpec.spec.nodes, { id: "pq4", label: "four" }], replace: pnDiag.diagram, zoom: false });
assert.deepEqual(await pnBox("pq3"), pq3At, `a rebuild keeps the pinned node where it was (${JSON.stringify(rebuilt.kept)})`);
assert.ok(await pinOf("pq3"), "...and pinned");

step("Layout commands: palette Layout: radial / circle and the Diagram menu's Layout section lay out the selection; pinned stays; one undo step; MCP circle and orgchart");
await call("new_drawing", { title: "Layouts" });
await call("add_elements", {
  elements: [
    ...["lk1", "lk2", "lk3", "lk4", "lk5", "lk6"].map((id, i) => ({ type: "rectangle", id, x: 300 + (i % 3) * 260, y: 400 + Math.floor(i / 3) * 220, width: 110, height: 56, label: id })),
    { type: "arrow", id: "lkA", from: "lk1", to: "lk2" },
    { type: "arrow", id: "lkB", from: "lk1", to: "lk3" },
    { type: "arrow", id: "lkC", from: "lk2", to: "lk4" },
    { type: "arrow", id: "lkD", from: "lk2", to: "lk5" },
    { type: "arrow", id: "lkE", from: "lk3", to: "lk6" },
  ],
});
const lkBoxes = () => t((x) => x.api().getSceneElements().filter((e) => /^lk\d$/.test(e.id)).sort((a, b) => a.id.localeCompare(b.id)).map((e) => [Math.round(e.x), Math.round(e.y)]));
const lkStart = await lkBoxes();
await call("select", { ids: ["lk1", "lk2", "lk3", "lk4", "lk5", "lk6"] });
await arrangeRun("layout: radial");
await waitFor(async () => JSON.stringify(await lkBoxes()) !== JSON.stringify(lkStart), "Layout: radial moved the nodes");
const lkScene = await call("get_scene");
const lkEls = ["lk1", "lk2", "lk3", "lk4", "lk5", "lk6"].map((id) => lkScene.elements.find((e) => e.id === id));
const lkHit = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
assert.ok(lkEls.every((a, i) => lkEls.slice(i + 1).every((b) => !lkHit(a, b))), "radial layout has no overlaps");
assert.equal(lkScene.elements.find((e) => e.id === "lkA").from, "lk1", "arrows stay bound");
await call("undo");
assert.deepEqual(await lkBoxes(), lkStart, "Layout undoes as one step");
// The menu's Arrange section: Lay out as Circle, with lk4 pinned (it stays put).
await call("pin", { ids: ["lk4"] });
const lk4At = (await lkBoxes())[3];
await call("select", { ids: [] });
// (Many tabs are open by now: use the visible tab's menu.)
const LIVE = ".md-drawing:not([style*='none'])";
await page.click(`${LIVE} [data-testid="main-menu-trigger"]`);
await page.waitForSelector(`${LIVE} ${MENU}`);
if (!(await page.$(`${LIVE} ${MENU} .md-menu-section[data-section="arrange"].open`))) await page.click(`${LIVE} ${MENU} .md-menu-section[data-section="arrange"]`);
await page.click(`${LIVE} ${MENU} [data-section-body="arrange"] [data-layout="circle"]`);
await waitFor(async () => JSON.stringify(await lkBoxes()) !== JSON.stringify(lkStart), "menu Layout → Circle moved the nodes");
assert.deepEqual((await lkBoxes())[3], lk4At, "a pinned node stays put in a layout command");
// MCP: circle and orgchart, with a bad algorithm refused.
await call("pin", { ids: ["lk4"], pinned: false });
const org = await call("auto_layout", { algorithm: "orgchart", routing: "elbow" });
assert.ok(org.nodes >= 6, "auto_layout orgchart");
const ys = Object.fromEntries((await lkBoxes()).map((b, i) => [`lk${i + 1}`, b[1]]));
assert.ok(ys.lk1 < ys.lk2 && ys.lk2 === ys.lk3 && ys.lk2 < ys.lk4, `org chart: root on top, levels below (${JSON.stringify(ys)})`);
await call("auto_layout", { algorithm: "circle" });
await assert.rejects(call("auto_layout", { algorithm: "spiral" }), /algorithm/, "unknown algorithm refused");
// Four boxes without arrows in a 2x2 grid: Flow right makes a row, Flow down a column, in reading order.
await call("new_drawing", { title: "Loose boxes" });
await call("add_elements", { elements: [["lb1", 360, 400], ["lb2", 580, 400], ["lb3", 360, 580], ["lb4", 580, 580]].map(([id, x, y]) => ({ type: "rectangle", id, x, y, width: 160, height: 120 })) });
const lbBoxes = () => t((x) => x.api().getSceneElements().filter((e) => /^lb\d$/.test(e.id)).sort((a, b) => a.id.localeCompare(b.id)).map((e) => [Math.round(e.x), Math.round(e.y)]));
await call("select", { ids: ["lb1", "lb2", "lb3", "lb4"] });
await arrangeRun("layout: flow right");
await waitFor(async () => new Set((await lbBoxes()).map((b) => b[1])).size === 1, "Flow right puts unconnected boxes in one row");
const lbRow = (await lbBoxes()).map((b) => b[0]);
assert.deepEqual(lbRow, [...lbRow].sort((a, b) => a - b), `...in reading order (${lbRow})`);
await arrangeRun("layout: flow down");
await waitFor(async () => new Set((await lbBoxes()).map((b) => b[0])).size === 1, "Flow down puts them in one column");
const lbCol = (await lbBoxes()).map((b) => b[1]);
assert.deepEqual(lbCol, [...lbCol].sort((a, b) => a - b), `...in reading order (${lbCol})`);
// The style panel's Layout section: only with something to lay out; row buttons and the popover.
const LIVE_PANEL = ".md-drawing:not([style*='none']) .App-menu__left";
await call("select", { ids: ["lb1"] });
await sleep(300);
assert.equal(await page.locator(`${LIVE_PANEL} .md-layout`).count(), 0, "no Layout section for a single shape");
await call("select", { ids: ["lb1", "lb2", "lb3", "lb4"] });
await waitFor(async () => (await page.locator(`${LIVE_PANEL} .md-layout`).count()) === 1, "Layout section shows with four shapes selected");
await page.click(`${LIVE_PANEL} .md-layout-btn[data-layout="flow-right"]`);
await waitFor(async () => new Set((await lbBoxes()).map((b) => b[1])).size === 1, "panel Flow right makes a row");
await page.click(`${LIVE_PANEL} .md-layout-open`);
await page.waitForSelector('.md-more-pop[data-more-pop="layout"] .md-layout-tile[data-layout="grid"]');
assert.equal(await page.locator('.md-more-pop[data-more-pop="layout"] .md-layout-tile').count(), 11, "popover lists all eleven layouts");
await page.click('.md-more-pop[data-more-pop="layout"] .md-layout-tile[data-layout="grid"]');
await waitFor(async () => new Set((await lbBoxes()).map((b) => b[1])).size > 1, "popover Grid packs the row into rows");
await page.screenshot({ path: path.join(shots, "layout-section.png") });
await page.keyboard.press("Escape");
await call("select", { ids: [] });

step("Arrange & select polish: select by type, same size (Align section row, MCP), Edit style…, spellcheck in the text editor");
await call("new_drawing", { title: "Select polish" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "sp1", x: 300, y: 400, width: 100, height: 50, label: "one", backgroundColor: "#a5d8ff", fillStyle: "solid" },
    { type: "rectangle", id: "sp2", x: 520, y: 400, width: 160, height: 90, label: "two" },
    { type: "ellipse", id: "sp3", x: 760, y: 400, width: 70, height: 70, backgroundColor: "#a5d8ff", fillStyle: "solid" },
    { type: "arrow", id: "spA", from: "sp1", to: "sp2" },
    { type: "arrow", id: "spB", from: "sp2", to: "sp3" },
    { type: "text", id: "spT", x: 300, y: 600, text: "free text" },
  ],
});
const selNow = () => t((x) => Object.keys(x.api().getAppState().selectedElementIds).sort());
await arrangeRun("select all arrows");
await waitFor(async () => JSON.stringify(await selNow()) === JSON.stringify(["spA", "spB"]), "palette Select all arrows");
await call("select", { ids: ["sp1"] });
await arrangeRun("select elements with the same color");
await waitFor(async () => JSON.stringify(await selNow()) === JSON.stringify(["sp1", "sp3"]), "same color as the selection (fill)");
const viaWhere = await call("select", { where: { type: "shape" } });
assert.deepEqual(viaWhere.selected.sort(), ["sp1", "sp2", "sp3"], "MCP select where type shape");
// Same size from the Align section's row: the largest (sp2) is the reference; centres stay.
const spBox = (id) => t((x, i) => { const e = x.api().getSceneElements().find((el) => el.id === i); return [Math.round(e.x), Math.round(e.y), Math.round(e.width), Math.round(e.height)]; }, id);
const sp1Before = await spBox("sp1");
await call("select", { ids: ["sp1", "sp2", "sp3"] });
await page.waitForSelector(`${LIVE_PANEL} .md-arrange .md-size-btn[data-size="both"]`);
await page.click(`${LIVE_PANEL} .md-arrange .md-size-btn[data-size="both"]`);
await waitFor(async () => (await spBox("sp1"))[2] === 160 && (await spBox("sp3"))[3] === 90, "Same size makes them as big as the largest");
const sp1After = await spBox("sp1");
assert.equal(sp1After[0] + sp1After[2] / 2, sp1Before[0] + sp1Before[2] / 2, "each keeps its centre");
assert.equal((await call("get_scene")).elements.find((e) => e.id === "spA").from, "sp1", "arrows stay bound");
await call("undo");
assert.deepEqual(await spBox("sp1"), sp1Before, "Same size undoes as one step");
const ms = await call("match_size", { ids: ["sp1", "sp3"], dimension: "width", to: "sp3" });
assert.deepEqual(ms.resized, ["sp1"], "MCP match_size to a reference");
assert.equal((await spBox("sp1"))[2], 70, "...width taken from sp3");
// Edit style…: right-click one shape, change its stroke color as JSON, apply; a bad field is refused.
await call("select", { ids: ["sp2"] });
const sp2At = await screenOf(600, 445);
await page.mouse.click(sp2At.x, sp2At.y, { button: "right" });
await waitFor(async () => (await page.locator(".context-menu .md-ctx-editstyle").count()) === 1, "context menu offers Edit style…");
await page.locator(".context-menu .md-ctx-editstyle").click();
await page.waitForSelector(".md-edit-style .md-edit-style-text");
const styleJson = JSON.parse(await page.inputValue(".md-edit-style .md-edit-style-text"));
assert.equal(styleJson.strokeWidth !== undefined && styleJson.opacity, 100, `style JSON lists the fields (${JSON.stringify(styleJson)})`);
await page.fill(".md-edit-style .md-edit-style-text", JSON.stringify({ ...styleJson, colour: "red" }));
await page.click(".md-edit-style .md-edit-style-apply");
await waitFor(async () => (await page.locator(".md-edit-style .md-import-error").count()) === 1, "an unknown field is refused in the dialog");
await page.fill(".md-edit-style .md-edit-style-text", JSON.stringify({ ...styleJson, strokeColor: "#e03131", shadow: "soft" }));
await page.click(".md-edit-style .md-edit-style-apply");
await waitFor(async () => !(await page.$(".md-edit-style")), "Edit style closes on apply");
const sp2Styled = (await call("get_scene")).elements.find((e) => e.id === "sp2");
assert.equal(sp2Styled.strokeColor, "#e03131", "Edit style applied the stroke color");
assert.equal(sp2Styled.shadow, "soft", "...and the shadow preset");
// Spellcheck: Excalidraw's text editor gets spellcheck="true" (Preferences → Check spelling).
await call("select", { ids: ["spT"] });
await page.locator(".md-drawing:not([style*='none']) .excalidraw").first().focus();
await page.keyboard.press("Enter");
await page.waitForSelector("textarea.excalidraw-wysiwyg");
assert.equal(await page.getAttribute("textarea.excalidraw-wysiwyg", "spellcheck"), "true", "the text editor is spellchecked");
await page.keyboard.press("Escape");
assert.equal((await getSettings()).spellcheck.enabled, true, "spellcheck on by default");

step("Named versions + compare: save_version / list / compare over MCP; dialog names, stars, scrubber, compare with highlights, restore one element");
await call("new_drawing", { title: "Versions" });
await call("add_elements", { elements: [
  { type: "rectangle", id: "vh1", x: 300, y: 400, width: 120, height: 60, label: "router" },
  { type: "rectangle", id: "vh2", x: 520, y: 400, width: 120, height: 60, label: "switch" },
  { type: "arrow", id: "vhA", from: "vh1", to: "vh2" },
] });
const vhFile = path.join(work, "versions.excalidraw");
await call("save", { path: vhFile });
const vhBase = await call("save_version", { name: "baseline" });
assert.ok(vhBase.id, "save_version names a version");
// Change the drawing: move one, rename one, delete the arrow, add a shape; save (a second version).
await call("update_elements", { updates: [{ id: "vh1", dx: 60 }, { id: "vh2", label: "core switch" }] });
await call("delete_elements", { ids: ["vhA"] });
await call("add_elements", { elements: [{ type: "rectangle", id: "vh3", x: 300, y: 600, width: 120, height: 60, label: "firewall" }] });
await call("save", {});
const vhList = await call("list_versions");
assert.ok(vhList.length >= 2 && vhList.some((v) => v.name === "baseline" && v.kept), `list_versions shows the named, kept version (${JSON.stringify(vhList)})`);
const vhDiff = await call("compare_versions", { a: "baseline" });
assert.deepEqual(vhDiff.added.map((x) => x.id), ["vh3"], `compare: added (${vhDiff.summary})`);
assert.deepEqual(vhDiff.removed.map((x) => x.id), ["vhA"], "compare: removed");
const vhChanged = Object.fromEntries(vhDiff.changed.map((c) => [c.id, c.what]));
assert.deepEqual(vhChanged, { vh1: ["position"], vh2: ["text"] }, `compare: changed (${JSON.stringify(vhChanged)})`);
// The dialog: named + starred versions, scrubber, compare with the current drawing, restore one element.
await page.keyboard.press(`${MOD}+Alt+KeyV`);
await page.waitForSelector(".md-hist .md-hist-item.named");
assert.match(await page.textContent(".md-hist .md-hist-item.named .md-hist-label"), /baseline/, "named version listed by name");
const unnamed = page.locator(".md-hist .md-hist-item:not(.named) .md-hist-star").first();
await unnamed.click();
await waitFor(async () => (await page.locator(".md-hist .md-hist-item:not(.named) .md-hist-star.on").count()) === 1, "star keeps a version");
await page.waitForSelector(".md-hist .md-hist-scrub");
await page.locator(".md-hist .md-hist-scrub").fill("0");
await waitFor(async () => (await page.getAttribute(".md-hist .md-hist-item.on", "data-version")) === vhList[vhList.length - 1].id, "scrubber selects the oldest version");
await page.click(`.md-hist .md-hist-item[data-version="${vhBase.id}"]`);
await page.selectOption(".md-hist .md-hist-compare", "current");
await page.waitForSelector('.md-hist .md-hist-diff-row[data-diff="removed"][data-id="vhA"]');
assert.equal(await page.locator(".md-hist .md-hist-diff-row").count(), 4, "compare lists every change");
await page.waitForSelector(".md-hist .md-hist-preview img");
await page.click('.md-hist .md-hist-diff-row[data-id="vhA"] .md-hist-restore-el');
await waitFor(async () => (await call("get_scene")).elements.some((e) => e.id === "vhA"), "Restore brings the deleted arrow back");
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-hist")), "history closes");
await call("undo");
assert.ok(!(await call("get_scene")).elements.some((e) => e.id === "vhA"), "restoring one element is one undo step");
// ⇧⌥⌘S opens the history with the name field ready.
await page.keyboard.press(`${MOD}+Alt+Shift+KeyS`);
await page.waitForSelector(".md-hist .md-hist-name:focus");
await page.keyboard.type("after review");
await page.keyboard.press("Enter");
await waitFor(async () => (await call("list_versions")).some((v) => v.name === "after review"), "Save named version from the dialog");
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-hist")), "Esc in the name field closes the history");

step("Replace shape, keep connections: MCP replace_shape with a stencil and a shape; right-click Replace with…; label, properties, arrows, undo");
await call("new_drawing", { title: "Replace" });
await call("add_elements", { elements: [
  { type: "rectangle", id: "rp1", x: 300, y: 400, width: 120, height: 60, label: "left" },
  { type: "rectangle", id: "rpMid", x: 560, y: 400, width: 160, height: 80, label: "core-1" },
  { type: "rectangle", id: "rp3", x: 860, y: 400, width: 120, height: 60, label: "right" },
  { type: "arrow", id: "rpA", from: "rp1", to: "rpMid" },
  { type: "arrow", id: "rpB", from: "rpMid", to: "rp3" },
] });
await call("set_properties", { id: "rpMid", properties: { ip: "10.0.0.9" } });
const rpRouter = (await call("search_stencils", { query: "testrouter" })).items[0];
assert.ok(rpRouter, "test stencil available");
const rpOut = await call("replace_shape", { ids: ["rpMid"], stencil: rpRouter.id });
assert.deepEqual(rpOut.replaced, ["rpMid"], "replace_shape keeps the id");
let rpScene = await call("get_scene");
const rpNode = rpScene.elements.find((e) => e.id === "rpMid");
assert.equal(rpNode.type, "icon-node", `the shape became an icon node (${rpNode.type})`);
assert.equal(rpNode.label, "core-1", "label kept as the caption");
assert.equal(rpNode.data?.ip, "10.0.0.9", "properties kept");
assert.equal(rpScene.elements.find((e) => e.id === "rpA").to, "rpMid", "incoming arrow still bound");
assert.equal(rpScene.elements.find((e) => e.id === "rpB").from, "rpMid", "outgoing arrow still bound");
await call("undo");
rpScene = await call("get_scene");
assert.equal(rpScene.elements.find((e) => e.id === "rpMid").type, "rectangle", "replace undoes as one step");
// Right-click → Replace with… → Database: a drawn shape with the label inside.
await call("select", { ids: ["rpMid"] });
const rpAt = await screenOf(640, 440);
await page.mouse.click(rpAt.x, rpAt.y, { button: "right" });
await waitFor(async () => (await page.locator(".context-menu .md-ctx-replace").count()) === 1, "context menu offers Replace with…");
await page.locator(".context-menu .md-ctx-replace").click();
await page.waitForSelector('.md-replace .md-replace-shape[data-shape="cylinder"]');
assert.ok((await page.locator(".md-replace .md-replace-icon").count()) >= 1, "the picker lists icons");
await page.click('.md-replace .md-replace-shape[data-shape="cylinder"]');
await waitFor(async () => (await call("get_scene")).elements.find((e) => e.id === "rpMid")?.shape === "cylinder", "picker replaced it with a database shape");
rpScene = await call("get_scene");
assert.equal(rpScene.elements.find((e) => e.id === "rpMid").label, "core-1", "label kept inside the drawn shape");
assert.equal(rpScene.elements.find((e) => e.id === "rpA").to, "rpMid", "arrow still bound after the picker");
const rpBox = rpScene.elements.find((e) => e.id === "rpMid");
assert.ok(Math.abs(rpBox.x + rpBox.width / 2 - 640) < 2 && Math.abs(rpBox.y + rpBox.height / 2 - 440) < 2, "centred where the old shape was");

step("Minimap: ⇧⌥⌘O opens it with a thumbnail and the view rectangle; dragging the rectangle pans; a click jumps; wheel zooms; closes again");
await call("zoom_to_fit", {});
await page.locator(".md-drawing:not([style*='none']) .excalidraw").first().focus();
await page.keyboard.press(`${MOD}+Alt+Shift+KeyO`);
await page.waitForSelector(".md-minimap .md-minimap-view");
await page.waitForSelector(".md-minimap .md-minimap-map img", { timeout: 10000 });
const mmScroll = () => t((x) => { const st = x.api().getAppState(); return [Math.round(st.scrollX), Math.round(st.scrollY), Math.round(st.zoom.value * 100)]; });
const mm0 = await mmScroll();
const mmView = await page.locator(".md-minimap .md-minimap-view").boundingBox();
await page.mouse.move(mmView.x + mmView.width / 2, mmView.y + mmView.height / 2);
await page.mouse.down();
await page.mouse.move(mmView.x + mmView.width / 2 + 30, mmView.y + mmView.height / 2 + 10, { steps: 4 });
await page.mouse.up();
await waitFor(async () => (await mmScroll())[0] !== mm0[0], "dragging the view rectangle pans the drawing");
const mmMap = await page.locator(".md-minimap .md-minimap-map").boundingBox();
const mm1 = await mmScroll();
await page.mouse.click(mmMap.x + 8, mmMap.y + 8);
await waitFor(async () => JSON.stringify(await mmScroll()) !== JSON.stringify(mm1), "a click on the map jumps there");
const mm2 = await mmScroll();
await page.mouse.move(mmMap.x + mmMap.width / 2, mmMap.y + mmMap.height / 2);
await page.mouse.wheel(0, -100);
await waitFor(async () => (await mmScroll())[2] > mm2[2], "wheel on the map zooms in");
await page.screenshot({ path: path.join(shots, "minimap.png") });
await page.locator(".md-drawing:not([style*='none']) .excalidraw").first().focus();
await page.keyboard.press(`${MOD}+Alt+Shift+KeyO`);
await waitFor(async () => !(await page.$(".md-minimap")), "⇧⌥⌘O closes the minimap");

step("Canvas guides: page view sheets painted in the canvas, rulers, a guide dragged out of a ruler (saved in the file) and dragged back to remove it");
await call("new_drawing", { title: "Guides" });
await call("add_elements", { elements: [{ type: "rectangle", id: "cg1", x: 300, y: 400, width: 300, height: 200, label: "page" }] });
await call("zoom_to_fit", {});
await page.evaluate(() => window.mydraw.updateSettings({ pageView: { enabled: true, size: "a4", orientation: "auto" }, rulers: true }));
await waitFor(async () => (await t((x) => x.canvasStatus()))?.pagesPainted >= 1, "page view sheet painted inside the canvas");
await page.waitForSelector(".md-ruler-top canvas");
await page.waitForSelector(".md-ruler-left canvas");
// The rulers have ticks: some pixels of the top ruler's canvas are painted.
await waitFor(() => page.evaluate(() => {
  const c = document.querySelector(".md-ruler-top canvas");
  if (!c || !c.width) return false;
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
  return false;
}), "the top ruler shows ticks");
const topRuler = await page.locator(".md-ruler-top").boundingBox();
// Drag from the top ruler down onto the drawing: a horizontal guide.
await page.mouse.move(topRuler.x + 200, topRuler.y + 10);
await page.mouse.down();
await page.mouse.move(topRuler.x + 200, topRuler.y + 160, { steps: 5 });
await page.waitForSelector(".md-guide-preview");
await page.mouse.up();
await page.waitForSelector('.md-ruler-left .md-ruler-guide[data-axis="y"]');
await waitFor(async () => (await t((x) => x.canvasStatus()))?.guidesPainted >= 1, "the guide line is painted in the canvas");
const cgFile = path.join(work, "guides.excalidraw");
await call("save", { path: cgFile });
assert.match(fs.readFileSync(cgFile, "utf8"), /"guides":\["y:-?\d/, "the guide is saved in the drawing file");
// Drag its marker back onto the top ruler: removed.
const cgMarker = await page.locator('.md-ruler-left .md-ruler-guide[data-axis="y"]').boundingBox();
await page.mouse.move(cgMarker.x + 5, cgMarker.y + 5);
await page.mouse.down();
await page.mouse.move(topRuler.x + 200, topRuler.y + 8, { steps: 5 });
await page.mouse.up();
await waitFor(async () => (await page.locator(".md-ruler-guide").count()) === 0, "dragging a guide back onto the ruler removes it");
await page.screenshot({ path: path.join(shots, "canvas-guides.png") });
await page.evaluate(() => window.mydraw.updateSettings({ pageView: { enabled: false, size: "a4", orientation: "auto" }, rulers: false }));
await waitFor(async () => !(await page.$(".md-ruler-top")), "rulers off");

step("Drawing scale + dimension lines: set_scale, dimension labels in metres that follow edits and the scale, the Dimension line tool, Measure");
await call("new_drawing", { title: "Floor plan" });
await call("set_scale", { px: 100, units: 1, unit: "m" });
const dimAdd = await call("add_elements", { elements: [{ type: "dimension", id: "dm1", start: [300, 500], end: [600, 500] }] });
assert.deepEqual(dimAdd.ids, ["dm1"], "dimension line added");
const dimLabel = async (id) => (await call("get_scene")).elements.find((e) => e.id === id)?.label;
assert.equal(await dimLabel("dm1"), "3 m", "a 300 px dimension at 100 px = 1 m reads 3 m");
const dmScene = await call("get_scene");
assert.equal(dmScene.scale, "100 px = 1 m", "get_scene shows the scale");
assert.ok(dmScene.elements.find((e) => e.id === "dm1").dimension, "get_scene marks dimension lines");
// Lengthen it like a drag of its end point: the label follows.
await t((x) => {
  const api = x.api();
  api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => (e.id === "dm1" ? { ...e, points: [[0, 0], [400, 0]], width: 400, version: e.version + 1, versionNonce: e.versionNonce + 1 } : e)) });
});
await waitFor(async () => (await dimLabel("dm1")) === "4 m", "the label follows the new length");
// The scale dialog: 50 px = 1 m doubles every length.
await arrangeRun("drawing scale");
await page.waitForSelector(".md-scale .md-scale-px");
await page.fill(".md-scale .md-scale-px", "50");
await page.click(".md-scale .md-scale-apply");
await waitFor(async () => (await dimLabel("dm1")) === "8 m", "a new scale relabels dimension lines");
// The Dimension line tool: the next arrow drawn becomes one.
await arrangeRun("dimension line");
// The palette closes first; the arrow tool must be on before drawing (it once raced the marquee).
await waitFor(async () => (await t((x) => x.api().getAppState().activeTool.type)) === "arrow", "the Dimension line command picks the arrow tool");
await sleep(150);
const dA = await screenOf(300, 700);
const dB = await screenOf(400, 700);
await page.mouse.move(dA.x, dA.y);
await page.mouse.down();
await page.mouse.move(dB.x, dB.y, { steps: 6 });
await page.mouse.up();
try { await waitFor(async () => (await call("get_scene")).elements.some((e) => e.type === "arrow" && e.dimension && /^(1\.9\d|2(\.0\d)?) m$/.test(e.label ?? "")), "a drawn line became a dimension line of about 2 m"); } catch (err) { console.log("DIAG", JSON.stringify((await call("get_scene")).elements.filter((e) => e.type === "arrow")), JSON.stringify(await t((x) => { const st = x.api().getAppState(); return { tool: st.activeTool, sel: st.selectedElementIds, zoom: st.zoom, newEl: !!st.newElement }; })), JSON.stringify([dA, dB])); await page.screenshot({ path: path.join(shots, "diag-dim.png") }); throw err; }
await call("select", { where: { type: "arrow" } });
await arrangeRun("measure selected lines");
await waitFor(async () => /Total length: (9\.9\d|10(\.0\d)?) m/.test((await page.textContent(".md-toast").catch(() => "")) ?? ""), "Measure sums the selected lines in metres");

step("Element pipeline: a skip stage hides an element (not drawn, not clickable, not marquee-selected, deselected, absent from exports); an after stage draws on screen and in SVG; shadows still draw");
await call("new_drawing", { title: "Pipeline" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "pp_a", x: 300, y: 400, width: 160, height: 100, backgroundColor: "#ff0000", fillStyle: "solid", label: "Hidden A" },
    { type: "rectangle", id: "pp_b", x: 600, y: 400, width: 160, height: 100, backgroundColor: "#0000ff", fillStyle: "solid", label: "Shown B" },
  ],
});
await call("zoom_to_fit", {});
await sleep(300);
const ppRed = (p) => p[0] > 180 && p[1] < 90 && p[2] < 90;
assert.ok(ppRed((await shadowPx([[320, 420]]))[0]), "before: the red box is drawn");
const ppSkipped0 = (await t((x) => x.pipelineStats())).skipped;
await t((x) => x.pipelineSkip(["pp_a"]));
await waitFor(async () => (await t((x) => x.pipelineStats())).skipped > ppSkipped0, "the skip stage is asked and skips on screen");
await sleep(200);
assert.ok(!ppRed((await shadowPx([[320, 420]]))[0]), "a skipped element is not drawn");
assert.ok(!((await shadowPx([[620, 420]]))[0][0] > 180), "the other box is still drawn (blue)");
// Clicks go through it; the shown box is still clickable.
const ppClient = (sx, sy) => t((x, sx, sy) => { const st = x.api().getAppState(); return [(sx + st.scrollX) * st.zoom.value + st.offsetLeft, (sy + st.scrollY) * st.zoom.value + st.offsetTop]; }, sx, sy);
const ppSel = () => t((x) => Object.keys(x.api().getAppState().selectedElementIds).filter((id) => x.api().getAppState().selectedElementIds[id]).sort());
await page.mouse.click(...(await ppClient(380, 450)));
await sleep(200);
assert.deepEqual(await ppSel(), [], "a click on a hidden element selects nothing");
await page.mouse.click(...(await ppClient(680, 450)));
await waitFor(async () => (await ppSel()).includes("pp_b"), "a click on the shown box selects it");
// Marquee over both: only the shown one.
await page.mouse.click(...(await ppClient(900, 700)));
const [mx1, my1] = await ppClient(250, 350);
const [mx2, my2] = await ppClient(820, 560);
await page.mouse.move(mx1, my1);
await page.mouse.down();
await page.mouse.move(mx2, my2, { steps: 6 });
await page.mouse.up();
await waitFor(async () => { const s = await ppSel(); return s.includes("pp_b") && !s.includes("pp_a"); }, "a marquee does not pick the hidden element");
// Selected by the agent (like select all / undo): App deselects it.
await call("select", { ids: ["pp_a", "pp_b"] });
await waitFor(async () => { const s = await ppSel(); return s.includes("pp_b") && !s.includes("pp_a"); }, "a hidden element selected by other means is deselected");
// Exports leave it out.
const ppSvg = path.join(work, "pipeline.svg");
await call("export", { path: ppSvg });
const ppSvgText = fs.readFileSync(ppSvg, "utf8");
assert.ok(ppSvgText.includes("Shown B") && !ppSvgText.includes("Hidden A"), "the SVG export leaves the hidden element (and its label) out");
// An after stage draws on screen and into the SVG.
await t((x) => x.pipelineAfter(true));
await waitFor(async () => (await t((x) => x.pipelineStats())).after > 0, "an after stage runs on screen");
await sleep(200);
const ppMark = (await shadowPx([[602, 402]]))[0];
assert.ok(ppMark[0] > 200 && ppMark[1] < 80 && ppMark[2] > 200, `the after stage draws at the element's top-left (${ppMark})`);
await call("export", { path: ppSvg });
assert.match(fs.readFileSync(ppSvg, "utf8"), /data-md-after="pp_b"/, "the after stage draws into the SVG export");
await t((x) => x.pipelineAfter(false));
// Shadows go through the pipeline too.
const ppShadow0 = await page.evaluate(() => globalThis.__mydrawShadowDraws.screen);
await call("update_elements", { updates: [{ id: "pp_b", shadow: "hard" }] });
await waitFor(() => page.evaluate((n) => globalThis.__mydrawShadowDraws.screen > n, ppShadow0), "shadows still draw through the pipeline");
await t((x) => x.pipelineSkip(null));
await sleep(200);
assert.ok(ppRed((await shadowPx([[320, 420]]))[0]), "removing the stage draws the element again");
assert.deepEqual((await t((x) => x.pipelineStats())).stages, ["zoneFold", "shadow", "jumps", "flow", "badges"], "only the built-in stages are left");

step("Path tracing (item 28): MCP trace down / up / path; show dims the rest on screen (pipeline opacity stage), exports only when asked; HUD direction / depth, click another node, Esc; right-click, ⇧⌥⌘T, path between, clear_trace");
await call("new_drawing", { title: "Trace" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "trA", x: 300, y: 400, width: 140, height: 70, label: "Alpha" },
    { type: "rectangle", id: "trB", x: 600, y: 400, width: 140, height: 70, label: "Bravo" },
    { type: "rectangle", id: "trC", x: 900, y: 400, width: 140, height: 70, label: "Charlie" },
    { type: "rectangle", id: "trD", x: 600, y: 650, width: 140, height: 70, label: "Delta" },
    { type: "arrow", id: "trAB", from: "trA", to: "trB" },
    { type: "arrow", id: "trBC", from: "trB", to: "trC" },
    { type: "arrow", id: "trDB", from: "trD", to: "trB" },
  ],
});
await call("zoom_to_fit", {});
await sleep(300);
const trIds = (r) => r.nodes.map((n) => n.id).sort();
const trDown = await call("trace", { from: "trB" });
assert.deepEqual(trIds(trDown), ["trB", "trC"], "trace B down = B, C");
assert.deepEqual(trDown.arrows, ["trBC"], "...through B → C");
assert.equal(trDown.nodes.find((n) => n.id === "trC").label, "Charlie", "trace returns labels");
assert.deepEqual(trIds(await call("trace", { from: "trB", direction: "up" })), ["trA", "trB", "trD"], "trace B up = A, D, B");
const trPath = await call("trace", { from: "trA", to: "trC" });
assert.equal(trPath.paths.length, 1, "one path A → C");
assert.deepEqual(trPath.paths[0].nodes, ["trA", "trB", "trC"], "...through B");
assert.equal((await t((x) => x.pipelineStats())).stages.includes("trace"), false, "no trace stage until a trace is shown");
// Show it: the rest dims through the pipeline's opacity stage.
await call("trace", { from: "trB", show: true });
await waitFor(async () => (await page.locator(".md-trace-hud").count()) === 1, "the trace HUD shows");
assert.equal(await page.locator(".md-trace-count").getAttribute("data-nodes"), "2", "HUD counts 2 nodes");
await waitFor(async () => (await page.locator(".md-trace-box").count()) === 2, "traced nodes get outlines");
await waitFor(async () => {
  const d = (await t((x) => x.pipelineStats())).dimmedIds;
  return d.includes("trA") && d.includes("trD") && d.includes("trAB") && !d.includes("trB") && !d.includes("trC") && !d.includes("trBC");
}, "the opacity stage dims A, D and their arrows, not B, C and B → C");
// Exports ignore the trace unless asked.
const trSvg = path.join(work, "trace.svg");
await call("export", { path: trSvg });
assert.ok(!/opacity="0\.18"/.test(fs.readFileSync(trSvg, "utf8")), "a plain export is not dimmed");
await call("export", { path: trSvg, trace: true });
assert.ok(/opacity="0\.18"/.test(fs.readFileSync(trSvg, "utf8")), "export {trace: true} dims like the screen");
// HUD: direction, depth, click another node re-traces from it.
await page.locator(".md-trace-dir[data-dir=up]").click();
await waitFor(async () => (await page.locator(".md-trace-count").getAttribute("data-nodes")) === "3", "Up: A, D, B");
await page.locator(".md-trace-dir[data-dir=down]").click();
const trAt = await screenOf(370, 435);
await page.mouse.click(trAt.x, trAt.y);
await waitFor(async () => /Alpha/.test(await page.locator(".md-trace-title").textContent()), "a click on another node traces from it");
assert.equal(await page.locator(".md-trace-count").getAttribute("data-nodes"), "3", "A down = A, B, C");
await page.locator(".md-trace-depth[data-depth='1']").click();
await waitFor(async () => (await page.locator(".md-trace-count").getAttribute("data-nodes")) === "2", "depth 1: A, B");
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-trace-hud").count()) === 0, "Esc ends the trace");
await waitFor(async () => !(await t((x) => x.pipelineStats())).stages.includes("trace"), "...and removes the stage");
// Right-click → Trace dependencies; ⇧⌥⌘T again ends it.
await call("select", { ids: ["trB"] });
const trBAt = await screenOf(670, 435);
await page.mouse.click(trBAt.x, trBAt.y, { button: "right" });
await waitFor(async () => (await page.locator(".context-menu .md-ctx-trace").count()) === 1, "context menu offers Trace dependencies");
assert.equal(await page.locator(".context-menu .md-ctx-tracepath").count(), 0, "no Trace path between with one node");
await page.locator(".context-menu .md-ctx-trace").click();
await waitFor(async () => (await page.locator(".md-trace-hud").count()) === 1, "right-click traced");
await page.locator(".md-drawing:not([style*='none']) .excalidraw").first().focus();
await page.keyboard.press(`${MOD}+Alt+Shift+KeyT`);
await waitFor(async () => (await page.locator(".md-trace-hud").count()) === 0, "⇧⌥⌘T on the traced selection ends it");
await page.keyboard.press(`${MOD}+Alt+Shift+KeyT`);
await waitFor(async () => (await page.locator(".md-trace-hud").count()) === 1, "⇧⌥⌘T traces the selection");
// Two nodes: Trace path between.
await call("select", { ids: ["trA", "trC"] });
const trCAt = await screenOf(970, 435);
await page.mouse.click(trCAt.x, trCAt.y, { button: "right" });
await waitFor(async () => (await page.locator(".context-menu .md-ctx-tracepath").count()) === 1, "context menu offers Trace path between");
await page.locator(".context-menu .md-ctx-tracepath").click();
await waitFor(async () => (await page.locator(".md-trace-hud[data-mode=path]").count()) === 1, "path mode HUD");
assert.match(await page.locator(".md-trace-title").textContent(), /Paths Alpha → Charlie/, "path title");
// A click on empty canvas ends it.
const trEmpty = await screenOf(820, 560);
await page.mouse.click(trEmpty.x, trEmpty.y);
await waitFor(async () => (await page.locator(".md-trace-hud").count()) === 0, "a click on empty canvas ends the trace");
await call("trace", { from: "trD", show: true });
await waitFor(async () => (await page.locator(".md-trace-hud").count()) === 1, "shown again");
assert.deepEqual(await call("clear_trace", {}), { cleared: true }, "clear_trace ends it");
await waitFor(async () => (await page.locator(".md-trace-hud").count()) === 0, "...and the HUD goes");

step("Arrow end labels (item 25): startLabel / endLabel beside the ends, follow a node moved by the agent and by hand, SVG export, draw.io round trip, Properties fields, null removes, deleted with the arrow; build_diagram fromLabel / toLabel; CSV from_port / to_port");
await call("new_drawing", { title: "End labels" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "elA", x: 300, y: 400, width: 160, height: 80, label: "core" },
    { type: "rectangle", id: "elB", x: 800, y: 400, width: 160, height: 80, label: "edge" },
    { type: "arrow", id: "elE", from: "elA", to: "elB", label: "10G", startLabel: "eth0", endLabel: "ge-0/0/1" },
  ],
});
await call("zoom_to_fit", {});
const elScene = async () => (await call("get_scene")).elements;
let els = await elScene();
assert.equal(els.find((e) => e.id === "elE").startLabel, "eth0", "get_scene shows the start label on the arrow");
assert.equal(els.find((e) => e.id === "elE").endLabel, "ge-0/0/1", "...and the end label");
const elLabel = (list, end) => list.find((e) => e.endLabelOf?.arrow === "elE" && e.endLabelOf.end === end);
assert.ok(elLabel(els, "start") && elLabel(els, "end"), "end labels are text elements with endLabelOf");
// Where each end of the arrow is now, from the live scene.
const elEnds = () => t((x) => { const a = x.api().getSceneElements().find((e) => e.id === "elE"); const p = a.points; return [{ x: a.x + p[0][0], y: a.y + p[0][1] }, { x: a.x + p[p.length - 1][0], y: a.y + p[p.length - 1][1] }]; });
const elNear = async (list) => {
  const [s, e] = await elEnds();
  const c = (l) => ({ x: l.x + l.width / 2, y: l.y + l.height / 2 });
  const ds = Math.hypot(c(elLabel(list, "start")).x - s.x, c(elLabel(list, "start")).y - s.y);
  const de = Math.hypot(c(elLabel(list, "end")).x - e.x, c(elLabel(list, "end")).y - e.y);
  return ds < 70 && de < 90;
};
assert.ok(await elNear(els), "each label sits beside its end");
const elS = elLabel(els, "start");
assert.ok(elS.y + elS.height <= 441, `the start label is beside the arrow, not on it (${elS.y}+${elS.height})`);
// The agent moves a node: the arrow re-routes and the label follows.
await call("move", { ids: ["elB"], dy: 200 });
els = await elScene();
assert.ok(await elNear(els), "end labels follow when the agent moves a node");
// The user drags a node: same.
const elAt = await screenOf(380, 440);
await page.mouse.move(elAt.x, elAt.y);
await page.mouse.down();
await page.mouse.move(elAt.x, elAt.y - 120, { steps: 8 });
await page.mouse.up();
await waitFor(async () => { const a = await t((x) => x.api().getSceneElements().find((e) => e.id === "elA").y); return a < 380; }, "node A dragged up");
await waitFor(async () => elNear(await elScene()), "end labels follow a hand drag");
// SVG export contains them.
const elSvg = path.join(work, "end-labels.svg");
await call("export", { path: elSvg });
const elSvgText = fs.readFileSync(elSvg, "utf8");
assert.ok(elSvgText.includes("eth0") && elSvgText.includes("ge-0/0/1") && elSvgText.includes("10G"), "the SVG export has both end labels and the middle label");
// draw.io round trip.
const elDrawio = path.join(work, "end-labels.drawio");
await call("export", { path: elDrawio });
const elXml = fs.readFileSync(elDrawio, "utf8");
assert.match(elXml, /value="eth0"[^>]*parent="elE"><mxGeometry x="-1"/, "draw.io: the start label is an edge label at x=-1");
assert.match(elXml, /value="ge-0\/0\/1"[^>]*parent="elE"><mxGeometry x="1"/, "draw.io: the end label at x=1");
await call("open_drawing", { path: elDrawio });
const elBack = (await call("get_scene")).elements.find((e) => e.type === "arrow" && e.startLabel);
assert.ok(elBack && elBack.startLabel === "eth0" && elBack.endLabel === "ge-0/0/1" && elBack.label === "10G", `draw.io round trip keeps the labels (${JSON.stringify(elBack && [elBack.startLabel, elBack.label, elBack.endLabel])})`);
await call("activate_drawing", { drawing: "End labels" });
// Properties: Start / Middle / End fields for a selected arrow.
await call("select", { ids: ["elE"] });
await waitFor(async () => (await page.locator(".md-arrow-label[data-arrow-label=start]").count()) === 1, "Properties shows the arrow label fields");
assert.equal(await page.locator(".md-arrow-label[data-arrow-label=end]").inputValue(), "ge-0/0/1", "End label field shows the label");
await page.locator(".md-arrow-label[data-arrow-label=start]").fill("eth1");
await page.locator(".md-arrow-label[data-arrow-label=start]").press("Enter");
await waitFor(async () => (await elScene()).find((e) => e.id === "elE").startLabel === "eth1", "the Start label field changes the label");
// null removes; deleting the arrow takes the rest.
await call("update_elements", { updates: [{ id: "elE", startLabel: null }] });
els = await elScene();
assert.ok(!els.find((e) => e.id === "elE").startLabel && !elLabel(els, "start"), "startLabel null removes it");
await call("delete_elements", { ids: ["elE"] });
assert.ok(!(await elScene()).some((e) => e.endLabelOf), "deleting the arrow deletes its end labels");
// build_diagram fromLabel / toLabel; CSV from_port / to_port.
await call("new_drawing", { title: "End labels built" });
await call("build_diagram", { nodes: [{ id: "sw1", label: "switch 1" }, { id: "sw2", label: "switch 2" }], edges: [{ id: "trunk", from: "sw1", to: "sw2", label: "trunk", fromLabel: "Gi0/1", toLabel: "Gi0/24" }] });
const elBuilt = (await elScene()).find((e) => e.id === "trunk");
assert.ok(elBuilt.startLabel === "Gi0/1" && elBuilt.endLabel === "Gi0/24", "build_diagram fromLabel / toLabel");
await call("import_diagram", { format: "csv", text: "from,to,from_port,to_port\nrouter,fw,eth0,port 3\n" });
assert.ok((await elScene()).some((e) => e.type === "arrow" && e.startLabel === "eth0" && e.endLabel === "port 3"), "CSV from_port / to_port become end labels");

step("Line jumps (item 26): the upper of two crossing arrows hops over the lower one (arc) or breaks (gap) in SVG and on canvas; moving the lower arrow away removes it; undo; panel row + new-arrow default; build_diagram jump; draw.io");
await call("new_drawing", { title: "Line jumps" });
await call("add_elements", {
  elements: [
    { type: "arrow", id: "ljV", x: 500, y: 300, points: [[0, 0], [0, 300]] },
    { type: "arrow", id: "ljH", x: 300, y: 450, points: [[0, 0], [500, 0]], jump: "arc" },
  ],
});
await call("zoom_to_fit", {});
const ljEl = async (id) => (await call("get_scene")).elements.find((e) => e.id === id);
assert.equal((await ljEl("ljH")).jump, "arc", "get_scene shows the jump");
assert.equal((await ljEl("ljV")).jump, undefined, "the other arrow has none");
const ljSvg = async (name) => {
  const f = path.join(work, name);
  await call("export", { path: f, padding: 0 });
  return fs.readFileSync(f, "utf8");
};
let ljText = await ljSvg("jumps-arc.svg");
assert.match(ljText, /data-md-jump="arc"/, "the SVG export wraps the jumping arrow");
const ljArc = ljText.match(/<path d="M ([\d.-]+) ([\d.-]+) A ([\d.]+) [\d.]+ 0 0 [01] ([\d.-]+) ([\d.-]+)"[^>]*data-md-jump-arc/);
assert.ok(ljArc, "the SVG has an arc path");
const [ljX1, ljY1, ljR, ljX2, ljY2] = ljArc.slice(1).map(Number);
// Scene (500, 450) is (200, 150) in the export (its top-left is the scene's (300, 300), padding 0).
assert.ok(Math.abs((ljX1 + ljX2) / 2 - 200) < 4 && Math.abs(ljY1 - 150) < 4 && Math.abs(ljY2 - 150) < 4, `the arc sits at the crossing (${ljArc[0]})`);
assert.ok(ljR >= 4 && ljR <= 9, `arc radius from the size (${ljR})`);
assert.equal((ljText.match(/data-md-jump-arc/g) ?? []).length, 1, "one arc, only on the upper arrow");
// Canvas (screen + PNG) goes through the same stage.
const ljDraws = () => page.evaluate(() => ({ ...globalThis.__mydrawJumpDraws }));
const ljBefore = await ljDraws();
await call("export", { path: path.join(work, "jumps.png") });
assert.ok((await ljDraws()).canvas > ljBefore.canvas, "the PNG export draws the jump");
// Move the lower arrow away: no crossing, no jump.
await call("update_elements", { updates: [{ id: "ljV", dx: 400 }] });
ljText = await ljSvg("jumps-none.svg");
assert.ok(!ljText.includes("data-md-jump"), "moving the lower arrow away removes the jump");
await call("update_elements", { updates: [{ id: "ljV", dx: -400 }] });
assert.match(await ljSvg("jumps-back.svg"), /data-md-jump-arc/, "moving it back brings the arc back");
// Gap style: a break, no arc.
await call("update_elements", { updates: [{ id: "ljH", jump: { style: "gap", size: 12 } }] });
assert.deepEqual((await ljEl("ljH")).jump, { style: "gap", size: 12 }, "get_scene shows a custom size");
ljText = await ljSvg("jumps-gap.svg");
assert.ok(/data-md-jump="gap"/.test(ljText) && !ljText.includes("data-md-jump-arc") && /<mask id="md-jump-/.test(ljText), "gap = masked break without an arc");
await call("undo", {});
await waitFor(async () => (await ljEl("ljH")).jump === "arc", "undo restores the arc");
// Panel row: select the upper arrow, pick Gap, one undo step; nothing selected sets the new-arrow default.
await call("select", { ids: ["ljH"] });
await waitFor(async () => (await page.locator('.md-jump[data-mode="selection"]').count()) === 1, "the Line jumps row shows for a selected arrow");
assert.equal(await page.locator(".md-jump").getAttribute("data-jump"), "arc", "the row shows the arrow's jump");
await page.locator('.md-jump-btn[data-jump-style="gap"]').click();
await waitFor(async () => (await ljEl("ljH")).jump === "gap", "the Gap button sets the jump");
await call("undo", {});
await waitFor(async () => (await ljEl("ljH")).jump === "arc", "one undo step");
await page.locator(".md-jump-open").click();
await waitFor(async () => (await page.locator('.md-more-pop[data-more-pop="jump"] .md-jump-range').count()) === 1, "the size popover opens");
await page.locator('.md-more-pop[data-more-pop="jump"] .md-jump-num').fill("14");
await page.locator('.md-more-pop[data-more-pop="jump"] .md-jump-num').press("Enter");
await waitFor(async () => JSON.stringify((await ljEl("ljH")).jump) === JSON.stringify({ style: "arc", size: 14 }), "the size field sets the size");
await page.locator('.md-more-pop[data-more-pop="jump"] .md-float-close').click();
await call("select", { ids: [] });
// Excalidraw shows the style panel with nothing selected only while a drawing tool is active.
await page.evaluate(() => window.__mydrawTest.api().setActiveTool({ type: "arrow" }));
await waitFor(async () => (await page.locator('.md-jump[data-mode="new"]').count()) === 1, "with nothing selected the row sets new arrows");
await page.locator('.md-jump[data-mode="new"] .md-jump-btn[data-jump-style="arc"]').click();
assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("mydraw.newJump") ?? "null")?.style), "arc", "the new-arrow default is saved");
await page.locator('.md-jump[data-mode="new"] .md-jump-btn[data-jump-style="none"]').click();
assert.equal(await page.evaluate(() => localStorage.getItem("mydraw.newJump")), null, "None clears the default");
await page.evaluate(() => window.__mydrawTest.api().setActiveTool({ type: "selection" }));
// connect, build_diagram (diagram-wide jump) and draw.io.
await call("add_elements", { elements: [{ type: "rectangle", id: "ljA", x: 300, y: 700, width: 100, height: 60 }, { type: "rectangle", id: "ljB", x: 700, y: 700, width: 100, height: 60 }] });
const ljC = await call("connect", { from: "ljA", to: "ljB", jump: "gap" });
assert.equal((await ljEl(ljC.id)).jump, "gap", "connect takes jump");
const ljDrawio = path.join(work, "jumps.drawio");
await call("export", { path: ljDrawio });
assert.match(fs.readFileSync(ljDrawio, "utf8"), /id="ljH"[^>]*style="[^"]*jumpStyle=arc;jumpSize=14/, "draw.io export writes jumpStyle / jumpSize");
await call("new_drawing", { title: "Line jumps built" });
await call("build_diagram", { jump: "arc", nodes: [{ id: "a" }, { id: "b" }], edges: [{ id: "ab", from: "a", to: "b" }, { id: "ba", from: "b", to: "a", jump: "none" }] });
const ljBuilt = (await call("get_scene")).elements;
assert.equal(ljBuilt.find((e) => e.id === "ab").jump, "arc", "build_diagram diagram-wide jump");
assert.equal(ljBuilt.find((e) => e.id === "ba").jump, "none", "an edge's own jump none wins (stored as never)");
// Line jumps at every crossing (a drawing setting): plain arrows jump, later ones too, None keeps one out.
await call("new_drawing", { title: "Jumps everywhere" });
await call("add_elements", {
  elements: [
    { type: "arrow", id: "jeV", x: 500, y: 300, points: [[0, 0], [0, 300]] },
    { type: "arrow", id: "jeH", x: 300, y: 450, points: [[0, 0], [500, 0]] },
  ],
});
assert.ok(!(await ljSvg("everywhere-off.svg")).includes("data-md-jump"), "plain crossing arrows don't jump by default");
const jeOn = await call("set_jumps", { style: "arc" });
assert.deepEqual(jeOn.jumps, { style: "arc", size: 8 }, "set_jumps turns it on");
await waitFor(async () => JSON.stringify((await ljEl("jeH")).jump) === JSON.stringify({ style: "arc", auto: true }), "the arrows get an automatic jump");
let jeScene = await call("get_scene");
assert.deepEqual(jeScene.jumps, { style: "arc", size: 8 }, "get_scene shows the drawing setting");
assert.equal((ljText = await ljSvg("everywhere-on.svg")).match(/data-md-jump-arc/g)?.length, 1, "the upper arrow hops over the lower one");
// An arrow added later (by the agent) jumps too; one with jump none never does.
await call("add_elements", { elements: [{ type: "arrow", id: "jeH2", x: 300, y: 380, points: [[0, 0], [500, 0]] }, { type: "arrow", id: "jeH3", x: 300, y: 520, points: [[0, 0], [500, 0]], jump: "none" }] });
await waitFor(async () => (await ljEl("jeH2")).jump?.auto === true, "an arrow added later gets the automatic jump");
assert.equal((await ljEl("jeH3")).jump, "none", "jump none keeps an arrow out");
assert.equal((await ljSvg("everywhere-more.svg")).match(/data-md-jump-arc/g)?.length, 2, "two arcs: the new arrow jumps, the none one doesn't");
// Saved in the file, flat in the meta block.
const jeFile = path.join(work, "jumps-everywhere.excalidraw");
await call("save", { path: jeFile });
assert.match(fs.readFileSync(jeFile, "utf8"), /"mydraw":\s*\{[^}]*"jumps":"arc:8"/, "the setting is saved in the drawing");
// Gap via the palette command, then off via the popover checkbox (removes only automatic stamps).
await t((x) => x.command({ type: "jumpsEverywhere", style: "gap" }));
await waitFor(async () => (await ljEl("jeH")).jump?.style === "gap", "switching the drawing to gap restamps");
await call("select", { ids: ["jeH"] });
await page.locator(".md-jump-open").click();
await waitFor(async () => (await page.locator('.md-more-pop[data-more-pop="jump"] .md-jump-all').count()) === 1, "the popover has the every-crossing switch");
assert.ok(await page.locator('.md-more-pop[data-more-pop="jump"] .md-jump-all').isChecked(), "the switch shows it is on");
await page.locator('.md-more-pop[data-more-pop="jump"] .md-jump-all').click();
await waitFor(async () => (await ljEl("jeH")).jump === undefined, "turning it off removes the automatic jumps");
jeScene = await call("get_scene");
assert.equal(jeScene.jumps, undefined, "the drawing setting is off");
assert.equal(jeScene.elements.find((e) => e.id === "jeH3").jump, "none", "an explicit none stays");
await page.locator('.md-more-pop[data-more-pop="jump"] .md-float-close').click();


step("Arrowhead size: the head grows with the stroke width (patched getArrowheadPoints), in exports too");
const ahHeight = async (title, width) => {
  await call("new_drawing", { title });
  await call("add_elements", { elements: [{ type: "arrow", id: "ahA", x: 300, y: 400, points: [[0, 0], [400, 0]], strokeWidth: width, endArrowhead: "arrow", roughness: 0 }] });
  const f = path.join(work, `head-${width}.svg`);
  await call("export", { path: f, padding: 20 });
  // How far the drawn paths reach sideways of the (horizontal) arrow: the head's spread.
  const ys = [...fs.readFileSync(f, "utf8").matchAll(/<path[^>]* d="([^"]+)"/g)].flatMap((m) => (m[1].match(/-?\d+(\.\d+)?/g) ?? []).filter((_, i) => i % 2 === 1).map(Number));
  return Math.max(...ys) - Math.min(...ys);
};
const ahThin = await ahHeight("Head thin", 2);
const ahThick = await ahHeight("Head thick", 10);
assert.ok(ahThin > 6 && ahThin < 30, `a 2 px arrow keeps Excalidraw's head (${ahThin} px wide)`);
assert.ok(ahThick > 1.5 * ahThin, `a 10 px arrow has a bigger head (${ahThick} vs ${ahThin} px wide)`);

step("Flow animation (item 27): SVG export animates, screen overlay moves the dashes, panel + palette + MCP + draw.io, presentation slides are inline SVG");
await call("new_drawing", { title: "Flow" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "fwA", x: 300, y: 320, width: 120, height: 60 },
    { type: "rectangle", id: "fwB", x: 700, y: 320, width: 120, height: 60 },
    { type: "rectangle", id: "fwC", x: 300, y: 520, width: 120, height: 60 },
  ],
});
const fwArrow = await call("connect", { from: "fwA", to: "fwB", flow: { speed: "fast" } });
const fwEl = async (id) => (await call("get_scene")).elements.find((e) => e.id === id);
assert.equal((await fwEl(fwArrow.id)).flow, "fast", "get_scene shows the flow speed");
assert.equal((await fwEl(fwArrow.id)).strokeStyle, "dashed", "a flow arrow is forced to a dash (other apps show it dashed)");
await call("zoom_to_fit", {});
// SVG export carries the keyframes and marks the arrow's dashed path.
const fwSvgFile = path.join(work, "flow.svg");
await call("export", { path: fwSvgFile, padding: 0 });
const fwSvg = fs.readFileSync(fwSvgFile, "utf8");
assert.ok(fwSvg.includes("@keyframes md-flow"), "SVG export contains @keyframes md-flow");
assert.match(fwSvg, /<path[^>]*class="md-flow"[^>]*style="--md-flow-d:-[\d.]+;--md-flow-t:[\d.]+s"/, "the arrow's dashed path carries the class and its speed");
// HTML export: same SVG inline, still allowed by the CSP (style-src 'unsafe-inline').
const fwHtmlFile = path.join(work, "flow.html");
await call("export", { path: fwHtmlFile });
const fwHtml = fs.readFileSync(fwHtmlFile, "utf8");
assert.ok(fwHtml.includes("@keyframes md-flow") && /style-src 'unsafe-inline'/.test(fwHtml), "HTML export has the keyframes and a CSP that allows inline styles");
// Screen: the overlay canvas exists, redraws only flow arrows and the dash offset moves between frames.
const fwCanvas = '.md-drawing:not([style*="display: none"]) .md-flow-canvas';
await page.waitForSelector(fwCanvas, { state: "attached" });
await waitFor(async () => (await page.locator(fwCanvas).getAttribute("data-flow-count")) === "1", "the overlay draws the one flow arrow");
const fwOffset = () => page.locator(fwCanvas).getAttribute("data-flow-offset");
const fwO1 = await fwOffset();
await page.waitForTimeout(250);
const fwO2 = await fwOffset();
assert.notEqual(fwO1, fwO2, `the dash offset changes between frames (${fwO1} -> ${fwO2})`);
assert.ok(Number(fwO2) <= 0, "offsets run toward the arrowhead (negative)");
assert.ok(await page.evaluate(() => globalThis.__mydrawFlowStats.hidden > 0), "the static copy is hidden while the overlay draws it");
// Reduced motion stands still.
await page.emulateMedia({ reducedMotion: "reduce" });
await page.waitForTimeout(150);
const fwS1 = await fwOffset();
await page.waitForTimeout(250);
assert.equal(await fwOffset(), fwS1, "reduced motion: the dashes stand still");
await page.emulateMedia({ reducedMotion: "no-preference" });
await waitFor(async () => (await fwOffset()) !== fwS1, "the animation resumes");
// The flow arrow is still exported as a still dashed arrow in PNG (not hidden by the overlay).
await call("export", { path: path.join(work, "flow.png") });
assert.ok(fs.statSync(path.join(work, "flow.png")).size > 500, "PNG export draws it");
// Panel: style + speed dropdowns, one undo step each.
await call("select", { ids: [fwArrow.id] });
await waitFor(async () => (await page.locator('.md-flow-section[data-flow="dashes"][data-speed="fast"]').count()) === 1, "the Flow row shows the arrow's style and speed");
await page.locator(".md-flow-speed").selectOption("slow");
await waitFor(async () => (await fwEl(fwArrow.id)).flow === "slow", "the speed dropdown sets the speed");
await page.locator(".md-flow-style").selectOption("off");
await waitFor(async () => (await fwEl(fwArrow.id)).flow === undefined, "Off in the style dropdown stops it");
await waitFor(async () => (await page.locator(fwCanvas).getAttribute("data-flow-count")) === "0", "no flow arrows left on the overlay");
await call("undo", {});
await waitFor(async () => (await fwEl(fwArrow.id)).flow === "slow", "one undo step");
// Every style: set from the dropdown, drawn by the overlay, and animated in the SVG export.
const fwMarks = {
  dashes: /class="md-flow"/,
  reverse: /class="md-flow"[^>]*style="--md-flow-d:\d/,
  both: /display:none/,
  packets: /<animateMotion/,
  pulse: /class="md-flow-run"/,
  comet: /class="md-flow-run"/,
  breathe: /class="md-flow-breathe"/,
  draw: /class="md-flow-draw"/,
};
for (const [style, mark] of Object.entries(fwMarks)) {
  await page.locator(".md-flow-style").selectOption(style);
  await waitFor(async () => JSON.stringify((await fwEl(fwArrow.id)).flow).includes(style) || (style === "dashes" && (await fwEl(fwArrow.id)).flow === "slow"), `the dropdown picks ${style}`);
  await page.waitForTimeout(120);
  const f = path.join(work, `flow-${style}.svg`);
  await call("export", { path: f, padding: 0 });
  const text = fs.readFileSync(f, "utf8");
  assert.match(text, mark, `the SVG export animates the ${style} style`);
  if (style !== "packets") assert.ok(text.includes("@keyframes md-flow"), `and carries the keyframes (${style}; packets use SMIL, no CSS)`);
  assert.equal(await page.locator(fwCanvas).getAttribute("data-flow-count"), "1", `the overlay draws the ${style} style`);
  if (style !== "dashes" && style !== "draw") {
    const o1 = await fwOffset();
    await page.waitForTimeout(250);
    const o2 = await fwOffset();
    assert.notEqual(o1, o2, `the ${style} style moves between frames (${o1} -> ${o2})`);
  }
}
assert.equal((await fwEl(fwArrow.id)).strokeStyle, "dashed", "the dash styles kept the dash");
await page.locator(".md-flow-style").selectOption("dashes");
await waitFor(async () => (await fwEl(fwArrow.id)).flow === "slow", "back to marching dashes");
// Palette entry toggles the selected arrows.
await page.evaluate(() => document.querySelector('.md-drawing:not([style*="display: none"]) .excalidraw')?.focus());
await page.keyboard.press(`${MOD}+Shift+P`);
await page.fill(".md-pal-input", "animate arrows");
await page.keyboard.press("Enter");
await waitFor(async () => (await fwEl(fwArrow.id)).flow === undefined, "the palette entry turns the selected arrows' flow off");
// MCP: update_elements, add_elements and build_diagram edges / kinds.
await call("update_elements", { updates: [{ id: fwArrow.id, flow: true }] });
assert.equal((await fwEl(fwArrow.id)).flow, "normal", "flow: true = normal speed");
await call("update_elements", { updates: [{ id: fwArrow.id, flow: { style: "comet", speed: "fast" } }] });
assert.deepEqual((await fwEl(fwArrow.id)).flow, { style: "comet", speed: "fast" }, "get_scene shows style and speed for the other styles");
await call("update_elements", { updates: [{ id: fwArrow.id, flow: "none" }] });
assert.equal((await fwEl(fwArrow.id)).flow, undefined, "flow none removes it");
await call("add_elements", { elements: [{ type: "arrow", id: "fwX", x: 300, y: 700, points: [[0, 0], [300, 0]], flow: "slow" }, { type: "arrow", id: "fwP", x: 300, y: 760, points: [[0, 0], [300, 0]], flow: "packets" }] });
assert.notEqual((await fwEl("fwP")).strokeStyle, "dashed", "a packets arrow keeps its solid line");
assert.equal((await fwEl("fwX")).flow, "slow", "add_elements takes flow");
assert.equal((await fwEl("fwX")).strokeStyle, "dashed", "and dashes a solid arrow");
await assert.rejects(call("update_elements", { updates: [{ id: "fwA", flow: true }] }), /flow applies to arrows/, "flow on a shape is refused");
// draw.io both ways.
await call("update_elements", { updates: [{ id: fwArrow.id, flow: "fast" }] });
const fwDrawio = path.join(work, "flow.drawio");
await call("export", { path: fwDrawio });
assert.match(fs.readFileSync(fwDrawio, "utf8"), /style="[^"]*flowAnimation=1/, "draw.io export writes flowAnimation=1");
await call("open_drawing", { path: fwDrawio });
await waitFor(async () => (await call("get_scene")).elements.some((e) => e.type === "arrow" && e.flow === "normal"), "draw.io import reads flowAnimation=1");
await call("new_drawing", { title: "Flow built" });
await call("build_diagram", {
  nodes: [{ id: "a" }, { id: "b" }, { id: "c" }],
  edges: [{ id: "ab", from: "a", to: "b", kind: "Traffic" }, { id: "bc", from: "b", to: "c", flow: "fast" }, { id: "ca", from: "c", to: "a", flow: false, kind: "Traffic" }],
  kinds: { Traffic: { flow: "slow" } },
  legend: false,
});
const fwBuilt = (await call("get_scene")).elements.filter((e) => e.type === "arrow");
const fwOfEdge = (id) => fwBuilt.find((e) => e.id === id)?.flow;
assert.deepEqual([fwOfEdge("ab"), fwOfEdge("bc"), fwOfEdge("ca")], ["slow", "fast", undefined], "build_diagram: kind flow, own flow, and an own false that beats the kind");
// Presentation: slides are inline SVG, and the flow arrow animates inside one.
await call("new_drawing", { title: "Flow deck" });
await call("add_elements", { elements: [{ type: "rectangle", id: "fdA", x: 300, y: 320, width: 120, height: 60 }, { type: "rectangle", id: "fdB", x: 700, y: 320, width: 120, height: 60 }] });
await call("connect", { from: "fdA", to: "fdB", flow: true });
await page.evaluate(() => document.querySelector('.md-drawing:not([style*="display: none"]) .excalidraw')?.focus());
await page.keyboard.press(`${MOD}+Alt+Enter`);
await page.waitForSelector(".md-present .md-present-slide svg", { timeout: 15000 });
assert.equal(await page.locator(".md-present img").count(), 0, "presentation slides are SVG, not PNG images");
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".md-present-slide path.md-flow")).animationName), "md-flow", "the slide's flow path runs the md-flow animation");
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-present")), "Escape leaves the presentation");

step("Flows (item 29): set_flow / list_flows / play_flow (screenshot per step), playback dims the rest and steps with the keys, Esc restores; saved in the file and dirties the tab; Save trace as flow; panel + Step from selection; HTML export plays the steps; presentation of a flow; build_diagram steps make a flow");
await call("new_drawing", { title: "Flows" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "flA", x: 300, y: 400, width: 140, height: 70, label: "Client" },
    { type: "rectangle", id: "flB", x: 600, y: 400, width: 140, height: 70, label: "API" },
    { type: "rectangle", id: "flC", x: 900, y: 400, width: 140, height: 70, label: "DB" },
    { type: "rectangle", id: "flD", x: 600, y: 650, width: 140, height: 70, label: "Cache" },
    { type: "arrow", id: "flAB", from: "flA", to: "flB" },
    { type: "arrow", id: "flBC", from: "flB", to: "flC" },
    { type: "arrow", id: "flBD", from: "flB", to: "flD" },
  ],
});
await call("zoom_to_fit", {});
const flPath = path.join(work, "flows.excalidraw");
await call("save", { path: flPath });
const flSet = await call("set_flow", {
  name: "Request",
  steps: [
    { caption: "The client calls the API", ids: ["flA"] },
    { caption: "API reads the DB", ids: ["flB", "flC"] },
    { caption: "API fills the cache", ids: ["flB", "flD", "gone"], camera: "keep" },
  ],
});
assert.equal(flSet.flow.steps.length, 3, "set_flow stores three steps");
assert.match(flSet.warning ?? "", /gone/, "set_flow warns about ids not in the drawing");
assert.equal(flSet.flow.steps[1].labels.join(), "API,DB", "steps list the labels of what they show");
// Unsaved now, unless autosave has already written the flow.
await waitFor(async () => (await t((x) => x.state())).tabs.find((tb) => tb.filePath === flPath)?.dirty === true || /"flows"/.test(fs.readFileSync(flPath, "utf8")), "a flow edit marks the drawing unsaved");
assert.deepEqual((await call("get_scene")).flows, [{ id: flSet.flow.id, name: "Request", steps: 3 }], "get_scene lists the flows");
await call("save", { path: flPath });
assert.equal(JSON.parse(fs.readFileSync(flPath, "utf8")).mydrawData.flows[0].steps[1].caption, "API reads the DB", "flows are saved in the file's mydrawData");
// play_flow: a screenshot per step, then the app plays it.
const flPlayed = await callRaw("play_flow", { flow: "Request" });
assert.ok(!flPlayed.isError, `play_flow works (${flPlayed.content?.[0]?.text})`);
assert.equal(flPlayed.content.filter((c) => c.type === "image").length, 3, "play_flow returns one screenshot per step");
assert.deepEqual(JSON.parse(flPlayed.content[0].text).steps[2].missing, ["gone"], "...and names the missing ids");
await waitFor(async () => (await page.locator(".md-flowplay[data-index='0']").count()) === 1, "the caption bar shows step 1");
assert.match(await page.locator(".md-flowplay-caption").textContent(), /client calls/, "step 1 caption");
assert.equal((await t((x) => x.pipelineStats())).stages.includes("flowplay"), true, "the flowplay stage is on while playing");
await page.keyboard.press("ArrowRight");
await waitFor(async () => (await page.locator(".md-flowplay[data-index='1']").count()) === 1, "→ goes to step 2");
await waitFor(async () => {
  const d = (await t((x) => x.pipelineStats())).dimmedIds;
  return d.includes("flA") && d.includes("flD") && d.includes("flBD") && !d.includes("flB") && !d.includes("flC") && !d.includes("flBC");
}, "step 2 dims Client and Cache, not API, DB or the arrow between them");
await waitFor(async () => (await page.locator(".md-flow-box").count()) === 2, "step 2 outlines its two nodes");
await page.locator(".md-flowplay-prev").click();
await waitFor(async () => (await page.locator(".md-flowplay[data-index='0']").count()) === 1, "← button goes back");
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-flowplay").count()) === 0, "Esc ends the flow");
await waitFor(async () => !(await t((x) => x.pipelineStats())).stages.includes("flowplay"), "...and removes the stage");
// Save trace as flow (the HUD button), into the panel.
await call("trace", { from: "flA", show: true });
await waitFor(async () => (await page.locator(".md-trace-hud").count()) === 1, "a trace shows");
await page.locator(".md-trace-saveflow").click();
await waitFor(async () => (await call("list_flows")).flows.length === 2, "Save as flow adds a flow");
const flTraced = (await call("list_flows")).flows[1];
assert.deepEqual(flTraced.steps.map((st) => st.caption.replace("Cache, DB", "DB, Cache")), ["Start: Client", "Downstream 1: API", "Downstream 2: DB, Cache"], "one step per depth of the trace");
await waitFor(async () => (await page.locator(".md-flows").count()) === 1, "the Flows panel opens");
await page.locator(".md-flows-helpbtn").click();
await waitFor(async () => /\+ Step from selection/.test((await page.locator(".md-flows-help").textContent()) ?? ""), "the panel's ? shows how to make and play flows");
await page.locator(".md-flows-helpbtn").click();
await waitFor(async () => (await page.locator(".md-flows-help").count()) === 0, "...and ? again hides it");
await call("clear_trace", {});
// Panel: + Step from selection, then play from the panel; a trace and a flow never show together.
await call("select", { ids: ["flD"] });
await page.locator(".md-flows-addstep").click();
await waitFor(async () => (await call("list_flows")).flows[1].steps.length === 4, "+ Step from selection adds a step");
assert.deepEqual((await call("list_flows")).flows[1].steps[3].ids, ["flD"], "...showing the selection");
await page.locator(".md-flows-step[data-index='3'] .md-flows-caption").fill("Cache warm");
await waitFor(async () => (await call("list_flows")).flows[1].steps[3].caption === "Cache warm", "captions are edited in the panel");
await page.locator(".md-flows-play").click();
await waitFor(async () => (await page.locator(".md-flowplay[data-count='4']").count()) === 1, "Play in the panel plays the picked flow");
await call("trace", { from: "flB", show: true });
await waitFor(async () => (await page.locator(".md-flowplay").count()) === 0, "a trace ends the flow");
await call("clear_trace", {});
// HTML export plays the flows: one dimmed picture per step.
const flHtml = path.join(work, "flows.html");
await call("export", { path: flHtml });
const flHtmlText = fs.readFileSync(flHtml, "utf8");
assert.ok(flHtmlText.includes('data-play="0"') && flHtmlText.includes('data-play="1"'), "the HTML export has a button per flow");
assert.equal((flHtmlText.match(/class="md-step"/g) ?? []).length, 7, "...and a picture per step (3 + 4)");
assert.ok(/opacity="0\.18"/.test(flHtmlText) && flHtmlText.includes("API reads the DB") && flHtmlText.includes('id="player-next"'), "...dimmed like the step, with captions and prev / next");
assert.ok(!/opacity="0\.18"/.test(flHtmlText.slice(0, flHtmlText.indexOf('id="flows"'))), "the main picture is not dimmed");
// SVG shadows sit on their shape wherever it is (the filter box used to be off by the shape's x / y,
// which clipped shadowed shapes out of SVG exports and presentation slides), and so do badges.
await call("update_elements", { updates: [{ id: "flC", shadow: "soft" }] });
const flShSvg = path.join(work, "flows-shadow.svg");
await call("export", { path: flShSvg });
{
  const svg = fs.readFileSync(flShSvg, "utf8");
  const f = /<filter id="md-sh-flC"[^>]*\bx="([-\d.]+)"[^>]*\by="([-\d.]+)"[^>]*\bwidth="([-\d.]+)"[^>]*\bheight="([-\d.]+)"[\s\S]*?<g filter="url\(#md-sh-flC\)"><g[^>]*transform="translate\(([-\d.]+) ([-\d.]+)\)/.exec(svg);
  assert.ok(f, "the shadowed shape has a filter in the SVG");
  const [fx, fy, fw, fh, tx, ty] = f.slice(1).map(Number);
  assert.ok(fx <= tx && fy <= ty && fx + fw >= tx + 140 && fy + fh >= ty + 70, `the shadow filter covers its shape (filter ${fx},${fy} ${fw}x${fh}, shape at ${tx},${ty})`);
}
// Presentation of a flow: a slide per step with its caption.
await page.locator(".md-flows-pick").selectOption(flSet.flow.id);
await page.locator(".md-flows-present").click();
await page.waitForSelector(".md-present .md-present-slide svg", { timeout: 15000 });
assert.equal(await page.locator(".md-present").getAttribute("data-count"), "3", "the presentation has a slide per step");
assert.match(await page.locator(".md-present-caption").textContent(), /client calls/, "the slide shows the step's caption");
await page.keyboard.press("ArrowRight");
await waitFor(async () => /reads the DB/.test((await page.locator(".md-present-caption").textContent()) ?? ""), "→ goes to the next step's slide");
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-present")), "Escape leaves the presentation");
await t((x) => x.command({ type: "toggleFlows" }));
await waitFor(async () => (await page.locator(".md-flows").count()) === 0, "toggleFlows closes the panel");
assert.deepEqual(await call("set_flow", { name: "Request", delete: true }), { deleted: flSet.flow.id }, "set_flow delete");
// build_diagram: numbered edge steps make a flow; `flows` adds named ones (a sub-flow by name).
await call("new_drawing", { title: "Flow steps" });
const flBuilt = await call("build_diagram", {
  title: "Checkout",
  nodes: [{ id: "u", label: "User" }, { id: "w", label: "Web" }, { id: "p", label: "Pay" }],
  edges: [{ id: "uw", from: "u", to: "w", step: 1 }, { id: "wp", from: "w", to: "p", step: 2 }],
  steps: ["User opens the cart", "Web charges the card"],
  flows: [
    { name: "Overview", steps: [{ caption: "All of it", ids: ["u", "w", "p"], sub: "Payment" }] },
    { name: "Payment", steps: [{ caption: "Pay", ids: ["p"] }] },
  ],
  legend: false,
});
assert.deepEqual(flBuilt.flows, ["Checkout steps", "Overview", "Payment"], "build_diagram reports the flows it made");
const flList = (await call("list_flows")).flows;
assert.deepEqual(flList.find((f) => f.name === "Checkout steps").steps.map((st) => st.caption), ["1. User opens the cart", "2. Web charges the card"], "numbered steps make a flow with the steps' text");
assert.equal(flList.find((f) => f.name === "Overview").steps[0].sub, flList.find((f) => f.name === "Payment").id, "a sub-flow named before it is defined resolves");
// Sub-flow playback: Enter opens it, ↑ goes back.
await call("play_flow", { flow: "Overview", screenshots: false });
await waitFor(async () => (await page.locator(".md-flowplay-sub").count()) === 1, "a step with a detail flow offers it");
await page.keyboard.press("Enter");
await waitFor(async () => (await page.locator(".md-flowplay[data-depth='1']").count()) === 1, "Enter opens the detailed flow");
await page.keyboard.press("ArrowUp");
await waitFor(async () => (await page.locator(".md-flowplay[data-depth='0']").count()) === 1, "↑ goes back to the flow that opened it");
assert.deepEqual(await call("play_flow", { stop: true }), { stopped: true }, "play_flow stop ends it");
await waitFor(async () => (await page.locator(".md-flowplay").count()) === 0, "...and the bar goes");

step("Components (item 19): create from an icon node, place 3 linked copies with their own labels, Edit component mode (double-click, dim, Done) recolors every copy and keeps their labels; detach one, it no longer follows; saved in the file; This drawing tab; build_diagram component nodes");
await call("new_drawing", { title: "Components" });
const cmRtr = (await call("search_stencils", { query: "testrouter" })).items[0];
const cmBase = await call("place_stencil", { id: cmRtr.id, x: 300, y: 400, label: "Router" });
const cmMade = await call("create_component", { ids: [cmBase.node], name: "Router" });
assert.equal(cmMade.component.version, 1, "create_component makes version 1");
assert.equal(cmMade.component.instances, 1, "...and the selection is its first instance");
const cmCopies = [];
for (const [i, label] of ["edge-1", "edge-2", "edge-3"].entries()) {
  cmCopies.push(await call("place_component", { name: "Router", x: 300 + (i + 1) * 220, y: 400, label, properties: { ip: `10.0.0.${i + 1}` } }));
}
assert.equal((await call("list_components")).components[0].instances, 4, "three copies placed (four instances)");
const cmScene = async () => t((x) => x.api().getSceneElements().filter((e) => !e.isDeleted).map((e) => ({ id: e.id, type: e.type, x: e.x, y: e.y, width: e.width, height: e.height, text: e.text, fileId: e.fileId, groupIds: e.groupIds, cd: e.customData ?? {} })));
const cmLabels = async () => (await cmScene()).filter((e) => e.type === "text" && e.cd.mydrawInstance).map((e) => e.text).sort();
assert.deepEqual(await cmLabels(), ["Router", "edge-1", "edge-2", "edge-3"], "each copy has its own label");
assert.ok((await t((x) => x.api().getSceneElements().filter((e) => e.customData?.mydrawInstance).every((e) => e.locked === false && e.isDeleted === false))), "copies are drag-selectable (locked: false, isDeleted: false)");
const cmNode1 = (await call("get_scene")).elements.find((e) => e.id === cmCopies[0].node);
assert.equal(cmNode1.instanceOf.component, "Router", "get_scene shows instanceOf");
assert.equal(cmNode1.data?.ip, "10.0.0.1", "place_component sets the copy's own properties");
// An arrow to a copy stays bound through the edit.
await call("add_elements", { elements: [{ type: "rectangle", id: "cmSrc", x: 520, y: 700, width: 120, height: 60, label: "Client" }, { type: "arrow", id: "cmArrow", from: "cmSrc", to: cmCopies[1].node }] });
await call("zoom_to_fit", {});
const cmPath = path.join(work, "components.excalidraw");
await call("save", { path: cmPath });
assert.equal(JSON.parse(fs.readFileSync(cmPath, "utf8")).mydrawData.components[0].name, "Router", "components are saved in the file's mydrawData");
// Edit mode: double-click the second copy's icon.
const cmImgOf = async (node) => {
  const all = await cmScene();
  const g = all.find((n) => n.id === node).groupIds.at(-1);
  return all.find((e) => e.type === "image" && e.groupIds.at(-1) === g);
};
const cmImg2 = await cmImgOf(cmCopies[1].node);
const cmAt = await screenOf(cmImg2.x + cmImg2.width / 2, cmImg2.y + cmImg2.height / 2);
await page.mouse.dblclick(cmAt.x, cmAt.y);
await waitFor(async () => (await page.locator(".md-comp-edit").count()) === 1, "double-click an instance opens Edit component mode");
assert.match(await page.locator(".md-comp-edit").textContent(), /Router/, "the banner names the component");
await waitFor(async () => (await t((x) => x.pipelineStats())).stages.includes("component-edit"), "the rest of the drawing dims while editing");
await call("recolor", { ids: [cmImg2.id], color: "#e03131" });
await page.locator(".md-comp-done").click();
await waitFor(async () => (await page.locator(".md-comp-edit").count()) === 0, "Done closes the banner");
await waitFor(async () => (await call("list_components")).components[0].version === 2, "Done saves version 2");
const cmColors = async () => (await cmScene()).filter((e) => e.type === "image" && e.cd.mydrawInstance).map((e) => e.cd.mydrawIconColor ?? "original");
assert.deepEqual(await cmColors(), ["#e03131", "#e03131", "#e03131", "#e03131"], "every instance's icon follows the edit");
assert.deepEqual(await cmLabels(), ["Router", "edge-1", "edge-2", "edge-3"], "...and every copy keeps its own label");
assert.equal((await cmScene()).find((e) => e.id === cmCopies[0].node).cd.ip, "10.0.0.1", "...and its own properties");
const cmArrowNow = (await call("get_scene")).elements.find((e) => e.id === "cmArrow");
assert.equal(cmArrowNow.to, cmCopies[1].node, "an arrow bound to a copy stays bound");
assert.ok(!(await t((x) => x.pipelineStats())).stages.includes("component-edit"), "nothing is dimmed after Done");
// Properties shows what it is an instance of.
await call("select", { ids: [cmCopies[2].node] });
await waitFor(async () => /Instance of Router \(v2\)/.test((await page.locator(".md-props-instance").textContent().catch(() => "")) ?? ""), "Properties shows Instance of Router (v2)");
// Detach the third copy from the right-click menu.
const cmImg3 = await cmImgOf(cmCopies[2].node);
const cmAt3 = await screenOf(cmImg3.x + cmImg3.width / 2, cmImg3.y + cmImg3.height / 2);
await page.mouse.click(cmAt3.x, cmAt3.y, { button: "right" });
await page.hover(".context-menu .md-ctx-organize");
await page.hover(".context-menu .md-ctx-compsub");
await page.locator(".context-menu .md-ctx-compdetach").click();
await waitFor(async () => (await call("list_components")).components[0].instances === 3, "Detach leaves three linked instances");
// Change the component again through the agent: the detached copy keeps the old colour.
const cmImg1 = await cmImgOf(cmCopies[0].node);
await call("recolor", { ids: [cmImg1.id], color: "#1971c2" });
const cmUpd = await call("update_component", { name: "Router", ids: [cmCopies[0].node] });
assert.equal(cmUpd.instancesUpdated, 3, "update_component updates the linked instances");
const cmImg3b = (await cmScene()).find((e) => e.id === cmImg3.id);
assert.equal(cmImg3b.cd.mydrawIconColor, "#e03131", "the detached copy no longer follows");
assert.ok(!cmImg3b.cd.mydrawInstance, "...and has no link");
assert.equal((await cmImgOf(cmCopies[1].node)).cd.mydrawIconColor, "#1971c2", "a linked copy follows update_component");
// Stencils panel: This drawing tab lists the component.
if ((await page.locator(".md-panel").count()) === 0) await t((x) => x.command({ type: "toggleStencils" }));
await waitFor(async () => (await page.locator('.md-panel-filter [data-filter="drawing"]').count()) === 1, "the Stencils panel has a This drawing tab");
await page.locator('.md-panel-filter [data-filter="drawing"]').click();
await waitFor(async () => (await page.locator('.md-comp-tile[data-component="cmp-router"]').count()) === 1, "...listing the component");
await page.locator('.md-comp-tile[data-component="cmp-router"]').click();
await waitFor(async () => (await call("list_components")).components[0].instances === 4, "clicking it inserts a linked copy");
await page.locator('.md-panel-filter [data-filter="all"]').click();
// build_diagram: a component node is an instance, arrows bound to it.
const cmDiag = await call("build_diagram", { nodes: [{ id: "cmA", label: "web" }, { id: "cmB", component: "Router", label: "core-rtr" }], edges: [{ from: "cmA", to: "cmB" }], x: 300, y: 1200, zoom: false });
assert.ok(cmDiag, "build_diagram with a component node");
const cmB = (await call("get_scene")).elements.find((e) => e.id === "cmB");
assert.equal(cmB?.instanceOf?.component, "Router", "the component node is an instance");
assert.ok((await cmLabels()).includes("core-rtr"), "...with its own label");
assert.ok((await call("get_scene")).elements.some((e) => e.type === "arrow" && e.from === "cmA" && e.to === "cmB"), "...and the edge is bound to it");
await call("save", { path: cmPath });

step("Master page (item 21): a starter title block on 3 frames with the right {page}/{pages}, a new frame gets one, a deleted frame loses it, a moved / resized frame keeps it at the anchor; Edit master (dialog) shows the fields and Done updates every page; SVG / PDF exports show it, master: false leaves it out; on / off and per-page opt-out in the dialog");
await call("new_drawing", { title: "Master" });
await call("add_elements", {
  elements: [
    { type: "frame", id: "mpA", x: 0, y: 300, width: 600, height: 400, name: "One", children: [] },
    { type: "frame", id: "mpB", x: 700, y: 300, width: 600, height: 400, name: "Two", children: [] },
    { type: "frame", id: "mpC", x: 0, y: 800, width: 600, height: 400, name: "Three", children: [] },
    { type: "rectangle", id: "mpR", x: 40, y: 340, width: 120, height: 60, label: "web" },
  ],
});
await call("raw_update", { elements: [{ id: "mpR", frameId: "mpA" }] });
const mpSet = await call("set_master", { template: "simple", fields: { title: "Core network", author: "Ops" } });
assert.equal(mpSet.master.component, "Title block", "set_master template makes the master component");
const mpMembers = async () => t((x) => x.api().getSceneElements().filter((e) => !e.isDeleted && e.customData?.mydrawMasterOf).map((e) => ({ id: e.id, type: e.type, frame: e.customData.mydrawMasterOf, frameId: e.frameId, locked: e.locked, text: e.text, x: e.x, y: e.y, w: e.width, h: e.height, bg: e.backgroundColor })));
const mpPageText = async () => {
  const out = {};
  for (const m of await mpMembers()) if (m.type === "text" && /Page/.test(m.text)) out[m.frame] = m.text.replace(/^.*·\s*/, "");
  return out;
};
await waitFor(async () => JSON.stringify(await mpPageText()) === JSON.stringify({ mpA: "Page 1 of 3", mpB: "Page 2 of 3", mpC: "Page 3 of 3" }), "every frame shows its own page number");
const mpAll = await mpMembers();
assert.ok(mpAll.every((m) => m.locked === true && m.frameId === m.frame), "master copies are locked children of their frame");
assert.ok(mpAll.some((m) => m.text === "Core network"), "{title} comes from the master's fields");
const mpBox = (f, all) => all.filter((m) => m.frame === f && m.type === "rectangle").sort((a, b) => b.w * b.h - a.w * a.h)[0];
let mpRect = mpBox("mpA", mpAll);
const mpFrame = async (id) => t((x, fid) => { const f = x.api().getSceneElements().find((e) => e.id === fid); return { x: f.x, y: f.y, w: f.width, h: f.height }; }, id);
const mpFA = await mpFrame("mpA");
assert.ok(Math.abs(mpRect.x + mpRect.w - (mpFA.x + mpFA.w - 20)) < 1 && Math.abs(mpRect.y + mpRect.h - (mpFA.y + mpFA.h - 20)) < 1, `bottom-right anchor 20 px in, got ${mpRect.x + mpRect.w},${mpRect.y + mpRect.h}`);
const mpScene = await call("get_scene");
assert.equal(mpScene.master.pages, 3, "get_scene shows the master");
assert.ok(mpScene.elements.some((e) => e.masterOf === "mpB"), "...and masterOf on the copies");
// A new frame gets one; page counts follow.
await call("add_elements", { elements: [{ type: "frame", id: "mpD", x: 700, y: 800, width: 600, height: 400, name: "Four", children: [] }] });
await waitFor(async () => (await mpPageText()).mpD === "Page 4 of 4" && (await mpPageText()).mpA === "Page 1 of 4", "a new frame gets the master; every page now says of 4");
// Moving / resizing a frame keeps the master at the anchor.
await call("raw_update", { elements: [{ id: "mpB", x: 760, width: 700 }] });
await waitFor(async () => {
  const r = mpBox("mpB", await mpMembers());
  const f = await mpFrame("mpB");
  return r && f.w === 700 && Math.abs(r.x + r.w - (f.x + f.w - 20)) < 1;
}, "a moved / resized frame keeps its master at the anchor");
// A deleted frame loses it.
await call("delete_elements", { ids: ["mpD"] });
await waitFor(async () => !(await mpMembers()).some((m) => m.frame === "mpD") && (await mpPageText()).mpC === "Page 3 of 3", "a deleted frame's master goes; pages count 3 again");
// Edit master from the dialog: the fields show while editing; Done updates every page.
await t((x) => x.command({ type: "masterPage" }));
await page.waitForSelector(".md-master", { timeout: 5000 });
assert.equal(await page.locator(".md-master-status").getAttribute("data-enabled"), "1");
await page.locator(".md-master-edit").click();
await waitFor(async () => (await page.locator(".md-comp-edit").count()) === 1, "Edit master opens Edit component mode");
await waitFor(async () => (await mpMembers()).some((m) => m.frame === "mpA" && m.text === "{title}"), "...the edited copy shows its fields");
const mpEditRect = mpBox("mpA", await mpMembers());
await call("update_elements", { updates: [{ id: mpEditRect.id, backgroundColor: "#ffec99" }] });
await page.locator(".md-comp-done").click();
await waitFor(async () => {
  const all = await mpMembers();
  return ["mpA", "mpB", "mpC"].every((f) => mpBox(f, all)?.bg === "#ffec99") && all.every((m) => m.locked === true);
}, "Done: every page's title block follows the edit (locked again)");
assert.deepEqual(await mpPageText(), { mpA: "Page 1 of 3", mpB: "Page 2 of 3", mpC: "Page 3 of 3" }, "...with the right page numbers");
assert.equal((await call("list_components")).components.find((c) => c.name === "Title block").version, 2, "the master is version 2");
// Exports.
const mpSvg = await call("export", { path: path.join(work, "master-b.svg"), scope: "frame", frame: "Two" });
assert.ok(mpSvg);
assert.ok(fs.readFileSync(path.join(work, "master-b.svg"), "utf8").includes("Page 2 of 3"), "a frame's SVG shows its master");
await call("export", { path: path.join(work, "master-b-off.svg"), scope: "frame", frame: "Two", master: false });
assert.ok(!fs.readFileSync(path.join(work, "master-b-off.svg"), "utf8").includes("Page 2 of 3"), "master: false leaves it out");
await call("export", { path: path.join(work, "master.pdf"), scope: "frames" });
await call("export", { path: path.join(work, "master-off.pdf"), scope: "frames", master: false });
const mpPdf = fs.readFileSync(path.join(work, "master.pdf"));
assert.equal((mpPdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length, 3, "PDF of the frames: 3 pages");
assert.ok(mpPdf.length > fs.readFileSync(path.join(work, "master-off.pdf")).length, "the PDF with the master holds more than without");
// Dialog: per-page opt-out and on / off.
await t((x) => x.command({ type: "masterPage" }));
await page.waitForSelector(".md-master", { timeout: 5000 });
await page.locator('.md-master-frame[data-frame="mpC"]').uncheck();
await waitFor(async () => !(await mpMembers()).some((m) => m.frame === "mpC") && (await mpPageText()).mpB === "Page 2 of 3", "a page can opt out (others still count it)");
await page.locator('.md-master-frame[data-frame="mpC"]').check();
await page.locator(".md-master-enabled").uncheck();
await waitFor(async () => (await mpMembers()).length === 0, "switched off: no page shows it");
await page.locator(".md-master-enabled").check();
await waitFor(async () => Object.keys(await mpPageText()).length === 3, "switched on again: every page");
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-master").count()) === 0, "Esc closes the dialog");
const mpPath = path.join(work, "master.excalidraw");
await call("save", { path: mpPath });
assert.equal(JSON.parse(fs.readFileSync(mpPath, "utf8")).mydrawData.components.find((c) => c.master).master.anchor.corner, "br", "the master is saved on its component");
await call("remove_master", {});
await waitFor(async () => (await mpMembers()).length === 0, "remove_master takes it off every page");

step("Layers and tags (item 22): set_layer creates a layer and moves a shape in; hidden = not drawn, not clickable, absent from the SVG (layers: all brings it back); locked = drawn but not selectable; Layers panel (rows, eye, + New layer = active layer stamps new shapes); tags + select where tag + tag filter; saved in the file; draw.io round trip keeps the layer");
await call("new_drawing", { title: "Layers" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "ly_a", x: 300, y: 400, width: 160, height: 100, backgroundColor: "#e03131", strokeColor: "#e03131", fillStyle: "solid" },
    { type: "rectangle", id: "ly_b", x: 600, y: 400, width: 160, height: 100, backgroundColor: "#1971c2", strokeColor: "#1971c2", fillStyle: "solid" },
  ],
});
const lyMade = await call("set_layer", { layer: "Notes", ids: ["ly_a"] });
assert.equal(lyMade.created, true, "set_layer creates a missing layer");
assert.equal(lyMade.moved, 1, "...and moves the shape into it");
const lyList = await call("list_layers");
assert.deepEqual(lyList.layers.map((l) => [l.name, l.elements]), [["Notes", 1], ["Layer 1", 1]], "list_layers: top first with counts");
const lyNotes = lyList.layers[0].id;
assert.equal((await call("get_scene")).elements.find((e) => e.id === "ly_a").layer, lyNotes, "get_scene shows the layer");
const lyPx = (pts) =>
  page.evaluate((pts) => {
    const st = window.__mydrawTest.api().getAppState();
    const dpr = window.devicePixelRatio || 1;
    const c = document.querySelector('.md-drawing:not([style*="display: none"]) canvas.excalidraw__canvas.static');
    return pts.map(([sx, sy]) => {
      const d = c.getContext("2d").getImageData(Math.round((sx + st.scrollX) * st.zoom.value * dpr), Math.round((sy + st.scrollY) * st.zoom.value * dpr), 1, 1).data;
      return [d[0], d[1], d[2]];
    });
  }, pts);
const lyRed = (p) => p[0] > 180 && p[1] < 90 && p[2] < 90;
const lyClient = (sx, sy) => t((x, sx, sy) => { const st = x.api().getAppState(); return [(sx + st.scrollX) * st.zoom.value + st.offsetLeft, (sy + st.scrollY) * st.zoom.value + st.offsetTop]; }, sx, sy);
const lySel = () => t((x) => Object.keys(x.api().getAppState().selectedElementIds).filter((id) => x.api().getAppState().selectedElementIds[id]).sort());
await sleep(300);
assert.ok(lyRed((await lyPx([[380, 450]]))[0]), "before: the red box is drawn");
// Hidden layer: not drawn, not clickable, not in the SVG.
await call("set_layer", { layer: "Notes", visible: false });
await sleep(300);
assert.ok(!lyRed((await lyPx([[380, 450]]))[0]), "a hidden layer is not drawn");
await page.mouse.click(...(await lyClient(900, 700)));
await page.mouse.click(...(await lyClient(380, 450)));
await sleep(200);
assert.deepEqual(await lySel(), [], "a click on a hidden layer's shape selects nothing");
await call("export", { path: path.join(work, "layers.svg") });
const lySvg = fs.readFileSync(path.join(work, "layers.svg"), "utf8").toLowerCase();
assert.ok(!lySvg.includes("#e03131") && lySvg.includes("#1971c2"), "the SVG leaves the hidden layer out");
await call("export", { path: path.join(work, "layers-all.svg"), layers: "all" });
assert.ok(fs.readFileSync(path.join(work, "layers-all.svg"), "utf8").toLowerCase().includes("#e03131"), "layers: all includes it");
assert.ok(!lyRed((await lyPx([[380, 450]]))[0]), "...without showing it on screen");
// Locked layer: drawn, but clicks pass through.
await call("set_layer", { layer: "Notes", visible: true, locked: true });
await sleep(300);
assert.ok(lyRed((await lyPx([[380, 450]]))[0]), "a locked layer is drawn");
await page.mouse.click(...(await lyClient(380, 450)));
await sleep(200);
assert.deepEqual(await lySel(), [], "a locked layer's shape can't be selected");
await page.mouse.click(...(await lyClient(680, 450)));
await waitFor(async () => (await lySel()).includes("ly_b"), "a shape on an unlocked layer still selects");
await call("set_layer", { layer: "Notes", locked: false });
// Right-click → Move to layer ›: rows top first, ✓ on the selection's layer; moving changes the layer only.
await page.mouse.click(...(await lyClient(680, 450)), { button: "right" });
await page.hover(".context-menu .md-ctx-organize");
await page.hover(".context-menu .md-ctx-layersub");
await page.waitForSelector(".context-menu .md-ctx-layer[data-layer]");
assert.deepEqual(await page.locator(".context-menu .md-ctx-layer[data-layer]").evaluateAll((ls) => ls.map((l) => [l.dataset.layer, l.classList.contains("md-ctx-checked")])), [[lyNotes, false], ["default", true]], "Move to layer lists the layers top first, ✓ on the current one");
await page.locator(`.context-menu .md-ctx-layer[data-layer="${lyNotes}"]`).click();
await waitFor(async () => (await t((x) => x.api().getSceneElements().find((e) => e.id === "ly_b")?.customData?.mydrawLayer)) === lyNotes, "the right-click menu moves the shape to the layer");
await page.mouse.click(...(await lyClient(680, 450)), { button: "right" });
await page.hover(".context-menu .md-ctx-organize");
await page.hover(".context-menu .md-ctx-layersub");
await page.locator(".context-menu .md-ctx-layer-new").click();
await waitFor(async () => (await call("list_layers")).layers.length === 3, "New layer from the menu adds a layer");
const lyMenuNew = (await call("list_layers")).layers[0];
assert.equal(lyMenuNew.elements, 1, "...with the shape in it");
assert.ok(!lyMenuNew.active, "...without changing the active layer");
await call("set_layer", { layer: "Layer 1", ids: ["ly_b"] });
await call("set_layer", { layer: lyMenuNew.id, delete: true });
// The panel: rows, eye, + New layer makes it active and new shapes land in it.
await t((x) => x.command({ type: "toggleLayers" }));
await page.waitForSelector(".md-layers .md-layer-row");
assert.equal(await page.locator(".md-layers .md-layer-row").count(), 2, "the panel lists both layers");
await page.locator(`.md-layers .md-layer-row[data-layer="${lyNotes}"] .md-layer-eye`).click();
await waitFor(async () => (await call("list_layers")).layers[0].visible === false, "the eye hides the layer");
await page.locator(`.md-layers .md-layer-row[data-layer="${lyNotes}"] .md-layer-eye`).click();
await waitFor(async () => (await call("list_layers")).layers[0].visible === true, "...and shows it again");
await page.locator(".md-layers .md-layers-new").click();
await waitFor(async () => (await page.locator(".md-layers .md-layer-row").count()) === 3, "+ New layer adds a row");
const lyNew = (await call("list_layers")).layers.find((l) => l.active);
assert.ok(lyNew && lyNew.name === "Layer 3", `the new layer is active (${JSON.stringify(lyNew)})`);
await call("add_elements", { elements: [{ type: "ellipse", id: "ly_c", x: 300, y: 600, width: 80, height: 60 }] });
await waitFor(async () => (await t((x) => x.api().getSceneElements().find((e) => e.id === "ly_c")?.customData?.mydrawLayer)) === lyNew.id, "a new shape lands in the active layer");
await t((x) => x.command({ type: "toggleLayers" }));
// Tags: select where tag, tag filter hides the rest.
await call("update_elements", { updates: [{ id: "ly_b", tags: ["prod", "core"] }] });
assert.deepEqual((await call("select", { where: { tag: "PROD" } })).selected, ["ly_b"], "select where tag");
assert.deepEqual((await call("select", { where: { layer: "Notes" } })).selected, ["ly_a"], "select where layer");
await call("select", { ids: [] });
await call("set_layer", { tagFilter: ["prod"] });
await sleep(300);
assert.ok(!lyRed((await lyPx([[380, 450]]))[0]), "a tag filter hides what lacks the tag");
await call("set_layer", { tagFilter: null });
await sleep(300);
assert.ok(lyRed((await lyPx([[380, 450]]))[0]), "clearing the filter shows it again");
// Saved in the file.
await call("save", { path: path.join(work, "layers.excalidraw") });
const lyFile = JSON.parse(fs.readFileSync(path.join(work, "layers.excalidraw"), "utf8"));
assert.deepEqual(lyFile.mydrawData.layers.map((l) => l.name), ["Layer 1", "Notes", "Layer 3"], "layers are saved (bottom first)");
assert.equal(lyFile.elements.find((e) => e.id === "ly_b").customData.mydrawTags.join(","), "prod,core", "tags are saved");
// draw.io keeps the layer.
await call("set_layer", { layer: "Notes", visible: false });
await call("export", { path: path.join(work, "layers.drawio"), layers: "all" });
const lyDrawio = fs.readFileSync(path.join(work, "layers.drawio"), "utf8");
assert.ok(/<mxCell id="mydraw-layer-[^"]+" value="Notes" parent="0" visible="0"\/>/.test(lyDrawio), "draw.io export writes the layer (hidden)");

step("Collapsible zones (item 23): fold a zone with an incoming arrow (box shrinks to its title bar, title \"▸ VPC (2)\", members hidden and not selectable, arrow bound to the zone, get_scene marks it), undo / redo is one step, the chevron click unfolds and the box, title and binding come back; build_diagram folded zones; tidy keeps it folded; unfold all");
await call("new_drawing", { title: "Fold" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "fz_out", x: 0, y: 420, width: 120, height: 60, label: "client" },
    { type: "rectangle", id: "fz_a", x: 360, y: 400, width: 120, height: 60, label: "web" },
    { type: "rectangle", id: "fz_b", x: 360, y: 520, width: 120, height: 60, label: "db" },
  ],
});
await call("create_zone", { id: "fz_z", label: "VPC", ids: ["fz_a", "fz_b"] });
await call("add_elements", { elements: [{ type: "arrow", id: "fz_in", from: "fz_out", to: "fz_a" }, { type: "arrow", id: "fz_ab", from: "fz_a", to: "fz_b" }] });
const fzEl = (id) => t((x, id) => { const e = x.api().getSceneElements().find((e) => e.id === id); return e && { x: e.x, y: e.y, w: e.width, h: e.height, text: e.text, s: e.startBinding?.elementId, e: e.endBinding?.elementId, folded: e.customData?.mydrawFolded, fb: e.customData?.mydrawFoldBinding }; }, id);
const fzTitleId = await t((x) => x.api().getSceneElements().find((e) => e.customData?.mydrawZoneTitle === "fz_z")?.id);
const fzZone0 = await fzEl("fz_z");
const fzTitle0 = await fzEl(fzTitleId);
const fzIn0 = await fzEl("fz_in");
assert.equal(fzIn0.e, "fz_a", "the arrow starts bound to the shape in the zone");
const fzFold = await call("fold_zone", { id: "fz_z", folded: true });
assert.equal(fzFold.folded, true, "fold_zone folds");
const fzZone1 = await fzEl("fz_z");
assert.ok(fzZone1.h < 60 && fzZone1.w === fzZone0.w, `the zone shrinks to its title bar (${fzZone1.w}x${fzZone1.h})`);
assert.equal((await fzEl(fzTitleId)).text, "▸ VPC (2)", "the folded title counts what is inside");
assert.equal((await fzEl("fz_in")).e, "fz_z", "the incoming arrow ends on the folded zone");
const fzScene = await call("get_scene");
assert.equal(fzScene.elements.find((e) => e.id === "fz_z").folded, true, "get_scene marks the folded zone");
assert.equal(fzScene.elements.find((e) => e.id === "fz_a").hidden, "folded zone", "...and its hidden members");
await call("select", { ids: ["fz_a", "fz_out"] });
await waitFor(async () => { const s = await t((x) => Object.keys(x.api().getAppState().selectedElementIds).filter((id) => x.api().getAppState().selectedElementIds[id])); return s.includes("fz_out") && !s.includes("fz_a"); }, "a hidden member can't be selected");
await call("select", { ids: [] });
const fzLint = await call("lint_diagram");
assert.ok(!JSON.stringify(fzLint.issues).includes("fz_ab"), "lint skips hidden arrows");
// Undo / redo: one step each.
await call("undo");
await waitFor(async () => !(await fzEl("fz_z")).folded && (await fzEl("fz_z")).h === fzZone0.h, "undo unfolds in one step");
await call("redo");
await waitFor(async () => !!(await fzEl("fz_z")).folded, "redo folds again");
// tidy keeps it folded.
await call("tidy");
assert.ok((await fzEl("fz_z")).folded && (await fzEl(fzTitleId)).text.startsWith("▸ VPC"), "tidy lays it out open and folds it again");
// The chevron right of the title unfolds it.
const fzT = await fzEl(fzTitleId);
const fzClick = await t((x, p) => { const st = x.api().getAppState(); return [(p[0] + st.scrollX) * st.zoom.value + st.offsetLeft, (p[1] + st.scrollY) * st.zoom.value + st.offsetTop]; }, [fzT.x + fzT.w + 11.5, fzT.y + fzT.h / 2]);
await page.mouse.click(fzClick[0], fzClick[1]);
await waitFor(async () => !(await fzEl("fz_z")).folded, "a click on the chevron unfolds");
const fzZone2 = await fzEl("fz_z");
assert.ok(Math.abs(fzZone2.h - fzZone0.h) < 0.5 && Math.abs(fzZone2.w - fzZone0.w) < 0.5, "the box comes back");
assert.equal((await fzEl(fzTitleId)).text, fzTitle0.text, "the title comes back");
const fzIn2 = await fzEl("fz_in");
assert.equal(fzIn2.e, "fz_a", "the binding comes back");
assert.ok(!fzIn2.fb, "nothing is left of the fold on the arrow");
// build_diagram zones can start folded; unfold all opens them.
await call("build_diagram", { nodes: [{ id: "fz_n1", label: "api", zone: "fz_bz" }, { id: "fz_n2", label: "worker", zone: "fz_bz" }, { id: "fz_n3", label: "user" }], edges: [{ from: "fz_n3", to: "fz_n1" }], zones: [{ id: "fz_bz", label: "Cluster", folded: true }] });
await waitFor(async () => !!(await fzEl("fz_bz"))?.folded, "build_diagram builds a folded zone");
assert.equal((await call("fold_zone", { all: true, folded: false })).unfolded, 1, "fold_zone all unfolds every zone");

step("Swimlanes (item 24): create_swimlanes (3 rows), get_scene pool / laneOf, a shape dropped in a lane joins it and dragged to the next lane moves lanes, update_swimlanes resize shifts the later lanes and their contents (one undo step), a lane resized by update_elements re-tiles the pool, add / move / remove lanes, folding a lane closes the gap, ⇧⌥⌘W inserts a pool, build_diagram lanes, draw.io export writes swimlanes");
await call("new_drawing", { title: "Lanes" });
const sl = await call("create_swimlanes", { id: "sl", title: "Order", lanes: ["Customer", "Sales", "Ops"], x: 0, y: 320, laneSize: 160, size: 800 });
assert.deepEqual(sl.lanes.map((l) => l.id), ["sl.lane1", "sl.lane2", "sl.lane3"], "create_swimlanes returns the lanes");
const slEl = (id) => t((x, id) => { const e = x.api().getSceneElements().find((e) => e.id === id); return e && { x: e.x, y: e.y, w: e.width, h: e.height, zone: e.customData?.mydrawZoneId ?? null, folded: !!e.customData?.mydrawFolded }; }, id);
const slLanes = async () => (await call("get_scene")).elements.find((e) => e.id === "sl").pool.lanes;
const slTiled = async () => {
  const ids = await slLanes();
  const p = await slEl("sl");
  const ls = await Promise.all(ids.map(slEl));
  for (let i = 1; i < ls.length; i++) if (Math.abs(ls[i].y - (ls[i - 1].y + ls[i - 1].h)) > 0.5) return false;
  return Math.abs(ls.at(-1).y + ls.at(-1).h - (p.y + p.h)) < 0.5 && ls.every((l) => Math.abs(l.w - p.w) < 0.5 || l.folded);
};
const slScene = await call("get_scene");
assert.deepEqual(slScene.elements.find((e) => e.id === "sl").pool, { orientation: "horizontal", lanes: ["sl.lane1", "sl.lane2", "sl.lane3"] }, "get_scene shows the pool and its lanes");
assert.equal(slScene.elements.find((e) => e.id === "sl.lane2").laneOf, "sl", "get_scene shows a lane's pool");
assert.equal(slScene.elements.find((e) => e.id === "sl.lane2").kind, "lane");
assert.ok(await slTiled(), "the lanes tile the pool");
// A shape dropped in lane 1 joins it; dragged to lane 2 it changes lanes.
const slL1 = await slEl("sl.lane1");
const slL2 = await slEl("sl.lane2");
await call("add_elements", { elements: [{ type: "rectangle", id: "sl_a", x: 200, y: slL1.y + 60, width: 120, height: 60, label: "order" }] });
const slView = (sx, sy) => page.evaluate(([x, y]) => { const st = window.__mydrawTest.api().getAppState(); return { x: (x + st.scrollX) * st.zoom.value + st.offsetLeft, y: (y + st.scrollY) * st.zoom.value + st.offsetTop }; }, [sx, sy]);
const slDrag = async (from, to) => {
  const a = await slView(from[0], from[1]);
  const b = await slView(to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 10 });
  await page.mouse.up();
};
await call("select", { ids: [] });
await slDrag([230, slL1.y + 75], [250, slL1.y + 75]);
await waitFor(async () => (await slEl("sl_a")).zone === "sl.lane1", "a shape dropped in a lane joins it");
await call("select", { ids: [] });
await slDrag([270, slL1.y + 75], [270, slL2.y + 75]);
await waitFor(async () => (await slEl("sl_a")).zone === "sl.lane2", "dragged into the next lane it moves lanes");
// update_swimlanes resize: lane 1 grows, lane 2 and its shape shift by the same amount; one undo step.
const slA0 = await slEl("sl_a");
await call("update_swimlanes", { pool: "sl", resize: { lane: "sl.lane1", size: 240 } });
assert.equal((await slEl("sl.lane2")).y, slL2.y + 80, "resizing a lane shifts the next one");
assert.equal((await slEl("sl_a")).y, slA0.y + 80, "...with what is in it");
assert.ok(await slTiled(), "still tiled after a resize");
await call("undo");
await waitFor(async () => (await slEl("sl.lane2")).y === slL2.y && (await slEl("sl_a")).y === slA0.y, "one undo puts the lanes back");
// A lane resized like a hand resize (only the rectangle changes): the pool tiles itself again.
const slL3 = await slEl("sl.lane3");
const slPool0 = await slEl("sl");
await call("update_elements", { updates: [{ id: "sl.lane2", height: 220 }] });
await waitFor(async () => (await slEl("sl.lane3")).y === slL3.y + 60 && (await slEl("sl")).h === slPool0.h + 60, "the lanes after a resized lane shift and the pool grows");
// Add, move and remove lanes.
const slAdd = await call("update_swimlanes", { pool: "sl", add: { label: "Billing", after: "sl.lane1" } });
assert.deepEqual(await slLanes(), ["sl.lane1", slAdd.added, "sl.lane2", "sl.lane3"], "a lane is added after lane 1");
assert.ok(await slTiled(), "tiled after adding a lane");
await call("update_swimlanes", { pool: "sl", move: { lane: "sl.lane3", to: 0 } });
assert.deepEqual(await slLanes(), ["sl.lane3", "sl.lane1", slAdd.added, "sl.lane2"], "a lane moves to the top");
assert.ok(await slTiled(), "tiled after moving a lane");
assert.equal((await slEl("sl_a")).zone, "sl.lane2", "the shape stays in its lane");
await call("update_swimlanes", { pool: "sl", remove: slAdd.added });
assert.equal((await slLanes()).length, 3, "a lane is removed");
assert.ok(await slTiled(), "tiled after removing a lane");
// Folding a lane: the lanes after it close up.
await call("fold_zone", { id: "sl.lane1", folded: true });
await waitFor(async () => { const f = await slEl("sl.lane1"); const n = await slEl("sl.lane2"); return f.folded && Math.abs(n.y - (f.y + f.h)) < 0.5; }, "a folded lane closes the gap");
await call("fold_zone", { id: "sl.lane1", folded: false });
await waitFor(async () => (await slEl("sl.lane1")).h >= 160 && (await slTiled()), "unfolding opens the gap again");
// ⇧⌥⌘W inserts a pool.
await page.locator(".md-drawing:not([style*='none']) .excalidraw").first().focus();
await page.keyboard.press(`${MOD}+Alt+Shift+KeyW`);
await waitFor(async () => (await call("get_scene")).elements.filter((e) => e.pool).length === 2, "⇧⌥⌘W inserts swimlanes");
// build_diagram lanes: lanes stacked in order, nodes in their lanes.
await call("build_diagram", {
  lanes: { id: "bp", title: "Flow", lanes: [{ id: "bp_c", label: "Customer" }, { id: "bp_s", label: "Shop" }] },
  nodes: [{ id: "bp_1", label: "order", lane: "bp_c" }, { id: "bp_2", label: "pack", lane: "bp_s" }, { id: "bp_3", label: "pay", lane: "bp_c" }],
  edges: [{ from: "bp_1", to: "bp_2" }, { from: "bp_2", to: "bp_3" }],
  direction: "right",
  x: 0,
  y: 1400,
});
const bpC = await slEl("bp_c");
const bpS = await slEl("bp_s");
assert.ok(Math.abs(bpC.y + bpC.h - bpS.y) < 0.5 && Math.abs(bpC.w - bpS.w) < 0.5 && Math.abs(bpC.x - bpS.x) < 0.5, `build_diagram stacks the lanes (${JSON.stringify([bpC, bpS])})`);
for (const [n, lane] of [["bp_1", bpC], ["bp_2", bpS], ["bp_3", bpC]]) {
  const e = await slEl(n);
  assert.ok(e.y >= lane.y && e.y + e.h <= lane.y + lane.h && e.x >= lane.x && e.x + e.w <= lane.x + lane.w, `${n} sits in its lane`);
}
assert.equal((await call("get_scene")).elements.find((e) => e.id === "bp").pool.lanes.join(), "bp_c,bp_s", "the built pool lists its lanes");
// draw.io: pools and lanes as swimlanes, back as a pool.
const slDrawio = path.join(work, "lanes.drawio");
await call("export", { format: "drawio", path: slDrawio });
assert.ok(fs.readFileSync(slDrawio, "utf8").includes("childLayout=stackLayout"), "the draw.io export writes a pool");
await call("open_drawing", { path: slDrawio });
await waitFor(async () => (await call("get_scene")).elements.some((e) => e.pool?.lanes?.length === 3), "the .drawio opens with the pool and its lanes");

step("Sequence view (item 30): sequence_from_flow on a 3-step flow -> a frame beside the drawing with 3 lifelines and 3 message arrows (one a reply), get_scene sequenceOf, one undo step; editing the flow redraws the frame in place");
await call("new_drawing", { title: "Sequence" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "sq_web", x: 0, y: 400, width: 120, height: 60, label: "Web" },
    { type: "rectangle", id: "sq_api", x: 300, y: 400, width: 120, height: 60, label: "API" },
    { type: "rectangle", id: "sq_db", x: 600, y: 400, width: 120, height: 60, label: "DB" },
  ],
});
await call("add_elements", { elements: [{ type: "arrow", id: "sq_a1", from: "sq_web", to: "sq_api", label: "GET" }, { type: "arrow", id: "sq_a2", from: "sq_api", to: "sq_db" }, { type: "arrow", id: "sq_a3", from: "sq_db", to: "sq_api" }] });
await call("set_flow", { name: "Order", steps: [{ caption: "Request", ids: ["sq_a1"] }, { caption: "Query", ids: ["sq_a2"] }, { caption: "Rows", ids: ["sq_a3"] }] });
const sq = await call("sequence_from_flow", { flow: "Order" });
assert.deepEqual(sq.participants.map((p) => p.id), ["sq_web", "sq_api", "sq_db"], "a lifeline per node in order of appearance");
assert.deepEqual(sq.messages.map((m) => [m.from, m.to]), [["sq_web", "sq_api"], ["sq_api", "sq_db"], ["sq_db", "sq_api"]], "a message per step, direction from its arrow");
assert.equal(sq.messages[2].reply, true, "the message straight back is a reply");
const sqKids = (frame) => t((x, f) => x.api().getSceneElements().filter((e) => e.frameId === f && e.customData?.mydrawSequenceOf).map((e) => ({ type: e.type, dashed: e.strokeStyle === "dashed", text: e.text })), frame);
const sqK = await sqKids(sq.frame);
assert.equal(sqK.filter((e) => e.type === "line").length, 3, "3 lifelines in the frame");
assert.equal(sqK.filter((e) => e.type === "arrow").length, 3, "3 message arrows");
assert.ok(sqK.some((e) => e.text === "Request"), "captions label the messages");
const sqFrame = (await call("get_scene")).elements.find((e) => e.id === sq.frame);
assert.equal(sqFrame.sequenceOf, sq.flow, "get_scene shows the frame's flow");
assert.ok(sqFrame.x > 720, "the frame is beside the drawing");
await call("undo");
await waitFor(async () => (await sqKids(sq.frame)).length === 0, "one undo removes the sequence");
await call("redo");
await waitFor(async () => (await sqKids(sq.frame)).length > 0, "redo brings it back");
// Edit the flow: the frame is drawn again in place with the new message.
await call("set_flow", { name: "Order", steps: [{ caption: "Request", ids: ["sq_a1"] }, { caption: "Query", ids: ["sq_a2"] }, { caption: "Rows", ids: ["sq_a3"] }, { caption: "Reply", ids: ["sq_api", "sq_web"] }] });
await waitFor(async () => (await sqKids(sq.frame)).filter((e) => e.type === "arrow").length === 4, "editing the flow redraws the sequence");
const sqFrame2 = (await call("get_scene")).elements.find((e) => e.id === sq.frame);
assert.ok(Math.abs(sqFrame2.x - sqFrame.x) < 0.5 && Math.abs(sqFrame2.y - sqFrame.y) < 0.5, "the frame keeps its place");
assert.equal((await call("get_scene")).elements.filter((e) => e.sequenceOf).length, 1, "still one sequence frame");

step("Drafts (item 31): create_draft opens a draft tab; edits there leave the drawing alone; diff_draft = 1 added / 1 removed / 1 changed; the Diff view outlines them; an edit in the drawing is a conflict (apply_draft refuses, the bar asks); Apply = one undo step + a named version; discard leaves the drawing unchanged; drafts are saved in the file");
await call("new_drawing", { title: "Drafts" });
const drParent = (await call("get_scene")).drawing.id;
await call("add_elements", { elements: [{ type: "rectangle", id: "dr_a", x: 0, y: 400, width: 120, height: 60, label: "App" }, { type: "rectangle", id: "dr_b", x: 300, y: 400, width: 120, height: 60, label: "Old cache" }] });
const drFile = path.join(work, "drafts.excalidraw");
await call("save", { path: drFile });
const drNew = await call("create_draft", { name: "Add NAS backup" });
assert.equal(drNew.of, drParent, "create_draft names the drawing");
const drTab = drNew.drawing;
await waitFor(async () => (await t((x) => x.state().activeId)) === drTab, "the draft opens in its own tab");
assert.equal(await page.locator(`.md-tab.md-tab-draft[data-draft-of="${drParent}"]`).count(), 1, "the tab bar marks the draft tab");
assert.match(await page.locator(".md-tab.md-tab-draft .md-tab-title").innerText(), /Draft: Add NAS backup/, "...titled Draft: <name>");
const drScene0 = await call("get_scene", { drawing: drTab });
assert.equal(drScene0.draft.of, drParent, "get_scene of a draft tab shows its drawing");
assert.ok(drScene0.draft.base, "...and its base");
assert.ok(drScene0.elements.some((e) => e.id === "dr_b"), "the draft starts as the drawing");
await call("add_elements", { drawing: drTab, elements: [{ type: "rectangle", id: "dr_nas", x: 600, y: 400, width: 120, height: 60, label: "NAS" }] });
await call("move", { drawing: drTab, ids: ["dr_a"], dx: 0, dy: 100 });
await call("delete_elements", { drawing: drTab, ids: ["dr_b"] });
// Drawing data edited in the draft (a rule) travels with it and lands on Apply.
await call("set_rules", { drawing: drTab, rules: [{ id: "dr_rule", name: "Draft rule", when: [{ key: "status", op: "=", value: "down" }], style: { fill: "#ff8787" } }] });
const drParentScene = await call("get_scene", { drawing: drParent });
assert.ok(drParentScene.elements.some((e) => e.id === "dr_b") && !drParentScene.elements.some((e) => e.id === "dr_nas"), "the drawing is unchanged by edits in the draft");
assert.ok(!(await call("list_rules", { drawing: drParent })).rules.some((r) => r.id === "dr_rule"), "...and by its rules");
const drDiff = await call("diff_draft", { drawing: drTab });
assert.deepEqual([drDiff.added.map((e) => e.id), drDiff.removed.map((e) => e.id), drDiff.changed.map((e) => e.id)], [["dr_nas"], ["dr_b"], ["dr_a"]], `diff_draft: 1 added, 1 removed, 1 changed (${drDiff.summary})`);
assert.equal(drDiff.removed[0].label, "Old cache", "...with labels");
assert.ok((await call("get_scene", { drawing: drParent })).drafts.some((d) => d.name === "Add NAS backup"), "get_scene of the drawing lists its drafts");
assert.ok((await t((x, id) => x.state().tabs.find((tb) => tb.id === id).dirty, drParent)), "the drawing is unsaved: the draft is stored in it");
// The Diff view.
await page.click(".md-draft-diff-btn");
await waitFor(async () => (await page.locator('.md-draft-box[data-kind="added"]').count()) === 1 && (await page.locator('.md-draft-box[data-kind="removed"]').count()) === 1 && (await page.locator('.md-draft-box[data-kind="changed"]').count()) === 1, "Diff outlines the added, removed and changed shapes");
assert.match(await page.locator(".md-draft-summary").innerText(), /1 added, 1 removed, 1 changed/, "the bar sums up the draft");
// Meanwhile the drawing changes the same shape: a conflict.
await call("update_elements", { drawing: drParent, updates: [{ id: "dr_a", strokeColor: "#e03131" }] });
const drRefused = await callRaw("apply_draft", { drawing: drTab });
assert.ok(drRefused.isError && /dr_a/.test(drRefused.content[0].text), "apply_draft refuses while a conflict is open");
await page.click(".md-draft-apply");
await page.waitForSelector('.md-draft-conflicts li[data-id="dr_a"]');
await page.click(".md-draft-apply");
await waitFor(async () => (await t((x) => x.state().activeId)) === drParent, "Apply goes back to the drawing");
await waitFor(async () => (await t((x) => x.state().tabs.length)) > 0 && !(await t((x, id) => x.state().tabs.some((tb) => tb.id === id), drTab)), "...and closes the draft tab");
let drAfter = await call("get_scene", { drawing: drParent });
assert.ok(drAfter.elements.some((e) => e.id === "dr_nas") && !drAfter.elements.some((e) => e.id === "dr_b"), "Apply puts the draft into the drawing");
assert.ok(!drAfter.drafts, "...and the draft is gone");
assert.ok((await call("list_rules", { drawing: drParent })).rules.some((r) => r.id === "dr_rule"), "a rule set in the draft tab is in the drawing after Apply");
await waitFor(async () => (await call("list_versions", { drawing: drParent })).some((v) => v.name === "Draft: Add NAS backup"), "Apply saves a named version");
await call("undo", { drawing: drParent });
await waitFor(async () => { const s = await call("get_scene", { drawing: drParent }); return !s.elements.some((e) => e.id === "dr_nas") && s.elements.some((e) => e.id === "dr_b"); }, "one undo takes the whole draft back");
await call("redo", { drawing: drParent });
await waitFor(async () => (await call("get_scene", { drawing: drParent })).elements.some((e) => e.id === "dr_nas"), "redo applies it again");
// Discard leaves the drawing unchanged.
const drVersions = await t((x) => Object.fromEntries(x.api().getSceneElements().map((e) => [e.id, e.version])));
const drThrow = await call("create_draft", { drawing: drParent, name: "Throwaway" });
await call("add_elements", { drawing: drThrow.drawing, elements: [{ type: "rectangle", id: "dr_tmp", x: 900, y: 400, width: 80, height: 60 }] });
await call("discard_draft", { drawing: drThrow.drawing });
await waitFor(async () => (await t((x) => x.state().activeId)) === drParent, "discard goes back to the drawing");
assert.deepEqual(await t((x) => Object.fromEntries(x.api().getSceneElements().map((e) => [e.id, e.version]))), drVersions, "discard leaves the drawing unchanged");
assert.ok(!(await call("get_scene", { drawing: drParent })).drafts, "...and drops the draft");
// A draft is kept in the file; the Drafts dialog lists it.
const drKept = await call("create_draft", { drawing: drParent, name: "Kept" });
await call("add_elements", { drawing: drKept.drawing, elements: [{ type: "ellipse", id: "dr_k", x: 900, y: 600, width: 80, height: 60 }] });
await call("activate_drawing", { drawing: drParent });
await call("save", { drawing: drParent });
const drJson = JSON.parse(fs.readFileSync(drFile, "utf8"));
assert.equal(drJson.mydrawData?.drafts?.[0]?.name, "Kept", "the draft is saved in the drawing's file");
assert.deepEqual(drJson.mydrawData.drafts[0].added.map((e) => e.id), ["dr_k"], "...as a delta (its added element)");
assert.ok(!drJson.elements.some((e) => e.id === "dr_k"), "...not in the drawing itself");
await t((x) => x.command({ type: "drafts" }));
await page.waitForSelector('.md-drafts-item');
assert.equal(await page.locator(".md-drafts-item").count(), 1, "the Drafts dialog lists the drawing's draft");
assert.match(await page.locator(".md-drafts-item .md-drafts-sum").innerText(), /1 added/, "...with what it changes");
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-drafts").count()) === 0, "Esc closes the Drafts dialog");
await call("discard_draft", { drawing: drParent, draft: "Kept" });

step("Click actions (item 32): action on add_elements (names -> ids), get_scene action; HTML export: a toggle-layer hot spot hides the layer group and shows it again, go to page zooms; presentation: toggle layer on the slide, go to page and back; ⌘-click runs it in the editor; Properties On click; Remove click action; draw.io page link");
await call("new_drawing", { title: "Actions" });
await call("set_layer", { layer: "Detail" });
const acLayer = (await call("get_scene")).layers.find((l) => l.name === "Detail").id;
await call("add_elements", { elements: [{ type: "frame", id: "ac_f1", x: 0, y: 300, width: 700, height: 300, name: "Overview", children: [] }, { type: "frame", id: "ac_f2", x: 0, y: 700, width: 400, height: 260, name: "Detail page", children: [] }] });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "ac_btn", x: 40, y: 360, width: 160, height: 60, label: "Toggle detail", action: "layer:Detail:toggle", layer: "default" },
    { type: "rectangle", id: "ac_go", x: 260, y: 360, width: 160, height: 60, label: "Go to detail", action: { kind: "page", target: "Detail page" }, layer: "default" },
    { type: "rectangle", id: "ac_d", x: 40, y: 480, width: 160, height: 60, label: "Detail box", layer: "Detail" },
    { type: "rectangle", id: "ac_back", x: 40, y: 760, width: 160, height: 60, label: "Back", action: "page:Overview", layer: "default" },
  ],
});
await call("raw_update", { elements: [{ id: "ac_btn", frameId: "ac_f1" }, { id: "ac_go", frameId: "ac_f1" }, { id: "ac_d", frameId: "ac_f1" }, { id: "ac_back", frameId: "ac_f2" }] });
const acScene = await call("get_scene");
assert.deepEqual(acScene.elements.find((e) => e.id === "ac_go").action, { kind: "page", target: "ac_f2" }, "get_scene shows the action, its target stored by id");
assert.deepEqual(acScene.elements.find((e) => e.id === "ac_btn").action, { kind: "layer", target: acLayer, mode: "toggle" }, "...a layer action by its layer id");
const acBad = await callRaw("update_elements", { updates: [{ id: "ac_d", action: "flow:Nope" }] });
assert.ok(acBad.isError && /no flow "Nope"/.test(acBad.content[0].text), "an action to a missing target is refused");
// HTML: hot spots, the layer group and the runtime.
const acHtml = path.join(work, "actions.html");
await call("export", { path: acHtml });
const acHtmlText = fs.readFileSync(acHtml, "utf8");
assert.equal((acHtmlText.match(/class="md-hot"/g) ?? []).length, 3, "a hot spot per action");
assert.ok(acHtmlText.includes(`data-layer="${acLayer}"`) && acHtmlText.includes('id="md-actions"'), "the switched layer is a group, the state is in the file");
const acWin = app.waitForEvent("window");
await app.evaluate(({ BrowserWindow }, f) => {
  const w = new BrowserWindow({ width: 1100, height: 760, show: false });
  void w.loadFile(f);
}, acHtml);
const hp = await acWin;
await hp.waitForSelector('#view svg .md-hot[data-el="ac_btn"]');
const acGroups = () => hp.$$eval("#view svg g[data-layer]", (gs) => gs.map((g) => getComputedStyle(g).display));
assert.ok((await acGroups()).length > 0 && (await acGroups()).every((d) => d !== "none"), "the Detail layer shows at first");
await hp.click('#view svg .md-hot[data-el="ac_btn"]');
await waitFor(async () => (await acGroups()).every((d) => d === "none"), "a click on the hot spot hides the layer in the HTML page");
await hp.click('#view svg .md-hot[data-el="ac_btn"]');
await waitFor(async () => (await acGroups()).every((d) => d !== "none"), "...and a second click shows it again");
const acView = await hp.$eval("#view", (v) => v.style.transform);
await hp.click('#view svg .md-hot[data-el="ac_go"]');
await waitFor(async () => (await hp.$eval("#view", (v) => v.style.transform)) !== acView, "go to page zooms the HTML view to the frame");
assert.equal(await hp.getAttribute("body", "data-last-action"), "page:ac_f2", "...the page action ran");
await hp.close();
// Presentation: slides are frames; hot spots act on them.
await t((x) => x.command({ type: "present" }));
await page.waitForSelector('.md-present .md-present-slide svg .md-hot[data-el="ac_btn"]', { timeout: 15000 });
assert.equal(await page.locator(".md-present").getAttribute("data-count"), "2", "two slides (frames)");
const acSlideLayer = () => page.$$eval(".md-present-slide g[data-layer]", (gs) => gs.map((g) => g.style.display));
await page.click('.md-present-slide .md-hot[data-el="ac_btn"]');
await waitFor(async () => (await acSlideLayer()).length > 0 && (await acSlideLayer()).every((d) => d === "none"), "the toggle hides the layer on the slide");
assert.equal(await page.locator(".md-present").getAttribute("data-index"), "0", "...without moving to the next slide");
await page.click('.md-present-slide .md-hot[data-el="ac_go"]');
await waitFor(async () => (await page.locator(".md-present").getAttribute("data-index")) === "1", "go to page jumps to the frame's slide");
await page.waitForSelector('.md-present-slide .md-hot[data-el="ac_back"]', { timeout: 15000 });
await page.click('.md-present-slide .md-hot[data-el="ac_back"]');
await waitFor(async () => (await page.locator(".md-present").getAttribute("data-index")) === "0", "...and its Back hot spot returns");
await page.keyboard.press("Escape");
await waitFor(async () => (await page.locator(".md-present").count()) === 0, "Esc ends the presentation");
// The editor: ⌘-click runs the action, a plain click selects.
const acVisible = async () => (await call("get_scene")).layers.find((l) => l.id === acLayer).visible !== false;
assert.equal(await acVisible(), true, "presenting did not change the drawing's layers");
const acAt = await screenOf(120, 390);
await page.keyboard.down(MOD);
await page.mouse.click(acAt.x, acAt.y);
await page.keyboard.up(MOD);
await waitFor(async () => !(await acVisible()), "⌘-click on the shape runs its action in the editor (hides the layer)");
await page.keyboard.down(MOD);
await page.mouse.click(acAt.x, acAt.y);
await page.keyboard.up(MOD);
await waitFor(acVisible, "...and again shows it");
// Properties: On click.
await call("select", { ids: ["ac_d"] });
await page.waitForSelector(".md-props");
if (await page.locator(".md-props.md-collapsed").count()) await page.click(".md-props legend .md-legend-text");
await page.waitForSelector(".md-props-action-kind");
assert.equal(await page.$eval(".md-props-action-kind", (s) => s.value), "", "a shape without an action shows nothing");
await page.selectOption(".md-props-action-kind", "page");
await waitFor(async () => JSON.stringify((await call("get_scene")).elements.find((e) => e.id === "ac_d").action) === JSON.stringify({ kind: "page", target: "ac_f1" }), "On click → Go to page sets the first page");
await page.selectOption(".md-props-action-target", "ac_f2");
await waitFor(async () => (await call("get_scene")).elements.find((e) => e.id === "ac_d").action?.target === "ac_f2", "...and the target picker changes it");
await t((x) => x.command({ type: "clearClickAction" }));
await waitFor(async () => !(await call("get_scene")).elements.find((e) => e.id === "ac_d").action, "Remove click action clears it");
// draw.io: a page action becomes a draw.io page link.
const acDrawio = path.join(work, "actions.drawio");
await call("export", { path: acDrawio, scope: "frames" });
const acDrawioText = fs.readFileSync(acDrawio, "utf8");
assert.ok(acDrawioText.includes('link="data:page/id,page-2"') && acDrawioText.includes("mydrawAction="), "draw.io: a page link and the action kept");
// A rule-set action switches the rule's badges in the HTML page too.
await call("new_drawing", { title: "Action badges" });
await call("add_elements", { elements: [{ type: "rectangle", id: "ab_n", x: 40, y: 360, width: 160, height: 60, label: "Server" }, { type: "rectangle", id: "ab_btn", x: 300, y: 360, width: 160, height: 60, label: "Alerts" }] });
await call("set_properties", { id: "ab_n", properties: { status: "down" } });
await call("set_rules", { rules: [{ id: "ab_r", set: "alerts", enabled: false, when: [{ key: "status", op: "=", value: "down" }], style: { fill: "#ff8787" }, badges: [{ kind: "text", value: "DOWN" }] }] });
await call("update_elements", { updates: [{ id: "ab_btn", action: "rules:alerts:toggle" }] });
const abHtml = path.join(work, "action-badges.html");
await call("export", { path: abHtml });
const abWin = app.waitForEvent("window");
await app.evaluate(({ BrowserWindow }, f) => {
  const w = new BrowserWindow({ width: 1100, height: 760, show: false });
  void w.loadFile(f);
}, abHtml);
const abp = await abWin;
await abp.waitForSelector('#view svg .md-hot[data-el="ab_btn"]');
const abBadge = () => abp.$$eval('#view svg g[data-rule="alerts"] g[data-md-badges="ab_n"]', (gs) => gs.map((g) => getComputedStyle(g.parentNode).display));
assert.deepEqual(await abBadge(), ["none"], "the rule set's badge is in its (hidden) variant group");
await abp.click('#view svg .md-hot[data-el="ab_btn"]');
await waitFor(async () => (await abBadge())[0] !== "none", "turning the rule set on shows its badge in the HTML page");
await abp.close();

step("Image to diagram (item 17): Import → From image puts the picture in the drawing and the fake claude gets it as an image block (stream-json) and builds a node beside it; MCP get_image returns it; right-click a picture → Rebuild as diagram; paste and drop into the Ask box → Rebuild as diagram");
{
  // A 240x160 PNG: two dark boxes on white (made here, so no fixture file is needed).
  const zlib = await import("node:zlib");
  const pw = 240, ph = 160;
  const raw = Buffer.alloc((pw * 3 + 1) * ph, 255);
  for (let y = 0; y < ph; y++) {
    raw[y * (pw * 3 + 1)] = 0;
    for (let x = 0; x < pw; x++) if (y > 50 && y < 110 && ((x > 20 && x < 100) || (x > 140 && x < 220))) raw.fill(40, y * (pw * 3 + 1) + 1 + x * 3, y * (pw * 3 + 1) + 4 + x * 3);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(pw, 0); ihdr.writeUInt32BE(ph, 4); ihdr[8] = 8; ihdr[9] = 2;
  const pngBytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  const picFile = path.join(work, "whiteboard.png");
  fs.writeFileSync(picFile, pngBytes);
  await call("new_drawing", { title: "Picture" });
  await call("add_elements", { elements: [{ type: "rectangle", id: "pic_existing", x: 0, y: 300, width: 120, height: 60, label: "Existing" }] });
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, picFile);
  const runPicture = async (start, what) => {
    fs.rmSync(fakeClaudeLog, { force: true });
    await start();
    await waitFor(() => fs.existsSync(fakeClaudeLog), `${what}: claude started`, 15000);
    await waitFor(async () => (await page.$('.md-ask[data-ask-state="done"]')) && /Rebuilt the picture/.test((await page.textContent(".md-ask-result").catch(() => "")) ?? ""), `${what}: run done`, 30000);
    return JSON.parse(fs.readFileSync(fakeClaudeLog, "utf8"));
  };
  // Import dialog → From image.
  await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
  await page.keyboard.press(`${MOD}+Alt+KeyU`);
  await page.waitForSelector(".md-import");
  await page.click('.md-import [data-tab="image"]');
  await page.fill(".md-import-image-focus", "use AWS icons");
  const imported = await runPicture(() => page.click(".md-import-image-pick"), "Import → From image");
  assert.ok(imported.args.includes("--input-format=stream-json"), "the picture goes in as stream-json");
  assert.equal(imported.image?.mediaType, "image/png", "claude receives an image block");
  assert.ok(imported.image.bytes > 100, "...with the picture's bytes");
  assert.match(imported.prompt, /Rebuild the picture attached to this message/);
  assert.match(imported.prompt, /use AWS icons/, "the focus goes with it");
  const picScene = await call("get_scene");
  const pic = picScene.elements.find((e) => e.type === "image");
  assert.ok(pic, "the picked picture is in the drawing");
  assert.ok(pic.x > 120, "...right of what was there");
  const node = picScene.elements.find((e) => e.label === "From picture" || e.text === "From picture");
  assert.ok(node, "the fake claude's node was built");
  assert.ok(node.x >= pic.x + pic.width, `...beside the picture (${node.x} vs ${pic.x + pic.width})`);
  // MCP get_image: an image content block + its bounds.
  const gi = await callRaw("get_image", { id: pic.id });
  assert.equal(gi.content[0].type, "image");
  assert.equal(gi.content[0].mimeType, "image/png");
  assert.ok(gi.content[0].data.length > 100, "get_image returns the bytes");
  assert.equal(JSON.parse(gi.content[1].text).id, pic.id);
  assert.ok((await callRaw("get_image", { id: "pic_existing" })).isError, "get_image refuses a rectangle");
  assert.ok((await client.listPrompts()).prompts.some((p) => p.name === "image_to_diagram"), "MCP image_to_diagram prompt");
  const ipText = (await client.getPrompt({ name: "image_to_diagram", arguments: { image: pic.id } })).messages[0].content.text;
  assert.ok(ipText.includes(`image element "${pic.id}"`) && /get_image/.test(ipText), "the prompt reads the picture with get_image");
  // Right-click the picture → Rebuild as diagram.
  await page.click(".md-find-close").catch(() => undefined);
  await call("select", { ids: [pic.id] });
  const picAt = await screenOf(pic.x + pic.width / 2, pic.y + pic.height / 2);
  await page.mouse.click(picAt.x, picAt.y, { button: "right" });
  await waitFor(async () => (await page.locator(".context-menu .md-ctx-rebuild").count()) === 1, "right-click on a picture offers Rebuild as diagram");
  const ctxRun = await runPicture(() => page.locator(".context-menu .md-ctx-rebuild").click(), "right-click Rebuild");
  assert.equal(ctxRun.image?.mediaType, "image/png");
  assert.match(ctxRun.prompt, new RegExp(`x ${pic.x + pic.width + 120}, y ${pic.y}`), "built beside the picture");
  // A rectangle has no such row.
  await page.keyboard.press("Escape");
  // Paste into the Ask box: a thumbnail, then Rebuild as diagram.
  const b64 = pngBytes.toString("base64");
  const putPicture = (selector, kind) =>
    page.evaluate(
      ([sel, data, k]) => {
        const bin = atob(data);
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], "sketch.png", { type: "image/png" }));
        const el = document.querySelector(sel);
        el.dispatchEvent(k === "paste" ? new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }) : new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      },
      [selector, b64, kind],
    );
  await call("select", { ids: [] });
  if (!(await page.$(".md-ask"))) await t((x) => x.command({ type: "askClaude" }));
  await page.waitForSelector(".md-ask");
  await putPicture(".md-ask-input", "paste");
  await page.waitForSelector(".md-ask-pic img");
  assert.match(await page.textContent(".md-ask-pic-name"), /sketch\.png · 240×160/);
  const pasted = await runPicture(() => page.click(".md-ask-rebuild"), "paste + Rebuild");
  assert.equal(pasted.image?.mediaType, "image/png");
  assert.match(pasted.prompt, /Leave x \/ y out/, "a pasted picture is not in the drawing: built beside the content");
  assert.equal(await page.$(".md-ask-pic"), null, "the picture is used once");
  // Drop onto the box; removing it sends nothing.
  await putPicture(".md-ask", "drop");
  await page.waitForSelector(".md-ask-pic");
  await page.click(".md-ask-pic-remove");
  assert.equal(await page.$(".md-ask-pic"), null, "× removes the picture");
  await page.click(".md-find-close");
}

step("Sketch cleanup (item 18): pen strokes drawn with the mouse (a box, a circle, an arrow shaft + head) -> Clean up sketch makes a rectangle, an ellipse and an arrow bound to both, one undo step; right-click on strokes offers it; MCP clean_up_sketch (handwriting stays); Recognise shapes while drawing turns a box stroke into a rectangle and ⌘Z brings the stroke back");
{
  await call("new_drawing", { title: "Sketch" });
  await waitFor(async () => (await t((x) => x.state().tabs.find((tb) => tb.id === x.state().activeId)?.title)) === "Sketch", "Sketch tab active");
  await sleep(400);
  const pen = async (pts) => {
    await t((x) => x.api().setActiveTool({ type: "freedraw" }));
    await sleep(80);
    const s0 = await screenOf(pts[0][0], pts[0][1]);
    await page.mouse.move(s0.x, s0.y);
    await page.mouse.down();
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 8));
      for (let k = 1; k <= n; k++) {
        const p = await screenOf(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n);
        await page.mouse.move(p.x, p.y);
      }
    }
    await page.mouse.up();
    await sleep(150);
  };
  const ell = (cx, cy, rx, ry) => Array.from({ length: 41 }, (_, k) => [cx + rx * Math.cos(-2 + (k / 38) * 2 * Math.PI), cy + ry * Math.sin(-2 + (k / 38) * 2 * Math.PI)]);
  const strokes = () => call("get_scene").then((s) => s.elements.filter((e) => e.type === "freedraw").map((e) => e.id));
  // (x >= 300: the style panel covers the left of the canvas while the pen is active)
  await pen([[350, 400], [510, 402], [508, 500], [352, 498], [351, 404]]);
  await pen(ell(790, 450, 70, 50));
  await pen([[520, 450], [710, 450]]);
  await pen([[692, 436], [712, 450], [693, 465]]);
  await t((x) => x.api().setActiveTool({ type: "selection" }));
  const drawn = await strokes();
  assert.equal(drawn.length, 4, "four pen strokes drawn");
  // Right-click on a stroke offers Clean up sketch.
  await call("select", { ids: drawn });
  const onStroke = await screenOf(430, 401);
  await page.mouse.click(onStroke.x, onStroke.y, { button: "right" });
  await waitFor(async () => (await page.locator(".context-menu .md-ctx-cleanup").count()) === 1, "right-click on pen strokes offers Clean up sketch");
  await page.locator(".context-menu .md-ctx-cleanup").click();
  const cleaned = await waitFor(async () => {
    const s = await call("get_scene");
    return s.elements.some((e) => e.type === "rectangle") && s;
  }, "strokes became shapes");
  const rect = cleaned.elements.find((e) => e.type === "rectangle");
  const oval = cleaned.elements.find((e) => e.type === "ellipse");
  const arrow = cleaned.elements.find((e) => e.type === "arrow");
  assert.ok(rect && oval && arrow, `a rectangle, an ellipse and an arrow: ${cleaned.elements.map((e) => e.type)}`);
  assert.equal(cleaned.elements.filter((e) => e.type === "freedraw").length, 0, "the strokes are gone");
  assert.ok(Math.abs(rect.x - 350) < 15 && Math.abs(rect.width - 160) < 25, `same place and size (${rect.x}, ${rect.width})`);
  assert.equal(arrow.from, rect.id, "the arrow starts on the rectangle");
  assert.equal(arrow.to, oval.id, "...and ends on the ellipse");
  // One undo step brings the strokes back.
  await page.locator(".md-drawing:not([style*='none']) [data-testid=\"button-undo\"]").click();
  await waitFor(async () => (await strokes()).length === 4, "undo restores the four strokes");
  // MCP clean_up_sketch: handwriting stays freehand.
  for (let i = 0; i < 5; i++) await pen([[950 + i * 20, 420], [958 + i * 20, 402], [964 + i * 20, 422], [954 + i * 20, 412]]);
  await t((x) => x.api().setActiveTool({ type: "selection" }));
  const r = await call("clean_up_sketch", {});
  assert.deepEqual(r.shapes.map((s) => s.kind).sort(), ["arrow", "ellipse", "rectangle"], "MCP makes the same three shapes");
  assert.equal(r.text.length, 5, "the handwriting is left as drawn");
  assert.equal((await strokes()).length, 5);
  // Recognise shapes while drawing: a box stroke becomes a rectangle at once; undo brings the stroke back.
  await page.evaluate(() => window.mydraw.updateSettings({ recognizeShapes: true }));
  await waitFor(async () => (await getSettings()).recognizeShapes === true, "setting on");
  const rectsBefore = (await call("get_scene")).elements.filter((e) => e.type === "rectangle").length;
  await pen([[350, 650], [510, 652], [508, 750], [352, 748], [351, 654]]);
  await waitFor(async () => (await call("get_scene")).elements.filter((e) => e.type === "rectangle").length === rectsBefore + 1, "the stroke became a rectangle while drawing");
  await t((x) => x.api().setActiveTool({ type: "selection" }));
  await page.locator(".md-drawing:not([style*='none']) [data-testid=\"button-undo\"]").click();
  await waitFor(async () => (await strokes()).length === 6, "undo brings the stroke back");
  await page.evaluate(() => window.mydraw.updateSettings({ recognizeShapes: false }));
  // A smooth open stroke becomes a rounded curve (Clean up only, not while drawing).
  const beforeCurve = new Set(await strokes());
  await pen(Array.from({ length: 13 }, (_, k) => [300 + k * 25, 590 + 35 * Math.sin((k / 12) * 2 * Math.PI)]));
  await t((x) => x.api().setActiveTool({ type: "selection" }));
  const curveStroke = (await strokes()).filter((id) => !beforeCurve.has(id));
  assert.equal(curveStroke.length, 1, "one curve stroke drawn");
  const rc = await call("clean_up_sketch", { ids: curveStroke });
  assert.deepEqual(rc.shapes.map((s) => s.kind), ["curve"], `a smooth stroke becomes a curve (${JSON.stringify(rc)})`);
  const curveEl = await t((x, id) => x.api().getSceneElements().find((e) => e.id === id), rc.shapes[0].id);
  assert.ok(curveEl.type === "line" && curveEl.roundness?.type === 2 && curveEl.points.length >= 3, "...a rounded line through its points");
}

step("Tables (item 20): toolbar Table picker, insert 3x3, type in a cell + Tab to the next, long text grows the row, add a column from the right-click menu, paste a 2x4 TSV -> new table, undo restores, SVG / Markdown export has the cell text, draw.io round trip keeps the cells; highlight a block of cells by dragging, insert as many rows as highlighted, Colors & styles Fill / Stroke / Text and Excalidraw's font size on cells, kept through a header toggle, whole-table fill + undo; update_table count + cellStyle; build_diagram tables");
await call("new_drawing", { title: "Tables" });
const tbTables = async () => (await call("get_scene")).elements.filter((e) => e.type === "table");
// The toolbar's Table button: a rows x columns picker.
const tbTool = '.md-drawing:not([style*="display: none"]) .App-toolbar [data-md-tool="table"]';
await page.waitForSelector(tbTool);
await sleep(300);
assert.equal(await page.locator('.md-drawing:not([style*="display: none"]) .App-toolbar .md-toolbar-extras-divider').count(), 1, "the toolbar gets one divider before mydraw's tools (not one per re-render)");
assert.equal(await page.locator('.md-drawing:not([style*="display: none"]) .App-toolbar .md-toolbar-extras').count(), 1, "...and one group of mydraw's tools");
await page.click(tbTool);
await page.hover('.md-table-picker-cell[data-r="2"][data-c="4"]');
assert.match(await page.locator(".md-table-picker-label").innerText(), /2 × 4/, "the picker shows the size under the pointer");
await page.click('.md-table-picker-cell[data-r="2"][data-c="4"]');
await waitFor(async () => { const x = await tbTables(); return x.length === 1 && x[0].rows === 2 && x[0].cols === 4; }, "the toolbar's Table picker inserts a 2 x 4 table");
assert.equal(await page.locator(".md-table-picker").count(), 0, "...and closes");
await call("delete_elements", { ids: [(await tbTables())[0].id] });
await waitFor(async () => (await tbTables()).length === 0, "the picked table is deleted");
await t((x) => x.command({ type: "insertTable" }));
await waitFor(async () => (await tbTables()).length === 1, "Insert table adds a table");
let tbT = (await tbTables())[0];
assert.equal(`${tbT.rows}x${tbT.cols}`, "3x3", "...of 3 x 3 cells");
assert.equal(tbT.header, true, "...with a header row");
assert.ok(!(await call("get_scene")).elements.some((e) => e.type === "rectangle" && tbT.cellIds.flat().includes(e.id)), "get_scene folds the cells into the table");
assert.ok(await t((x) => x.api().getSceneElements().filter((e) => e.customData?.mydrawCellOf || e.customData?.mydrawTable).every((e) => e.locked === false && e.isDeleted === false)), "table elements are drag-selectable (locked: false, isDeleted: false)");
const tbBox = (id) => t((x, a) => { const e = x.api().getSceneElements().find((el) => el.id === a); return e ? { x: e.x, y: e.y, w: e.width, h: e.height } : null; }, id);
const tbEditing = () => t((x) => { const st = x.api().getAppState(); const id = st.editingTextElement?.id; const e = id ? x.api().getSceneElements().find((el) => el.id === id) : null; return e?.containerId ?? (st.editingTextElement ? "?" : null); });
await call("select", { ids: [] });
const tbC00 = await tbBox(tbT.cellIds[0][0]);
const tbAt00 = await screenOf(tbC00.x + tbC00.w / 2, tbC00.y + tbC00.h / 2);
const tbPrevItem = await t((x) => { const st = x.api().getAppState(); return { currentItemStrokeColor: st.currentItemStrokeColor, currentItemFontFamily: st.currentItemFontFamily }; });
await t((x) => x.api().updateScene({ appState: { currentItemStrokeColor: "#e64980", currentItemFontFamily: 5 } }));
await page.mouse.dblclick(tbAt00.x, tbAt00.y);
await waitFor(async () => (await tbEditing()) === tbT.cellIds[0][0], "a double-click on a cell types into it (one double-click, even with the table not entered)");
// The editor opens in the table's text style, not Excalidraw's defaults for new text.
const tbNewText = await t(() => { const ta = document.querySelector('.md-drawing:not([style*="display: none"]) textarea.excalidraw-wysiwyg'); return ta ? { color: getComputedStyle(ta).color, font: ta.style.fontFamily } : null; });
assert.ok(tbNewText && !/230, 73, 128/.test(tbNewText.color) && !/Excalifont/.test(tbNewText.font), `typing into an empty cell uses the table's style (${JSON.stringify(tbNewText)})`);
await t((x, v) => x.api().updateScene({ appState: v }), tbPrevItem);
// A slow runner (Windows CI) can leave the editor unfocused after the scene update: type into it.
await page.evaluate(() => document.querySelector('.md-drawing:not([style*="display: none"]) textarea.excalidraw-wysiwyg')?.focus());
// Type only once the editor has focus and the text is in it; a Tab sent before that is lost on CI.
await waitFor(() => page.evaluate(() => document.activeElement?.matches?.('.md-drawing:not([style*="display: none"]) textarea.excalidraw-wysiwyg') ?? false), "the cell editor has focus", 15000);
await page.keyboard.type("Host");
await waitFor(() => page.evaluate(() => document.activeElement?.value === "Host"), "the typed text reaches the cell editor", 15000);
await page.keyboard.press("Tab");
await waitFor(async () => (await tbEditing()) === tbT.cellIds[0][1], "Tab moves the typing to the next cell");
await page.keyboard.type("IP");
await page.keyboard.press("Escape");
await waitFor(async () => (await tbTables())[0]?.cells[0].join("|") === "Host|IP|", "typed cells are read back into the table");
// Long text grows its row and pushes the rows below down.
const tbRow2Before = (await tbBox(tbT.cellIds[2][0])).y;
await call("update_table", { id: tbT.id, set: [{ r: 1, c: 0, text: "a very long host name that has to wrap over several lines in this cell" }] });
const tbC10 = await tbBox(tbT.cellIds[1][0]);
const tbC11 = await tbBox(tbT.cellIds[1][1]);
assert.ok(tbC10.h > 60, `long text grows the row (${tbC10.h})`);
assert.equal(tbC11.h, tbC10.h, "...every cell of the row");
assert.ok((await tbBox(tbT.cellIds[2][0])).y > tbRow2Before + 20, "...and the next row moves down");
// Add a column from the right-click menu on a cell.
await call("select", { ids: [] });
const tbAt11 = await screenOf(tbC11.x + tbC11.w / 2, tbC11.y + tbC11.h / 2);
await page.mouse.click(tbAt11.x, tbAt11.y, { button: "right" });
await page.hover(".context-menu .md-ctx-tablesub");
await page.locator(".context-menu .md-ctx-table-colright").click();
await waitFor(async () => (await tbTables())[0]?.cols === 4, "Insert column right adds a column");
tbT = (await tbTables())[0];
assert.deepEqual(tbT.cells[0], ["Host", "IP", "", ""], "...after the right-clicked column");
// Paste a 2 x 4 TSV with nothing selected: a new table.
await page.keyboard.press("Escape");
await call("select", { ids: [] });
await clip(({ clipboard }) => clipboard.writeText("Port\tService\tProto\tNote\n22\tssh\ttcp\tadmin\n"));
await page.evaluate(() => document.querySelector(".md-drawing:not([style*=\"display: none\"]) .excalidraw")?.focus());
await page.keyboard.press(`${MOD}+V`);
await waitFor(async () => (await tbTables()).length === 2, "pasting TSV makes a new table");
const tbPasted = (await tbTables()).find((x) => x.id !== tbT.id);
assert.equal(`${tbPasted.rows}x${tbPasted.cols}`, "2x4", "...of 2 x 4");
assert.deepEqual(tbPasted.cells[1], ["22", "ssh", "tcp", "admin"], "...with the pasted cells");
await page.keyboard.press(`${MOD}+Z`);
await waitFor(async () => (await tbTables()).length === 1, "undo removes the pasted table");
assert.equal((await tbTables())[0].cols, 4, "...and keeps the first table as it was");
// Exports: SVG has the cell text, Markdown the table.
const tbSvg = path.join(work, "table.svg");
await t((x, p) => x.exportTo(p, { format: "svg" }), tbSvg);
assert.ok(fs.readFileSync(tbSvg, "utf8").includes("Host"), "the SVG export has the cell text");
const tbMd = path.join(work, "table.md");
await call("export", { format: "markdown", path: tbMd });
assert.ok(fs.readFileSync(tbMd, "utf8").includes("| Host | IP |"), "the Markdown export has the table");
// draw.io both ways.
const tbDrawio = path.join(work, "table.drawio");
await call("export", { format: "drawio", path: tbDrawio });
assert.ok(fs.readFileSync(tbDrawio, "utf8").includes("shape=table"), "the draw.io export writes a draw.io table");
await call("open_drawing", { path: tbDrawio });
const tbBack = await tbTables();
assert.equal(tbBack.length, 1, "the .drawio opens with a table");
assert.deepEqual(tbBack[0].cells[0], ["Host", "IP", "", ""], "...keeping its cells");
assert.equal(tbBack[0].rows, 3, "...and rows");
// Highlight a block of cells with the mouse: click the table, click a cell (enters it), drag to another cell.
await call("zoom_to_fit", {});
await call("select", { ids: [] });
let tbH = tbBack[0];
const tbCenter = async (r, c) => { const b = await tbBox(tbH.cellIds[r][c]); return screenOf(b.x + b.w / 2, b.y + b.h / 2); };
const tbSelCells = () => t((x) => { const st = x.api().getAppState(); return Object.keys(st.selectedElementIds).filter((k) => st.selectedElementIds[k]).sort(); });
const tbA = await tbCenter(1, 0);
await page.mouse.click(tbA.x, tbA.y);
await sleep(700);
await page.mouse.click(tbA.x, tbA.y);
await waitFor(async () => (await tbSelCells()).join() === tbH.cellIds[1][0], "a click on a cell of the selected table selects that cell");
await sleep(700);
const tbB = await tbCenter(2, 1);
await page.mouse.move(tbA.x, tbA.y);
await page.mouse.down();
await page.mouse.move((tbA.x + tbB.x) / 2, (tbA.y + tbB.y) / 2, { steps: 4 });
await page.mouse.move(tbB.x, tbB.y, { steps: 4 });
await page.mouse.up();
const tbBlock = [tbH.cellIds[1][0], tbH.cellIds[1][1], tbH.cellIds[2][0], tbH.cellIds[2][1]].sort();
await waitFor(async () => (await tbSelCells()).join() === tbBlock.join(), "dragging from cell to cell highlights the block (2 rows x 2 columns)");
assert.deepEqual(await tbBox(tbH.cellIds[1][0]).then((b) => Math.round(b.x)), await tbBox(tbH.cellIds[0][0]).then((b) => Math.round(b.x)), "...without dragging a cell out of the table");
// Right-click a highlighted cell: the menu inserts as many rows as are highlighted.
await page.mouse.click(tbB.x, tbB.y, { button: "right" });
await page.hover(".context-menu .md-ctx-tablesub");
assert.equal((await page.locator(".context-menu .md-ctx-table-rowbelow").innerText()).trim(), "Insert 2 rows below", "the menu offers as many rows as are highlighted");
assert.equal((await page.locator(".context-menu .md-ctx-table-colright").innerText()).trim(), "Insert 2 columns right", "...and as many columns");
await page.locator(".context-menu .md-ctx-table-rowbelow").click();
await waitFor(async () => (await tbTables())[0]?.rows === 5, "Insert 2 rows below adds two rows");
assert.deepEqual((await tbTables())[0].cells.slice(3).map((r) => r.join("")), ["", ""], "...after the highlighted rows");
// Colors & styles on the highlighted cells: Fill, Stroke (borders), Text; Excalidraw's own font size.
await waitFor(async () => (await tbSelCells()).join() === tbBlock.join(), "the block stays highlighted");
const tbEl = (id) => t((x, a) => { const e = x.api().getSceneElements().find((el) => el.id === a); const tid = e?.boundElements?.find((b) => b.type === "text")?.id; const tx = tid ? x.api().getSceneElements().find((el) => el.id === tid) : null; return e ? { fill: e.backgroundColor, border: e.strokeColor, look: e.customData?.mydrawCellLook ?? null, color: tx?.strokeColor ?? null, size: tx?.fontSize ?? null } : null; }, id);
const tbSwatch = async (target, name) => {
  await page.click(`.md-style [data-target="${target}"]`);
  await page.click(`.md-style .md-iconcolor-grid .md-swatch[title="${name}"]`);
};
await page.waitForSelector('.md-style [data-target="text"]');
assert.equal(await page.locator(".md-tablecells").count(), 0, "no separate table section: tables use Colors & styles");
const tbNames = await page.$$eval(".md-style .md-iconcolor-grid .md-swatch[title]", (els) => els.map((e) => ({ name: e.getAttribute("title"), bg: getComputedStyle(e).backgroundColor })));
const tbPickName = tbNames[8].name;
await tbSwatch("fill", tbPickName);
const tbFillNow = (await tbEl(tbH.cellIds[1][0])).fill;
await waitFor(async () => (await Promise.all(tbBlock.map(tbEl))).every((e) => e.fill === tbFillNow && e.look?.fill === tbFillNow), "Fill colours every highlighted cell and keeps it as the cell's own look");
assert.notEqual((await tbEl(tbH.cellIds[0][0])).fill, tbFillNow, "...and no other cell");
await tbSwatch("text", tbNames[3].name);
await waitFor(async () => { const e = await tbEl(tbH.cellIds[1][0]); return !!e.look?.textColor && e.color === e.look.textColor && e.border !== e.color; }, "Text colours only the cell text");
await tbSwatch("stroke", tbNames[5].name);
await waitFor(async () => { const e = await tbEl(tbH.cellIds[1][0]); return !!e.look?.border && e.border === e.look.border && e.color === e.border; }, "Stroke colours the cell borders and their text");
// The whole table selected: Fill goes to every cell, the frame stays transparent; undo restores.
await call("select", { ids: [tbH.id] });
await tbSwatch("fill", tbNames[10].name);
const tbAll = (await tbEl(tbH.cellIds[0][0])).fill;
await waitFor(async () => (await tbEl(tbH.cellIds[2][2]))?.fill === tbAll && (await tbEl(tbH.id)).fill === "transparent", "Fill on the whole table fills every cell, not the frame");
await call("undo", {});
await waitFor(async () => (await tbEl(tbH.cellIds[1][0])).fill === tbFillNow, "undo brings the cells' own fill back");
await call("select", { ids: [tbH.cellIds[1][0]] });
const tbRowH = (await tbBox(tbH.cellIds[1][0])).h;
// A font size changed by any tool (here straight on the cell's text, as Excalidraw's S/M/L/XL does).
await t((x, id) => {
  const api = x.api();
  const els = api.getSceneElements();
  const cell = els.find((e) => e.id === id);
  const tid = cell.boundElements.find((b) => b.type === "text").id;
  api.updateScene({ elements: els.map((e) => (e.id === tid ? { ...e, fontSize: 28, version: e.version + 1, versionNonce: e.versionNonce + 1 } : e)), captureUpdate: "IMMEDIATELY" });
}, tbH.cellIds[1][0]);
await waitFor(async () => (await tbEl(tbH.cellIds[1][0])).look?.fontSize === 28, "a font size set by hand becomes the cell's own size");
assert.ok((await tbBox(tbH.cellIds[1][0])).h >= tbRowH, "...and the row fits the bigger text");
// Header off and on again (restyles the table) keeps the cells' own look.
await call("update_table", { id: tbH.id, header: false });
await call("update_table", { id: tbH.id, header: true });
assert.equal((await tbEl(tbH.cellIds[1][0])).fill, tbFillNow, "a cell's own fill survives a header toggle");
// MCP: several rows at once, a block of cells styled.
const tbMcp = await call("update_table", { id: tbH.id, insertCol: -1, count: 2, cellStyle: [{ r: 0, c: 0, toC: 1, fill: "#a5d8ff", textColor: "#1971c2", align: "center", font: "Excalifont" }] });
assert.equal(tbMcp.cols, 6, "update_table count inserts several columns");
const tbM0 = await tbEl(tbH.cellIds[0][1]);
assert.equal(tbM0.fill, "#a5d8ff", "update_table cellStyle fills a block of cells");
assert.equal(tbM0.color, "#1971c2", "...and colours their text");
await call("undo", {});
await waitFor(async () => (await tbTables())[0].cols === 4, "update_table with cellStyle is one undo step");

// build_diagram tables: laid out as a node, edges bound to it.
await call("new_drawing", { title: "Table diagram" });
await call("build_diagram", { nodes: [{ id: "tbSw", label: "core switch" }], tables: [{ id: "tbVlans", rows: [["VLAN", "Name"], ["10", "mgmt"], ["20", "servers"]] }], edges: [{ from: "tbSw", to: "tbVlans" }], x: 300, y: 400, zoom: false });
const tbDiagScene = await call("get_scene");
assert.equal(tbDiagScene.elements.find((e) => e.id === "tbVlans")?.type, "table", "build_diagram tables become tables");
assert.ok(tbDiagScene.elements.some((e) => e.type === "arrow" && e.from === "tbSw" && e.to === "tbVlans"), "...with the edge bound to the table");
const tbLint = await call("lint_diagram", {});
assert.ok(!tbLint.issues.some((i) => i.rule === "overlap" || i.rule === "unlabeled-node"), "lint sees the table as one node");

step("Label placeholders: %ip% in a label shows the property, follows set_properties, the editor shows the template; build_diagram labelTemplate; Show IP under label");
await call("new_drawing", { title: "Placeholders" });
await call("add_elements", { elements: [{ type: "rectangle", id: "ph1", x: 300, y: 400, width: 180, height: 90, label: "web\n%ip%" }] });
await call("set_properties", { id: "ph1", properties: { ip: "10.0.0.5" } });
const phNode = async (id) => (await call("get_scene")).elements.find((e) => e.id === id);
await waitFor(async () => (await phNode("ph1"))?.label === "web\n10.0.0.5", "the label shows the IP");
assert.equal((await phNode("ph1")).labelTemplate, "web\n%ip%", "get_scene shows the template");
await call("set_properties", { id: "ph1", properties: { ip: "10.0.0.9" } });
await waitFor(async () => (await phNode("ph1"))?.label === "web\n10.0.0.9", "a property change re-renders the label");
// Editing shows the template; Escape keeps it rendered.
await call("zoom_to_fit", {});
await page.mouse.dblclick(...(await ppClient(390, 445)));
await waitFor(() => page.evaluate(() => document.querySelector('.md-drawing:not([style*="display: none"]) textarea.excalidraw-wysiwyg')?.value), "the label editor opens");
await waitFor(() => page.evaluate(() => document.querySelector('.md-drawing:not([style*="display: none"]) textarea.excalidraw-wysiwyg')?.value === "web\n%ip%"), "the editor shows the template");
await page.keyboard.press("Escape");
await waitFor(async () => (await phNode("ph1"))?.label === "web\n10.0.0.9" && !(await t((x) => x.api().getAppState().editingTextElement)), "after editing the label shows the value again");
// Plain text typed over it drops the template.
await call("update_elements", { updates: [{ id: "ph1", label: "just web" }] });
await waitFor(async () => { const n = await phNode("ph1"); return n.label === "just web" && !n.labelTemplate; }, "plain text drops the template");
// build_diagram labelTemplate.
await call("build_diagram", {
  x: 300,
  y: 700,
  labelTemplate: "{label}\n%ip%",
  nodes: [{ id: "phA", label: "db", data: { ip: "10.1.0.1" } }, { id: "phB", label: "cache" }],
  edges: [{ from: "phA", to: "phB" }],
});
await waitFor(async () => (await phNode("phA"))?.label === "db\n10.1.0.1", "labelTemplate fills each node's value");
assert.equal((await phNode("phB")).label, "cache\n%ip%", "a node without the value keeps the placeholder");
// Palette: Show IP under label (selected shape).
await call("update_elements", { updates: [{ id: "ph1", data: { ip: "10.0.0.7" } }] });
await call("select", { ids: ["ph1"] });
await t((x) => x.command({ type: "labelProperty", key: "ip" }));
await waitFor(async () => (await phNode("ph1"))?.label === "just web\n10.0.0.7", "Show IP under label adds the IP line");

step("Conditional formatting + data badges: a rule restyles shapes from their data and restores them, badges draw on screen and in SVG, rules are saved in the file, the dialog lists them");
await call("new_drawing", { title: "Rules" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "cf1", x: 300, y: 400, width: 160, height: 90, label: "api", backgroundColor: "#d0ebff", fillStyle: "solid" },
    { type: "rectangle", id: "cf2", x: 600, y: 400, width: 160, height: 90, label: "db" },
  ],
});
await call("set_properties", { id: "cf1", properties: { status: "up" } });
await call("set_properties", { id: "cf2", properties: { status: "down" } });
const cfRules = await call("set_rules", { rules: [{ id: "down", name: "Down is red", when: [{ key: "status", op: "=", value: "down" }], style: { fill: "#ff8787" }, badges: [{ kind: "text", value: "DOWN" }] }] });
assert.equal(cfRules.rules[0].matches, 1, "the rule matches one shape");
const cfEl = async (id) => (await call("get_scene")).elements.find((e) => e.id === id);
await waitFor(async () => (await cfEl("cf2"))?.backgroundColor === "#ff8787", "a matching shape gets the rule's fill");
assert.ok((await cfEl("cf2")).ruleStyled, "get_scene marks rule-styled shapes");
assert.equal((await cfEl("cf1")).backgroundColor, "#d0ebff", "a shape that doesn't match keeps its own fill");
// The data changes: the rule follows.
await call("set_properties", { id: "cf1", properties: { status: "down" } });
await call("set_properties", { id: "cf2", properties: { status: "up" } });
await waitFor(async () => (await cfEl("cf1"))?.backgroundColor === "#ff8787" && !(await cfEl("cf2")).backgroundColor, "the rule follows the data and gives the old look back");
// Switching the rule off restores everything.
await call("set_rules", { rules: [{ ...cfRules.rules[0], id: "down", enabled: false, when: [{ key: "status", op: "=", value: "down" }], style: { fill: "#ff8787" } }] });
await waitFor(async () => (await cfEl("cf1"))?.backgroundColor === "#d0ebff" && !(await cfEl("cf1")).ruleStyled, "a disabled rule restores the shape's own fill");
await call("set_rules", { rules: [{ id: "down", when: [{ key: "status", op: "=", value: "down" }], style: { fill: "#ff8787" }, badges: [{ kind: "text", value: "DOWN" }] }] });
await waitFor(async () => (await cfEl("cf1"))?.ruleBadges?.length === 1, "the rule's badge is on the matching shape");
// Badges of a node's own: a status dot.
await call("update_elements", { updates: [{ id: "cf2", badges: [{ kind: "dot", key: "status" }] }] });
assert.deepEqual((await cfEl("cf2")).badges, [{ kind: "dot", key: "status" }], "get_scene shows badges");
await call("zoom_to_fit", {});
await waitFor(() => page.evaluate(() => (globalThis.__mydrawBadgeDraws?.canvas ?? 0) > 0), "badges drawn on the canvas");
await sleep(300);
// The dot sits on the top-right corner (760, 400): green for "up".
const cfDot = (await shadowPx([[759, 401]]))[0];
assert.ok(cfDot[1] > 120 && cfDot[0] < 120, `a green status dot on the corner (${cfDot})`);
const cfSvg = path.join(work, "rules.svg");
await call("export", { path: cfSvg });
const cfSvgText = fs.readFileSync(cfSvg, "utf8");
assert.match(cfSvgText, /data-md-badges="cf2"/, "badges are in the SVG export");
{
  // cf2 is the rightmost shape: its corner dot sits at the right edge of the picture, not past it.
  const vbW = Number(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/.exec(cfSvgText)[1]);
  const cx = Number(/data-md-badges="cf2"[^>]*>\s*<circle[^>]*\bcx="([-\d.]+)"/.exec(cfSvgText)?.[1]);
  assert.ok(cx > vbW - 60 && cx < vbW, `the status dot sits on its shape in the SVG (cx ${cx}, picture ${vbW} wide)`);
}
assert.match(cfSvgText, />DOWN</, "the rule's text badge is in the SVG export");
// An icon badge drawn from a stencil (the library's TestRouter icon).
const cfIcon = (await call("search_stencils", { query: "testrouter" })).items[0];
await call("update_elements", { updates: [{ id: "cf1", badges: [{ kind: "icon", stencil: cfIcon.id, position: "top-left" }] }] });
await waitFor(async () => {
  await call("export", { path: cfSvg });
  return fs.readFileSync(cfSvg, "utf8").includes(`data-md-badge-stencil="${cfIcon.id}"`);
}, "a stencil icon badge is drawn from the library picture (SVG export)");
await call("update_elements", { updates: [{ id: "cf1", badges: null }] });
// Badge position from the Properties section (item 11).
await call("select", { ids: ["cf1"] });
await page.waitForSelector(".md-props-badge-add");
await page.selectOption(".md-props-badge-pos", "bottom-left");
await page.fill(".md-props-badge-key", "status");
await page.click(".md-props-badge-add");
await waitFor(async () => (await cfEl("cf1"))?.badges?.[0]?.position === "bottom-left", "the badge adder takes a position");
await call("update_elements", { updates: [{ id: "cf1", badges: null }] });
await call("select", { ids: [] });
// The rule editor's look presets (item 10): a built-in look fills the colours of the rule.
await t((x) => x.command({ type: "conditionalFormatting" }));
await page.waitForSelector('.md-rules .md-rule[data-rule="down"]');
const lookBefore = await page.locator('.md-rules .md-rule[data-rule="down"] .md-rule-fill').inputValue();
await page.selectOption('.md-rules .md-rule[data-rule="down"] .md-rule-preset', "prod-zone");
await waitFor(async () => (await page.locator('.md-rules .md-rule[data-rule="down"] .md-rule-fill').inputValue()) !== lookBefore, "a look preset sets the rule's fill");
await page.keyboard.press("Escape");
const cfFile = path.join(work, "rules.excalidraw");
await call("save", { path: cfFile });
const cfSaved = JSON.parse(fs.readFileSync(cfFile, "utf8"));
assert.equal(cfSaved.mydrawData?.rules?.[0]?.id, "down", "rules are saved in the drawing file");
await page.screenshot({ path: path.join(shots, "rules-badges.png") });
// The dialog.
await t((x) => x.command({ type: "conditionalFormatting" }));
await page.waitForSelector('.md-rules .md-rule[data-rule="down"]');
assert.equal(await page.locator('.md-rules .md-rule[data-rule="down"] .md-rule-count').getAttribute("data-count"), "1", "the dialog counts the matches");
await page.click(".md-rules .md-rules-add");
await waitFor(async () => (await page.locator(".md-rules .md-rule").count()) === 2, "Add rule adds a row");
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-rules")), "Escape closes the dialog");
await call("set_rules", { rules: [] });
await waitFor(async () => (await cfEl("cf1"))?.backgroundColor === "#d0ebff" && !(await cfEl("cf1")).ruleBadges, "removing all rules restores the shapes");
// Palette: status dots on every node with a status.
await call("select", { ids: [] });
await call("update_elements", { updates: [{ id: "cf2", badges: null }] });
await t((x) => x.command({ type: "addBadge", kind: "dot", key: "status" }));
await waitFor(async () => (await cfEl("cf1"))?.badges?.length === 1 && (await cfEl("cf2"))?.badges?.length === 1, "Show status dots adds a dot to every node with a status");

step("Live data: a CSV linked to the drawing fills properties, labels and rule colours, and follows edits to the file; the dialog shows its status");
await call("new_drawing", { title: "Live" });
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "lv1", x: 300, y: 400, width: 170, height: 90, label: "web-1\n%status%" },
    { type: "rectangle", id: "lv2", x: 600, y: 400, width: 170, height: 90, label: "db-1" },
  ],
});
await call("set_rules", { rules: [{ id: "down", when: [{ key: "status", op: "=", value: "down" }], style: { fill: "#ff8787" } }] });
const lvCsv = path.join(work, "status.csv");
fs.writeFileSync(lvCsv, "host,status,cpu\nweb-1,up,12\ndb-1,down,88\nghost,up,1\n");
const lvAdd = await call("add_data_source", { path: lvCsv });
assert.equal(lvAdd.matched, 2, "two rows match shapes");
assert.deepEqual(lvAdd.unmatched, ["ghost"], "the row without a shape is reported");
const lvEl = async (id) => (await call("get_scene")).elements.find((e) => e.id === id);
await waitFor(async () => (await lvEl("lv1"))?.data?.status === "up" && (await lvEl("lv1")).label === "web-1\nup", "the row's columns become properties and the label shows them");
await waitFor(async () => (await lvEl("lv2"))?.backgroundColor === "#ff8787", "a rule colours the shape from the linked data");
// The file changes: the drawing follows.
fs.writeFileSync(lvCsv, "host,status,cpu\nweb-1,down,97\ndb-1,up,20\n");
await waitFor(async () => { const a = await lvEl("lv1"); const b = await lvEl("lv2"); return a?.label === "web-1\ndown" && a.backgroundColor === "#ff8787" && !b.backgroundColor; }, "editing the CSV updates labels and colours", 15000);
const lvList = await call("list_data_sources");
assert.equal(lvList.sources[0].status.ok, true, "list_data_sources shows the status");
// Saved with the drawing.
const lvFile = path.join(work, "live.excalidraw");
await call("save", { path: lvFile });
assert.equal(JSON.parse(fs.readFileSync(lvFile, "utf8")).mydrawData?.dataSources?.[0]?.ref, lvCsv, "the source is saved in the drawing");
// Properties shows linked values read-only.
await call("select", { ids: ["lv1"] });
await page.waitForSelector('.md-props-input.linked[readonly]', { timeout: 10000 }).catch(() => null);
// The dialog.
await t((x) => x.command({ type: "dataSources" }));
await page.waitForSelector('.md-datasrc .md-datasrc-item[data-source="data-1"][data-state="ok"]');
await page.waitForSelector('.md-datasrc .md-datasrc-matches');
const lvMatches = await page.textContent('.md-datasrc .md-datasrc-matches');
assert.ok(lvMatches.includes("web-1") && lvMatches.includes("db-1"), `the dialog lists the matched shapes (${lvMatches})`);
await page.keyboard.press("Escape");
await waitFor(async () => !(await page.$(".md-datasrc")), "Escape closes the data sources dialog");
// The inventory shows where live values come from (and keeps them read-only).
await t((x) => x.command({ type: "inventory" }));
await waitFor(() => page.evaluate(() => [...document.querySelectorAll(".md-inv-source")].some((c) => c.textContent.includes("status.csv"))), "the inventory names the data source");
await page.locator(".md-modal-backdrop").click({ position: { x: 5, y: 5 } });
await waitFor(async () => !(await page.$(".md-inv-source")), "the inventory closes");
await page.locator(".md-drawing:not([style*='none']) .excalidraw").first().focus();
// A source that can't be read: a warning on the tab.
await assert.rejects(() => call("add_data_source", { path: path.join(work, "missing.csv"), id: "gone" }), /ENOENT|no such file|not a file/i);
await page.waitForSelector(".md-tab.active .md-tab-data-warn");
await call("remove_data_source", { id: "gone" });
await waitFor(async () => !(await page.$(".md-tab.active .md-tab-data-warn")), "the warning goes when the failing source is removed");
await call("remove_data_source", { id: "data-1" });
assert.equal((await call("list_data_sources")).sources.length, 0, "the source is removed");
await call("set_rules", { rules: [] });

step("Infrastructure import: a compose file becomes zones per network, services and depends_on arrows; a re-import keeps a moved node in place, greys out a removed service and adds a new one");
await call("new_drawing", { title: "Infra" });
const inCompose = path.join(work, "compose.yml");
fs.copyFileSync(path.join(root, "tests/fixtures/infra/compose.yml"), inCompose);
const inR = await call("import_infra", { path: inCompose, filters: { icons: false } });
assert.equal(inR.source, "compose", "detected as a compose file");
assert.equal(inR.nodes, 4, "a node per service");
const inScene = async () => (await call("get_scene")).elements;
let inEls = await inScene();
for (const z of ["net:front", "net:back"]) assert.ok(inEls.some((e) => e.id === z && e.type === "zone"), `zone ${z}`);
assert.ok(inEls.some((e) => e.type === "arrow" && e.from === "web" && e.to === "api"), "depends_on becomes an arrow");
assert.equal(inEls.find((e) => e.id === "db")?.data?.image, "postgres:16", "the image is a property");
// The user moves a node, then the file changes: cache goes, worker comes.
await call("move", { ids: ["web"], dx: 300, dy: 40 });
const inWeb = (await inScene()).find((e) => e.id === "web");
fs.writeFileSync(inCompose, fs.readFileSync(inCompose, "utf8").replace(/  cache:\n    image: redis:7\n    networks: \[back\]\n/, "  worker:\n    image: acme/worker:1\n    networks: [back]\n    depends_on: [db]\n").replace("        condition: service_healthy\n      cache:\n        condition: service_started\n", "        condition: service_healthy\n"));
const inR2 = await call("import_infra", { refresh: inR.diagram });
assert.deepEqual(inR2.removed, ["cache"], "the re-import reports the removed service");
assert.deepEqual(inR2.added, ["worker"], "the re-import reports the new service");
inEls = await inScene();
const inWeb2 = inEls.find((e) => e.id === "web");
assert.ok(Math.abs(inWeb2.x - inWeb.x) < 1 && Math.abs(inWeb2.y - inWeb.y) < 1, `the moved node keeps its place (${inWeb.x},${inWeb.y} -> ${inWeb2.x},${inWeb2.y})`);
assert.ok(inEls.some((e) => e.id === "worker"), "the new service is drawn");
assert.ok(inEls.find((e) => e.id === "cache")?.ruleBadges === undefined && (inEls.find((e) => e.id === "cache")?.badges ?? []).some((b) => b.value === "removed"), "the removed service is greyed with a removed badge");
const inR3 = await call("import_infra", { refresh: inR.diagram, dropRemoved: true });
assert.ok(!(await inScene()).some((e) => e.id === "cache"), "dropRemoved takes it away");
assert.ok(inR3.keptPositions >= 4, "nodes keep their places");
// Live status: Docker containers imported with liveStatus get a data source that reads the source again.
await call("new_drawing", { title: "Docker live" });
const inDocker = path.join(work, "docker.json");
fs.copyFileSync(path.join(root, "tests/fixtures/infra/docker.json"), inDocker);
const inBefore = (await inScene()).length;
const inPreview = await call("import_infra", { path: inDocker, dryRun: true, filters: { icons: false } });
assert.equal(inPreview.nodes, 3, "dry run counts the containers");
assert.equal(inPreview.zones, 2, "dry run counts the zones");
assert.equal((await inScene()).length, inBefore, "dry run builds nothing");
const inD = await call("import_infra", { path: inDocker, liveStatus: true, every: 10, filters: { icons: false } });
assert.ok(inD.liveStatus && !inD.liveStatus.error, `a live status source is added (${JSON.stringify(inD.liveStatus)})`);
assert.equal((await call("list_data_sources")).sources[0].infra.source, "docker", "the status source reads the import's source");
assert.equal((await inScene()).find((e) => e.id === "shop-api-1")?.data?.status, "running");
fs.writeFileSync(inDocker, fs.readFileSync(inDocker, "utf8").replace('"Names":["/shop-api-1"],"Image":"acme/api","State":"running"', '"Names":["/shop-api-1"],"Image":"acme/api","State":"exited"'));
await call("refresh_data", {});
await waitFor(async () => (await inScene()).find((e) => e.id === "shop-api-1")?.data?.status === "exited", "the status follows the source without a re-import");
// The Import dialog has the tab.
await t((x) => x.command({ type: "importText" }));
await page.click('.md-import [data-tab="infra"]');
await page.waitForSelector(".md-import .md-infra-source");
assert.ok(await page.$(".md-import .md-infra-live"), "the tab offers keeping the status live");
await page.keyboard.press("Escape");

step("Diagram as code: get / set_diagram_code keep moved nodes in place, canvas renames show in the code, bad code changes nothing; the pane edits live; D2 import");
await call("new_drawing", { title: "Code" });
const dcB = await call("build_diagram", { nodes: [{ id: "ca", label: "Alpha" }, { id: "cb", label: "Beta" }], edges: [{ from: "ca", to: "cb", label: "calls" }], zoom: true });
const dcCode = await call("get_diagram_code", {});
assert.match(dcCode.code, /ca -> cb: calls/, "the code lists the edge");
await call("move", { ids: ["ca"], dx: 0, dy: 260 });
const dcEl = async (id) => (await call("get_scene")).elements.find((e) => e.id === id);
const dcA = await dcEl("ca");
await call("set_diagram_code", { code: dcCode.code.replace("edges:", "  cc: Gamma\nedges:\n  - cb -> cc").replace(/nodes:\n/, "nodes:\n"), diagram: dcB.diagram });
await waitFor(async () => !!(await dcEl("cc")), "set_diagram_code adds the new node");
const dcA2 = await dcEl("ca");
assert.ok(Math.abs(dcA2.x - dcA.x) < 1 && Math.abs(dcA2.y - dcA.y) < 1, `a moved node keeps its place (${dcA.x},${dcA.y} -> ${dcA2.x},${dcA2.y})`);
await call("update_elements", { updates: [{ id: "cb", label: "Beta 2" }] });
assert.match((await call("get_diagram_code", {})).code, /cb: Beta 2/, "a rename on the canvas shows in the code");
const dcCount = (await call("get_scene")).elements.length;
await assert.rejects(() => call("set_diagram_code", { code: "nodes: [", diagram: dcB.diagram }), /YAML/, "bad code is refused");
assert.equal((await call("get_scene")).elements.length, dcCount, "bad code leaves the canvas as it was");
// The pane.
await t((x) => x.command({ type: "toggleCodePane" }));
await page.waitForSelector(`.md-code[data-diagram="${dcB.diagram}"]`);
await waitFor(() => page.evaluate(() => !!document.querySelector(".md-code-text .cm-editor") && document.querySelector(".md-code-text").cmView?.state.doc.toString().includes("cb: Beta 2")), "the pane shows the diagram's code (CodeMirror)");
const dcText = await page.evaluate(() => document.querySelector(".md-code-text").cmView.state.doc.toString());
await page.click(".md-code-text .cm-content");
await page.keyboard.press(`${MOD}+KeyA`);
await page.keyboard.insertText(dcText.replace("edges:", "  cd: Delta\nedges:"));
await waitFor(async () => !!(await dcEl("cd")), "typing in the pane adds the node to the canvas", 15000);
await page.keyboard.press(`${MOD}+KeyA`);
await page.keyboard.insertText("nodes:\n  x: { label: [ }\n");
await page.waitForSelector(".md-code-error");
assert.ok(await page.$(".md-code-text .md-cm-err"), "the error line is marked in the editor");
await sleep(900);
assert.ok(await dcEl("cd"), "an error in the pane leaves the canvas as it was");
await page.screenshot({ path: path.join(shots, "code-pane.png") });
await t((x) => x.command({ type: "toggleCodePane" }));
await waitFor(async () => !(await page.$(".md-code")), "the pane closes");
// D2 import.
await call("new_drawing", { title: "D2" });
const dcD2 = await call("import_diagram", { format: "d2", text: "users: Users { shape: person }\nnet: Network {\n  web\n  db: { shape: cylinder }\n  web -> db: SQL\n}\nusers -> net.web" });
assert.equal(dcD2.nodes.length, 3, "D2 nodes imported");
assert.ok((await call("get_scene")).elements.some((e) => e.id === "net" && e.type === "zone"), "a D2 container becomes a zone");

step("Dark mode: icons keep their exact colours on screen (in-canvas theme), shapes look as before, fallback = Excalidraw's own filter");
// If this step fails after an Excalidraw upgrade, read EXCALIDRAW-UPGRADE.md.
const brandSvg = path.join(work, "BrandRed.svg");
fs.writeFileSync(brandSvg, '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="#cc092f"/></svg>');
await call("add_stencil_file", { path: brandSvg, collection: "Smoke Colours" });
await call("new_drawing", { title: "Dark icons" });
const brandItem = (await waitFor(async () => (await call("search_stencils", { query: "BrandRed" })).items[0], "BrandRed stencil indexed"));
const brandNode = await call("place_stencil", { id: brandItem.id, x: 400, y: 400, label: false });
await call("add_elements", { elements: [{ type: "rectangle", id: "dkred", x: 600, y: 360, width: 120, height: 80, backgroundColor: "#e03131", fillStyle: "solid" }] });
await call("select", { ids: [] });
const brandIcon = await t((x, id) => x.api().getSceneElements().find((e) => e.id === id), brandNode.icon);
const iconX = brandIcon.x + brandIcon.width / 2;
const iconY = brandIcon.y + brandIcon.height / 2;
assert.ok(near(await screenPixel(iconX, iconY), "#cc092f"), "light mode: exact icon colour");
await page.evaluate(() => window.mydraw.updateSettings({ theme: "dark" }));
await waitFor(async () => (await t((x) => x.canvasStatus()))?.themedRenders > 0, "dark render done in-canvas");
await sleep(300);
const darkIconPx = await screenPixel(iconX, iconY);
assert.ok(near(darkIconPx, "#cc092f"), `dark mode: exact icon colour (got ${darkIconPx})`);
assert.ok(near(await screenPixel(300, 600), "#121212", 3), "dark background as before");
// A filled shape looks exactly as Excalidraw's CSS filter would show it.
const cssRed = await page.evaluate(() => {
  const c = new OffscreenCanvas(2, 2);
  const g = c.getContext("2d");
  g.filter = "invert(93%) hue-rotate(180deg)";
  g.fillStyle = "#e03131";
  g.fillRect(0, 0, 2, 2);
  const d = g.getImageData(0, 0, 1, 1).data;
  return "#" + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, "0")).join("");
});
assert.ok(near(await screenPixel(660, 400), cssRed, 3), `shapes unchanged in dark mode (${cssRed})`);
assert.equal((await t((x) => x.canvasStatus())).themeLost, 0, "the in-canvas theme held for every element");
// Dark exports (Excalidraw's own export path) keep exact image colours too.
const darkExport = path.join(work, "dark-icons.png");
await t((x, p) => x.exportTo(p, { format: "png", darkMode: true, background: true, scale: 1, padding: 10 }), darkExport);
const exportHasBrand = await page.evaluate(async (b64) => {
  const bm = await createImageBitmap(await (await fetch("data:image/png;base64," + b64)).blob());
  const c = new OffscreenCanvas(bm.width, bm.height);
  const g = c.getContext("2d");
  g.drawImage(bm, 0, 0);
  const d = g.getImageData(0, 0, bm.width, bm.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 0xcc) <= 4 && Math.abs(d[i + 1] - 0x09) <= 4 && Math.abs(d[i + 2] - 0x2f) <= 4) n++;
  return n;
}, fs.readFileSync(darkExport).toString("base64"));
assert.ok(exportHasBrand > 500, "dark PNG export has the exact icon colour");
// Back to light: everything back to normal.
await page.evaluate(() => window.mydraw.updateSettings({ theme: "light" }));
await sleep(500);
assert.ok(near(await screenPixel(iconX, iconY), "#cc092f"), "light again: exact icon colour");
assert.ok(near(await screenPixel(660, 400), "#e03131"), "light again: shape colour");
// Fallback: hook gone -> Excalidraw's own CSS filter and its approximate image correction (not inverted).
await page.evaluate(() => (window.__mydrawNoGridHook = true));
await page.evaluate(() => window.mydraw.updateSettings({ theme: "dark" }));
await waitFor(async () => (await t((x) => x.canvasStatus()))?.mode === "overlay", "canvas hook falls back", 5000);
await sleep(300);
const fbPx = await screenPixel(iconX, iconY);
assert.ok(near(fbPx, "#993f69", 8), `fallback: Excalidraw's own dark image correction (got ${fbPx})`);
await page.evaluate(() => (window.__mydrawNoGridHook = false));
await page.evaluate(() => window.mydraw.updateSettings({ theme: "light" }));

step("Fonts: fun + professional extra fonts in Excalidraw's picker, used by name, embedded in the file, carried to another machine");
const fontInfo = await t((x) => x.fonts());
assert.equal(fontInfo.status.ok, true, `font registry hooked (${fontInfo.status.error ?? ""})`);
assert.ok(fontInfo.status.builtin >= 30, "built-in fonts registered");
for (const cat of ["fun", "professional", "mono"]) assert.ok(fontInfo.list.some((f) => f.category === cat), `has ${cat} fonts`);
const listed = await call("list_fonts");
for (const name of ["Caveat", "Permanent Marker", "Inter Bold", "Merriweather", "JetBrains Mono", "Excalifont"]) {
  assert.ok(listed.fonts.some((f) => f.name === name), `list_fonts has ${name}`);
}
// Excalidraw's own fonts must load from the app, not the CSP-blocked CDN: EXCALIDRAW_ASSET_PATH has
// to be set before Excalidraw's chunks evaluate (web/public/asset-path.js), or every face errors.
await call("new_drawing", { title: "Excalifont" });
await call("add_elements", { elements: [{ type: "text", x: 300, y: 320, text: "hand written", fontFamily: "Excalifont" }] });
const ownFaces = await page.evaluate(async () => {
  await document.fonts.load("20px Excalifont", "hand written").catch(() => {});
  return [...document.fonts].filter((f) => /^"?Excalifont"?$/.test(f.family)).map((f) => f.status);
});
assert.ok(ownFaces.includes("loaded") && !ownFaces.includes("error"), `Excalifont loads from the app (${ownFaces.join(", ")})`);
await call("new_drawing", { title: "Fonts" });
await call("add_elements", {
  elements: [
    { type: "text", id: "fz1", x: 300, y: 320, text: "Sketchy note", fontFamily: "Caveat", fontSize: 28 },
    { type: "rectangle", id: "fz2", x: 300, y: 420, width: 220, height: 80, label: { text: "Bold box", fontFamily: "Inter Bold" } },
  ],
});
await assert.rejects(call("add_elements", { elements: [{ type: "text", x: 0, y: 300, text: "x", fontFamily: "No Such Font" }] }), /unknown font/);
const caveatId = await t((x) => x.fontId("Caveat"));
const fontEls = await t((x) => x.api().getSceneElements().filter((e) => e.type === "text").map((e) => ({ text: e.text, fontFamily: e.fontFamily, width: e.width })));
assert.equal(fontEls.find((e) => e.text === "Sketchy note").fontFamily, caveatId, "text uses Caveat");
assert.equal(fontEls.find((e) => e.text === "Bold box").fontFamily, await t((x) => x.fontId("Inter Bold")), "label uses Inter Bold");
await call("update_elements", { updates: [{ id: "fz1", fontFamily: "Permanent Marker" }] });
assert.equal(
  await t((x) => x.api().getSceneElements().find((e) => e.id === "fz1").fontFamily),
  await t((x) => x.fontId("Permanent Marker")),
  "update_elements takes a font name",
);
await call("update_elements", { updates: [{ id: "fz1", fontFamily: "Caveat" }] });
await page.waitForFunction(() => document.fonts.check("16px Caveat", "abc") && document.fonts.check("16px Inter Bold", "abc"));
// Excalidraw's own picker lists them, without quotes, with their category icon.
await page.evaluate(() => {
  const api = window.__mydrawTest.api();
  api.updateScene({ appState: { selectedElementIds: { fz1: true } } });
});
const visibleTab = '.md-drawing:not([style*="display: none"])';
await page.locator(`${visibleTab} [data-testid="font-family-show-fonts"]`).click();
await page.locator(".dropdown-menu.fonts .dropdown-menu-item").first().waitFor();
const pickerNames = await page.$$eval(".dropdown-menu.fonts .dropdown-menu-item", (els) => els.map((e) => e.textContent.trim()));
for (const name of ["Caveat", "Bangers", "Inter", "Inter Bold", "Montserrat", "IBM Plex Mono", "Excalifont"]) assert.ok(pickerNames.includes(name), `picker lists ${name}`);
assert.ok(!pickerNames.some((n) => n.includes('"')), "picker names have no quotes");
await page.screenshot({ path: path.join(shots, "fonts-picker.png") });
await page.keyboard.press("Escape");
await page.evaluate(() => window.__mydrawTest.api().updateScene({ appState: { selectedElementIds: {} } }));
// Saved files carry the fonts their text uses; the history id stays readable at the end.
const fontsFile = path.join(work, "fonts.excalidraw");
await call("save", { path: fontsFile });
const fontsSaved = JSON.parse(fs.readFileSync(fontsFile, "utf8"));
assert.deepEqual(Object.keys(fontsSaved).slice(-2), ["mydrawFonts", "mydraw"], "fonts block sits just before the meta block");
const savedFaces = fontsSaved.mydrawFonts.faces.map((f) => f.family).sort();
assert.deepEqual(savedFaces, ["Caveat", "Inter Bold"], "only the fonts in use are embedded");
assert.ok(fontsSaved.mydrawFonts.faces.every((f) => f.files.length >= 1 && f.files[0].data.length > 1000), "font files embedded");
// SVG export inlines them.
const fontsSvg = path.join(work, "fonts.svg");
await call("export", { path: fontsSvg });
const fontsSvgText = fs.readFileSync(fontsSvg, "utf8");
assert.ok(/font-family: Caveat;/.test(fontsSvgText) && /font-family: Inter Bold;/.test(fontsSvgText), "SVG export inlines the fonts");
// A drawing from another machine whose font this app doesn't have: it comes from the file. Its id
// clashes with the built-in Caveat here, so it is moved to a free id.
const foreign = structuredClone(fontsSaved);
const foreignFace = foreign.mydrawFonts.faces.find((f) => f.family === "Caveat");
foreignFace.family = "Caveat Elsewhere";
foreign.mydraw.id = "f0f0f0f0-0000-4000-8000-00000000f0f0";
const foreignFile = path.join(work, "foreign-font.excalidraw");
fs.writeFileSync(foreignFile, JSON.stringify(foreign));
fs.copyFileSync(foreignFile, path.join(work, "foreign-font-frozen.excalidraw"));
await call("open_drawing", { path: foreignFile });
const foreignId = await t((x) => x.fontId("Caveat Elsewhere"));
assert.ok(foreignId && foreignId !== caveatId, "embedded font registered under a free id");
assert.equal(
  await t((x) => x.api().getSceneElements().find((e) => e.type === "text" && e.text === "Sketchy note").fontFamily),
  foreignId,
  "its text was moved to that id",
);
await page.waitForFunction(() => document.fonts.check("16px Caveat Elsewhere", "abc"), null, { timeout: 10000 });
assert.ok((await t((x) => x.fonts())).list.some((f) => f.family === "Caveat Elsewhere" && f.source === "embedded"));
await call("export", { path: fontsSvg });
assert.ok(/font-family: Caveat Elsewhere;/.test(fs.readFileSync(fontsSvg, "utf8")), "the file's own font is used in exports");

step("Bold / italic: B and I buttons, ⌘B / ⌘I, labels re-fit, disabled without a face, one undo step");
await call("new_drawing", { title: "Bold italic" });
await call("add_elements", {
  elements: [
    { type: "text", id: "bi1", x: 300, y: 320, text: "Plain Inter text", fontFamily: "Inter", fontSize: 24 },
    { type: "rectangle", id: "bi2", x: 300, y: 420, width: 140, height: 60, label: { text: "Label", fontFamily: "Roboto" } },
    { type: "text", id: "bi3", x: 300, y: 540, text: "Marker has no bold", fontFamily: "Permanent Marker", fontSize: 24 },
  ],
});
const fid = (id) => t((x, id) => x.api().getSceneElements().find((e) => e.id === id).fontFamily, id);
const labelFont = () => t((x) => x.api().getSceneElements().find((e) => e.type === "text" && e.containerId).fontFamily);
const TS = ".md-drawing:not([style*='none']) .md-ts-btn";
await call("select", { ids: ["bi1"] });
await page.waitForSelector(`${TS}[aria-label="Bold"]:not([disabled])`);
await page.locator(`${TS}[aria-label="Bold"]`).click();
assert.equal(await fid("bi1"), await t((x) => x.fontId("Inter Bold")), "B switches Inter to Inter Bold");
await waitFor(async () => (await page.locator(`${TS}[aria-label="Bold"]`).getAttribute("aria-pressed")) === "true", "Bold shows pressed");
await page.locator(`${TS}[aria-label="Italic"]`).click();
assert.equal(await fid("bi1"), await t((x) => x.fontId("Inter Bold Italic")), "I adds italic to the bold face");
await page.locator(`${TS}[aria-label="Bold"]`).click();
assert.equal(await fid("bi1"), await t((x) => x.fontId("Inter Italic")), "B off keeps the italic");
await page.locator(`${TS}[aria-label="Italic"]`).click();
assert.equal(await fid("bi1"), await t((x) => x.fontId("Inter")), "I off returns to the regular face");
// One click = one undo step.
await page.locator(`${TS}[aria-label="Bold"]`).click();
await page.locator(".md-drawing:not([style*='none']) [data-testid=\"button-undo\"]").click();
assert.equal(await fid("bi1"), await t((x) => x.fontId("Inter")), "undo restores the font in one step");
// ⌘B / ⌘I with the canvas focused.
await page.locator(".md-drawing:not([style*='none']) .excalidraw").first().click({ position: { x: 5, y: 700 } });
await call("select", { ids: ["bi1"] });
await page.keyboard.press(process.platform === "darwin" ? "Meta+KeyB" : "Control+KeyB");
await waitFor(async () => (await fid("bi1")) === (await t((x) => x.fontId("Inter Bold"))), "⌘B makes the selected text bold");
await page.keyboard.press(process.platform === "darwin" ? "Meta+KeyI" : "Control+KeyI");
await waitFor(async () => (await fid("bi1")) === (await t((x) => x.fontId("Inter Bold Italic"))), "⌘I adds italic");
// Colors still work on bold / italic text: free text, a label, and a text that is being edited.
const strokeOf = (id) => t((x, id) => x.api().getSceneElements().find((e) => e.id === id).strokeColor, id);
const labelStroke = () => t((x) => x.api().getSceneElements().find((e) => e.type === "text" && e.containerId).strokeColor);
const SW = ".md-drawing:not([style*='none']) .md-style .md-swatch";
await call("select", { ids: ["bi1"] });
// The Stroke/Fill choice is sticky (localStorage); the crash step's SIGKILL can lose the write that
// set it back to Stroke, so pick it here.
await page.locator(".md-drawing:not([style*='none']) .md-style .md-target[data-target='stroke']").click();
await page.locator(`${SW}[aria-label="red"]`).click();
await waitFor(async () => (await strokeOf("bi1")) !== "#1e1e1e", "red applies to bold italic free text");
const redHex = await strokeOf("bi1");
await call("select", { ids: ["bi2"] });
await page.locator(`${SW}[aria-label="blue"]`).click();
await waitFor(async () => (await labelStroke()) !== redHex && (await labelStroke()) !== "#1e1e1e", "blue applies to an italic label");
await call("select", { ids: ["bi1"] });
await page.locator(`${SW}[aria-label="green"]`).click();
await waitFor(async () => (await strokeOf("bi1")) !== redHex, "a second color still applies after the first");
// While the text is being edited (Enter on a selected text): the buttons stay usable and keep the editor open.
await page.locator(".md-drawing:not([style*='none']) .excalidraw").first().click({ position: { x: 5, y: 700 } });
await call("select", { ids: ["bi1"] });
await page.keyboard.press("Enter");
await page.waitForSelector("textarea.excalidraw-wysiwyg");
await page.waitForSelector(`${TS}[aria-label="Bold"]:not([disabled])`, { timeout: 5000 });
await page.locator(`${TS}[aria-label="Bold"]`).click();
await waitFor(async () => (await fid("bi1")) === (await t((x) => x.fontId("Inter Italic"))), "B works while the text is being edited");
assert.ok(await page.$("textarea.excalidraw-wysiwyg"), "the editor is still open after clicking B");
// ...and a color picked now reaches the text being edited.
const beforeEdit = await strokeOf("bi1");
await page.locator(`${SW}[aria-label="purple"]`).click();
await waitFor(async () => (await strokeOf("bi1")) !== beforeEdit, "a color picked while editing bold text applies to it");
await page.keyboard.press("Escape");
// A label: the shape's text switches face and stays inside the shape.
await call("select", { ids: ["bi2"] });
await page.locator(`${TS}[aria-label="Italic"]`).click();
assert.equal(await labelFont(), await t((x) => x.fontId("Roboto Italic")), "the label of a selected shape goes italic");
const boxOk = await t((x) => {
  const els = x.api().getSceneElements();
  const label = els.find((e) => e.type === "text" && e.containerId);
  const box = els.find((e) => e.id === label.containerId);
  return label.x >= box.x && label.x + label.width <= box.x + box.width;
});
assert.ok(boxOk, "the italic label still fits inside its shape");
// No face: the buttons are disabled with a hint, not silently wrong.
await call("select", { ids: ["bi3"] });
await page.waitForSelector(`${TS}[aria-label="Bold"][disabled]`);
assert.ok(await page.locator(`${TS}[aria-label="Italic"]`).isDisabled(), "a font without italic disables I");
await page.keyboard.press(process.platform === "darwin" ? "Meta+KeyB" : "Control+KeyB");
assert.equal(await fid("bi3"), await t((x) => x.fontId("Permanent Marker")), "⌘B leaves a font without a bold face alone");
// A font with a bold face but no italic: Caveat.
await call("update_elements", { updates: [{ id: "bi3", fontFamily: "Caveat" }] });
await call("select", { ids: ["bi3"] });
await page.waitForSelector(`${TS}[aria-label="Bold"]:not([disabled])`);
assert.ok(await page.locator(`${TS}[aria-label="Italic"]`).isDisabled(), "Caveat: bold yes, italic no");
await page.screenshot({ path: path.join(shots, "bold-italic.png") });
// Back to the drawing with the embedded font: the Fonts dialog step below starts from it.
await call("activate_drawing", { drawing: foreignFile });

step("Eyedropper picks the color of text: free text and a label (the label's own color, not its shape's)");
await call("new_drawing", { title: "Pick text color" });
await call("add_elements", {
  elements: [
    { type: "text", id: "pt1", x: 300, y: 330, text: "Free text", fontFamily: "Inter Bold", fontSize: 28, strokeColor: "#e03131" },
    { type: "rectangle", id: "pt2", x: 300, y: 430, width: 220, height: 90, strokeColor: "#1971c2", backgroundColor: "#e7f5ff", label: { text: "Label", strokeColor: "#2f9e44" } },
  ],
});
const TXT_SEC = SECTION;
const txtSlotTitle = () => page.$eval(`${TXT_SEC} .md-swatch-slot`, (el) => el.title);
// Nothing selected: pin the panel so the eyedropper is reachable.
await call("select", { ids: [] });
await t((x) => x.command({ type: "togglePinPanel" }));
await page.waitForSelector(`${TXT_SEC} .md-chip-pick`);
await page.click(`${TXT_SEC} .md-chip-pick`);
const freeAt = await t((x) => x.screenCenter("text", 0));
await page.mouse.click(freeAt.x, freeAt.y);
await waitFor(async () => (await txtSlotTitle()).includes("#e03131"), "free text color picked");
await page.click(`${TXT_SEC} .md-chip-pick`);
const labelAt = await t((x) => x.screenCenter("text", 1));
await page.mouse.click(labelAt.x, labelAt.y);
await waitFor(async () => (await txtSlotTitle()).includes("#2f9e44"), "the label's own color picked (not its shape's blue or fill)");
// #2f9e44 is the basic "green" swatch: it must not also be listed as "a color of this drawing".
assert.equal(await page.locator(`${TXT_SEC} .md-drawing-palette [aria-label="#2f9e44"]`).count(), 0, "a picked color that is a built-in swatch is not repeated under 'Colors in this drawing'");
// A shape's body, away from its label, still gives the shape's color.
await page.click(`${TXT_SEC} .md-chip-pick`);
const boxAt = await t((x) => x.toScreen(310, 440));
await page.mouse.click(boxAt.x, boxAt.y);
await waitFor(async () => (await txtSlotTitle()).includes("#e7f5ff") || (await txtSlotTitle()).includes("#1971c2"), "a click on the shape (not its label) still picks the shape");
// Bold / big text, in the middle of a glyph and just outside its box, and a thick horizontal arrow.
await call("add_elements", {
  elements: [
    { type: "text", id: "pt4", x: 300, y: 560, text: "Heavy", fontFamily: "Inter Bold", fontSize: 72, strokeColor: "#c2255c" },
    { type: "text", id: "pt5", x: 300, y: 680, text: "Marker", fontFamily: "Permanent Marker", fontSize: 72, strokeColor: "#7048e8" },
    { type: "arrow", id: "pt6", x: 600, y: 600, points: [[0, 0], [260, 0]], strokeColor: "#099268", strokeWidth: 16 },
  ],
});
const pickAt = async (sceneX, sceneY, hex, what) => {
  await page.click(`${TXT_SEC} .md-chip-pick`);
  const p = await t((x, a, b) => x.toScreen(a, b), sceneX, sceneY);
  await page.mouse.click(p.x, p.y);
  await waitFor(async () => (await txtSlotTitle()).includes(hex), what);
};
const textBox = (id) => t((x, id) => { const e = x.api().getSceneElements().find((el) => el.id === id); return { x: e.x, y: e.y, w: e.width, h: e.height }; }, id);
const heavy = await textBox("pt4");
const marker = await textBox("pt5");
// Each pick follows one of a different color, so a leftover value can't satisfy the check.
await pickAt(heavy.x + heavy.w / 2, heavy.y + heavy.h / 2, "#c2255c", "bold 72px text picked in the middle");
await pickAt(marker.x + marker.w / 2, marker.y + marker.h / 2, "#7048e8", "thick marker text picked");
await pickAt(heavy.x + 2, heavy.y + heavy.h - 2, "#c2255c", "bold text picked near the corner of its box");
await pickAt(730, 600 + 6, "#099268", "the outer half of a 16px arrow picked (6 units off its path)");
await pickAt(marker.x - 3, marker.y + marker.h / 2, "#7048e8", "text picked a little outside its box (heavy glyphs overshoot)");
await pickAt(730, 600 - 6, "#099268", "the other side of the thick arrow picked");
// Cases the first round did not cover: a freehand stroke, a label on a thick-outlined shape, and empty space.
await call("raw_update", {
  elements: [
    {
      id: "pt7", type: "freedraw", x: 300, y: 820, width: 240, height: 40,
      points: [[0, 0], [60, 20], [120, 0], [180, 20], [240, 0]], pressures: [], simulatePressure: true,
      strokeColor: "#e67700", strokeWidth: 12, backgroundColor: "transparent", fillStyle: "solid", strokeStyle: "solid",
      roughness: 0, opacity: 100, angle: 0, groupIds: [], frameId: null, boundElements: null, roundness: null, seed: 7, version: 1, versionNonce: 7, isDeleted: false, locked: false, link: null, updated: 1,
    },
  ],
});
await call("add_elements", {
  elements: [
    { type: "rectangle", id: "pt8", x: 600, y: 830, width: 300, height: 120, strokeColor: "#1971c2", strokeWidth: 14, backgroundColor: "#d3f9d8", label: { text: "Thick box", strokeColor: "#ae3ec9", fontFamily: "Inter Bold", fontSize: 28 } },
  ],
});
// These shapes sit below the first screenful: scroll them into view (zoom 1).
await page.evaluate(() => window.__mydrawTest.api().updateScene({ appState: { scrollX: 0, scrollY: -700 } }));
await page.waitForTimeout(200);
// Along the pen stroke (a segment from (0,0) to (60,20): its midpoint is (30,10)) and 5 units off it.
await pickAt(330, 830, "#e67700", "freehand stroke picked on its path");
await pickAt(330, 830 + 5, "#e67700", "freehand stroke picked 5 units off its path (stroke is 12 wide)");
// The label of a thick-outlined, filled shape gives the LABEL's color; the body gives the fill; the thick edge gives the outline or fill.
const thickLabel = await t((x) => { const e = x.api().getSceneElements().find((el) => el.type === "text" && el.containerId === "pt8"); return { x: e.x, y: e.y, w: e.width, h: e.height }; });
await pickAt(thickLabel.x + thickLabel.w / 2, thickLabel.y + thickLabel.h / 2, "#ae3ec9", "the label of a thick-outlined shape gives the label's own color");
await pickAt(610, 840, "#d3f9d8", "the filled body of a thick-outlined shape gives its fill, not the label's color");
// Empty space far from any letter: nothing is picked and the user is told.
await page.click(`${TXT_SEC} .md-chip-pick`);
const farAt = await t((x) => x.toScreen(900, 1080));
const slotBefore = await txtSlotTitle();
await page.mouse.click(farAt.x, farAt.y);
await page.waitForSelector(".md-toast.error", { timeout: 5000 });
assert.ok((await page.textContent(".md-toast.error")).includes("Nothing there"), "empty canvas says 'Nothing there'");
assert.equal(await txtSlotTitle(), slotBefore, "an empty click leaves the custom swatch alone");
// A wide text box with the letters at its left: the empty right part of the box. Picked or not, it must not crash.
await call("add_elements", { elements: [{ type: "text", id: "pt9", x: 300, y: 1000, text: "A\\nBBBBBBBBBBBBBBBBBBBB", fontFamily: "Inter Bold", fontSize: 40, strokeColor: "#0c8599" }] });
const wide = await textBox("pt9");
await page.click(`${TXT_SEC} .md-chip-pick`);
const gap = await t((x, a, b) => x.toScreen(a, b), wide.x + wide.w - 4, wide.y + 10);
await page.mouse.click(gap.x, gap.y);
await waitFor(async () => (await txtSlotTitle()).includes("#0c8599") || !!(await page.$(".md-toast.error")), "a click in a text box's empty corner either picks the text or says Nothing there");
// Thick, sketchy, hollow shape at a high zoom in dark mode: picking its outline must still hit.
await page.evaluate(() => window.mydraw.updateSettings({ theme: "dark" }));
await call("add_elements", {
  elements: [{ type: "rectangle", id: "pt3", x: 600, y: 330, width: 240, height: 140, strokeColor: "#0b2e6f", strokeWidth: 8, roughness: 1 }],
});
// Zoom 2.5 with the shape in the middle of the view (scroll = viewport centre in scene units).
await page.evaluate(() => {
  const api = window.__mydrawTest.api();
  const st = api.getAppState();
  const zoom = 2.5;
  api.updateScene({ appState: { zoom: { value: zoom }, scrollX: st.width / 2 / zoom - 720, scrollY: st.height / 2 / zoom - 400 } });
});
await page.waitForTimeout(300);
await call("select", { ids: [] });
await page.click(`${TXT_SEC} .md-chip-pick`);
// The box's left edge is x=600; the 8-unit stroke covers 596..604, so x=598 is on its outer half
// (outside the box). Only a hit test that counts the whole stroke finds it.
const thickAt = await t((x) => x.toScreen(598, 400));
await page.mouse.click(thickAt.x, thickAt.y);
await waitFor(async () => (await txtSlotTitle()).includes("#0b2e6f"), "outer half of a thick sketchy outline picked in dark mode at zoom 2.5");
await page.evaluate(() => {
  window.__mydrawTest.api().updateScene({ appState: { zoom: { value: 1 } } });
  return window.mydraw.updateSettings({ theme: "light" });
});
await t((x) => x.command({ type: "togglePinPanel" }));
await call("activate_drawing", { drawing: foreignFile });

step("Fonts dialog: Fun / Professional / Mono previews, download from the catalog, remove, keep a drawing's font");
await t((x) => x.command({ type: "fonts" }));
await page.waitForSelector(".md-fonts");
// The open drawing carries "Caveat Elsewhere": the dialog starts on its tab and can install it.
assert.equal(await page.getAttribute('.md-fonts-tab[aria-selected="true"]', "data-tab"), "drawing");
await page.click('.md-font-row[data-typeface="Caveat"][data-source="embedded"] .md-font-keep');
const fontStore = path.join(userData, "fonts", "fonts.json");
await waitFor(() => fs.existsSync(fontStore) && JSON.parse(fs.readFileSync(fontStore, "utf8")).faces.some((f) => f.family === "Caveat Elsewhere"), "embedded font installed");
await page.waitForSelector('.md-fonts-tab[data-tab="drawing"]', { state: "detached" });
await page.click('.md-fonts-tab[data-tab="fun"]');
const funRows = await page.$$eval(".md-font-row", (els) => els.map((e) => e.dataset.typeface));
for (const name of ["Caveat", "Kalam", "Permanent Marker", "Bangers", "Comic Neue"]) assert.ok(funRows.includes(name), `Fun tab lists ${name}`);
await page.click('.md-fonts-tab[data-tab="professional"]');
const proRows = await page.$$eval(".md-font-row", (els) => els.map((e) => e.dataset.typeface));
for (const name of ["Inter", "Roboto", "Merriweather", "Montserrat"]) assert.ok(proRows.includes(name), `Professional tab lists ${name}`);
assert.ok(!proRows.includes("Caveat"), "fun fonts are not under Professional");
await page.screenshot({ path: path.join(shots, "fonts-dialog.png") });
// Catalog: icons are filtered out; install downloads into <userData>/fonts and registers at once.
await page.click('.md-fonts-tab[data-tab="catalog"]');
await page.waitForSelector('.md-font-row[data-catalog="smoke-display"]');
assert.equal(await page.$('.md-font-row[data-catalog="smoke-icons"]'), null, "icon fonts are not offered");
await page.fill(".md-fonts-search", "smoke");
await page.click('.md-font-row[data-catalog="smoke-display"] .md-font-install');
await waitFor(async () => (await t((x) => x.fontId("Smoke Display"))) !== null, "catalog font registered");
const store = JSON.parse(fs.readFileSync(fontStore, "utf8"));
const smokeFace = store.faces.find((f) => f.family === "Smoke Display");
assert.equal(smokeFace.category, "fun", "display fonts count as fun");
assert.equal(smokeFace.files.length, 2, "latin + latin-ext downloaded");
assert.ok((await call("list_fonts")).fonts.some((f) => f.name === "Smoke Display" && f.category === "fun"), "list_fonts has the download");
await call("add_elements", { elements: [{ type: "text", id: "fz9", x: 300, y: 600, text: "Downloaded", fontFamily: "Smoke Display" }] });
await page.waitForFunction(() => document.fonts.check("16px Smoke Display", "abc"), null, { timeout: 10000 });
// Remove (two steps): store entry and files go; drawings keep their own copy.
await page.click('.md-fonts-tab[data-tab="fun"]');
await page.click('.md-font-row[data-typeface="Smoke Display"][data-source="catalog"] .md-font-remove');
await page.click('.md-font-row[data-typeface="Smoke Display"] .md-pack-confirm .danger');
await waitFor(() => !JSON.parse(fs.readFileSync(fontStore, "utf8")).faces.some((f) => f.family === "Smoke Display"), "font removed");
for (const f of smokeFace.files) assert.ok(!fs.existsSync(path.join(userData, "fonts", f.url.split("/").pop())), "font file deleted");
await page.keyboard.press("Escape");
await page.waitForSelector(".md-fonts", { state: "detached" });

step("Font size slider: free text and labels, any size, shapes grow, one undo step, default for the next text");
const textEl = (id) =>
  page.evaluate((id) => {
    const els = window.__mydrawTest.api().getSceneElements();
    const e = els.find((x) => x.type === "text" && (x.id === id || x.containerId === id));
    return e && { fontSize: e.fontSize, x: e.x, y: e.y, width: e.width, height: e.height, text: e.text, originalText: e.originalText };
  }, id);
const selectOnly = (id) => page.evaluate((id) => window.__mydrawTest.api().updateScene({ appState: { selectedElementIds: { [id]: true } } }), id);
const refocusCanvas = () => page.evaluate(() => document.querySelector(".md-drawing:not([style*='none']) .excalidraw-container")?.focus());
await selectOnly("fz1");
const free0 = await textEl("fz1");
// The sliders button sits on the same line as S / M / L / XL (never wraps onto a second line).
await page.waitForSelector(`${COL} .md-ft-btn[data-ft-kind="fontSize"]`);
const fsRow = await page.evaluate(() => {
  const btn = document.querySelector('.md-drawing:not([style*="none"]) .md-ft-btn[data-ft-kind="fontSize"]');
  const list = btn.closest(".buttonList");
  const items = [...list.querySelectorAll("label, .md-ft-btn")].map((e) => e.getBoundingClientRect());
  return { count: items.length, tops: [...new Set(items.map((r) => Math.round(r.top)))], inside: items.every((r) => r.right <= list.getBoundingClientRect().right + 1) };
});
assert.equal(fsRow.count, 5, "four size buttons plus the sliders button");
assert.equal(fsRow.tops.length, 1, `font size row stays on one line (tops ${fsRow.tops})`);
assert.ok(fsRow.inside, "and fits inside the panel");
await ftOpen("fontSize");
await page.fill(".md-ft-pop .md-ft-num", "48");
await page.press(".md-ft-pop .md-ft-num", "Enter");
await waitFor(async () => (await textEl("fz1")).fontSize === 48, "free text 48 px from the number box");
const free1 = await textEl("fz1");
assert.ok(free1.width > free0.width && free1.height > free0.height, "the text box grew with its size");
assert.equal(free1.x, free0.x, "left-aligned text keeps its left edge");
assert.ok(Math.abs(free1.y - (free0.y + (free0.height - free1.height) / 2)) < 0.01, "text grows around its middle, like Excalidraw's own buttons");
await waitFor(async () => (await page.locator(`${COL} .md-ft-btn[data-ft-kind="fontSize"].active`).count()) === 1, "48 is not a preset: the button is lit");
await page.keyboard.press("Escape");
// A shape selected: its label follows and the shape grows to fit.
await selectOnly("fz2");
const box0 = await page.evaluate(() => window.__mydrawTest.api().getSceneElements().find((x) => x.id === "fz2"));
const label0 = await textEl("fz2");
await ftOpen("fontSize");
await page.fill(".md-ft-pop .md-ft-num", "64");
await page.press(".md-ft-pop .md-ft-num", "Enter");
await waitFor(async () => (await textEl("fz2")).fontSize === 64, "label 64 px");
const box1 = await page.evaluate(() => window.__mydrawTest.api().getSceneElements().find((x) => x.id === "fz2"));
// The label wraps inside the shape's width (as with Excalidraw's own buttons), so the height grows.
assert.ok(box1.height > box0.height && box1.width >= box0.width, `the shape grew to fit its label ${JSON.stringify([box0.width, box0.height, box1.width, box1.height])}`);
await page.keyboard.press("Escape");
await refocusCanvas();
await page.keyboard.press("ControlOrMeta+Z");
await waitFor(async () => (await textEl("fz2")).fontSize === label0.fontSize, "one undo restores the label size");
assert.equal((await page.evaluate(() => window.__mydrawTest.api().getSceneElements().find((x) => x.id === "fz2"))).width, box0.width, "and the shape size");
// Keyboard on the slider: a drag is a single undo step; Esc during it would revert.
await selectOnly("fz1");
await ftOpen("fontSize");
await page.focus(".md-ft-pop .md-ft-range");
await page.keyboard.press("End");
await waitFor(async () => (await textEl("fz1")).fontSize === 300, "slider reaches 300 px");
await page.keyboard.press("Escape");
await refocusCanvas();
await page.keyboard.press("ControlOrMeta+Z");
await waitFor(async () => (await textEl("fz1")).fontSize === 48, "slider change is one undo step");
// Nothing selected, text tool: sets the size of the next text, existing text untouched.
await page.evaluate(() => window.__mydrawTest.api().updateScene({ appState: { selectedElementIds: {} } }));
await t((x) => x.api().setActiveTool({ type: "text" }));
await ftOpen("fontSize");
await page.fill(".md-ft-pop .md-ft-num", "33");
await page.press(".md-ft-pop .md-ft-num", "Enter");
await waitFor(async () => (await t((x) => x.api().getAppState().currentItemFontSize)) === 33, "default size 33 for new text");
assert.equal((await textEl("fz1")).fontSize, 48, "existing text untouched");
await page.keyboard.press("Escape");
await t((x) => x.api().setActiveTool({ type: "selection" }));
await t((x) => x.api().updateScene({ appState: { currentItemFontSize: 20 } }));
// A label is re-fitted from what was typed, never from its current wrapping (old line breaks must not stick).
await call("add_elements", {
  elements: [
    { type: "ellipse", id: "wrapE", x: 300, y: 900, width: 110, height: 70, label: "Customers (Web)" },
    { type: "rectangle", id: "wrapR", x: 300, y: 1000, width: 600, height: 80, label: "Alpha Beta Gamma" },
  ],
});
assert.match((await textEl("wrapE")).text, /\n/, "the narrow ellipse wraps its label");
await call("update_elements", { updates: [{ id: "wrapE", width: 480, height: 120 }] });
const wrapE = await textEl("wrapE");
assert.equal(wrapE.originalText, "Customers (Web)", "what was typed is kept");
assert.doesNotMatch(wrapE.text, /\n/, "widening the shape un-wraps the label (resize)");
assert.doesNotMatch((await textEl("wrapR")).text, /\n/, "one line at 20 px");
await selectOnly("wrapR");
await ftOpen("fontSize");
await page.fill(".md-ft-pop .md-ft-num", "72");
await page.press(".md-ft-pop .md-ft-num", "Enter");
await waitFor(async () => (await textEl("wrapR")).fontSize === 72, "label 72 px");
assert.match((await textEl("wrapR")).text, /\n/, "a big label wraps inside its shape");
await page.keyboard.press("Escape");
await selectOnly("wrapR");
await ftOpen("fontSize");
await page.fill(".md-ft-pop .md-ft-num", "20");
await page.press(".md-ft-pop .md-ft-num", "Enter");
await waitFor(async () => (await textEl("wrapR")).fontSize === 20, "label back to 20 px");
const wrapR = await textEl("wrapR");
assert.equal(wrapR.originalText, "Alpha Beta Gamma", "what was typed is kept");
assert.doesNotMatch(wrapR.text, /\n/, "shrinking the font un-wraps the label (font size)");
await page.keyboard.press("Escape");
await page.evaluate(() => window.__mydrawTest.api().updateScene({ appState: { selectedElementIds: {} } }));

step("Label › (context menu): middle, start and end labels of an arrow, a line's label; font size slider while editing a label keeps working");
{
  await call("add_elements", {
    elements: [
      { type: "arrow", id: "elA", x: 1400, y: 300, points: [[0, 0], [300, 0]] },
      { type: "line", id: "elL", x: 1400, y: 500, points: [[0, 0], [300, 100]] },
    ],
  });
  const s2v = (x, y) => page.evaluate(([x, y]) => { const s = window.__mydrawTest.api().getAppState(); return { x: (x + s.scrollX) * s.zoom.value + s.offsetLeft, y: (y + s.scrollY) * s.zoom.value + s.offsetTop }; }, [x, y]);
  await call("zoom_to_fit", { ids: ["elA", "elL"] });
  await sleep(800); // the zoom animates: read positions once it is done
  const typeLabel = async (sx, sy, typed, menuLabel, item = ".md-ctx-editlabel") => {
    const p = await s2v(sx, sy);
    await page.mouse.click(p.x, p.y);
    await sleep(400); // not a double-click
    await page.mouse.click(p.x, p.y, { button: "right" });
    if (process.env.SMOKE_DEBUG) {
      await page.screenshot({ path: path.join(shots, "editlabel-debug.png") });
      console.log("[editlabel]", p, await page.evaluate(() => ({ sel: Object.keys(window.__mydrawTest.api().getAppState().selectedElementIds), menu: [...document.querySelectorAll(".context-menu li")].map((l) => l.textContent.trim()).slice(0, 30) })));
    }
    assert.equal((await page.textContent('.context-menu li[data-testid="toggleLinearEditor"] .context-menu-item__label')).trim(), "Edit points", "Excalidraw's Edit arrow / Edit line reads Edit points");
    await page.hover(".context-menu .md-ctx-labelsub");
    await page.waitForSelector(`.context-menu .md-ctx-labelsub ${item}`, { state: "visible" });
    assert.equal((await page.textContent(`.context-menu ${item}`)).trim(), menuLabel);
    await page.click(`.context-menu ${item}`);
    await page.waitForSelector("textarea.excalidraw-wysiwyg", { timeout: 5000 });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(typed);
  };
  await typeLabel(1480, 300, "calls", "Add label");
  // Font size while the label is being edited: the first drag works and the window stays open.
  await ftOpen("fontSize");
  const r = await page.locator(".md-ft-pop .md-ft-range").boundingBox();
  await page.mouse.move(r.x + r.width * 0.2, r.y + r.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(r.x + r.width * (0.2 + i * 0.06), r.y + r.height / 2);
  await page.mouse.up();
  assert.equal(await page.locator(".md-ft-pop").count(), 1, "the font size window stays open");
  const big = await page.evaluate(() => window.__mydrawTest.api().getSceneElements().find((e) => e.type === "text" && e.containerId === "elA"));
  assert.equal(big?.text, "calls", "the edit was kept");
  assert.ok(big.fontSize > 40, `the label grew on the first drag (${big?.fontSize})`);
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__mydrawTest.api().updateScene({ appState: { selectedElementIds: {} } }));
  await typeLabel(1475, 525, "fibre", "Add label");
  await page.keyboard.press("Escape");
  const lineLabel = await page.evaluate(() => {
    const els = window.__mydrawTest.api().getSceneElements();
    const t = els.find((e) => e.type === "text" && e.customData?.mydrawLineLabelOf === "elL");
    return t && { text: t.text, grouped: t.groupIds.length > 0 && els.find((e) => e.id === "elL").groupIds[0] === t.groupIds[0] };
  });
  assert.deepEqual(lineLabel, { text: "fibre", grouped: true }, "a line gets a label grouped with it");
  // Start and end labels of the arrow (shared/endLabels.ts), typed straight away.
  await page.evaluate(() => window.__mydrawTest.api().updateScene({ appState: { selectedElementIds: {} } }));
  await typeLabel(1640, 300, "eth0", "Add start label", ".md-ctx-startlabel");
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__mydrawTest.api().updateScene({ appState: { selectedElementIds: {} } }));
  await typeLabel(1640, 300, "1..*", "Add end label", ".md-ctx-endlabel");
  await page.keyboard.press("Escape");
  const ends = await page.evaluate(() =>
    Object.fromEntries(window.__mydrawTest.api().getSceneElements().filter((e) => e.customData?.mydrawEndLabelOf?.arrow === "elA").map((e) => [e.customData.mydrawEndLabelOf.end, e.text])),
  );
  assert.deepEqual(ends, { start: "eth0", end: "1..*" }, "start and end labels typed from the menu");
  const again = await s2v(1600, 300);
  await page.evaluate(() => window.__mydrawTest.api().updateScene({ appState: { selectedElementIds: {} } }));
  await page.mouse.click(again.x, again.y);
  await sleep(400);
  await page.mouse.click(again.x, again.y, { button: "right" });
  await page.hover(".context-menu .md-ctx-labelsub");
  await page.waitForSelector(".context-menu .md-ctx-editlabel", { state: "visible" });
  assert.deepEqual(
    await page.evaluate(() => [".md-ctx-editlabel", ".md-ctx-startlabel", ".md-ctx-endlabel"].map((c) => document.querySelector(`.context-menu ${c}`)?.textContent.trim())),
    ["Edit label", "Edit start label", "Edit end label"],
    "an arrow with all three labels: Edit …",
  );
  await page.keyboard.press("Escape");
  await call("delete_elements", { ids: ["elA", "elL"] });
}

step("Arrow labels stay on their arrows (nested zones, zone-to-zone arrows); a detached label is put back; stale builds are reported");
await call("new_drawing", { title: "Label check" });
const labelBuild = await call("build_diagram", {
  direction: "right",
  zones: [
    { id: "lzA", label: "Zone A" },
    { id: "lzC", label: "Cluster" },
    { id: "lzP", label: "Part 1", parent: "lzC" },
    { id: "lzQ", label: "Part 2", parent: "lzC" },
    { id: "lzD", label: "Data" },
  ],
  nodes: [
    { id: "ln1", zone: "lzA" },
    { id: "ln2", zone: "lzA" },
    { id: "ln3", zone: "lzP" },
    { id: "ln4", zone: "lzQ" },
    { id: "ln5", zone: "lzD" },
    { id: "lnOut", label: "Out", shape: "ellipse" },
  ],
  edges: [
    { from: "ln1", to: "ln2", label: "in zone" },
    { from: "ln2", to: "lzC", label: "node to zone" },
    { from: "lzA", to: "lzD", label: "zone to zone" },
    { from: "lzP", to: "lzD", label: "nested out" },
    { from: "lzC", to: "lzA", label: "back" },
    { from: "ln3", to: "ln4", label: "across" },
    { from: "lnOut", to: "ln1", label: "outside in" },
    { from: "ln5", to: "lnOut", label: "long way" },
  ],
});
// Distance from each arrow's label centre to the arrow itself (labels sit on a free stretch of their arrow).
const labelOffsets = () =>
  page.evaluate(() => {
    const els = window.__mydrawTest.api().getSceneElements();
    const dist = (p, a, b) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    };
    return els
      .filter((a) => a.type === "arrow")
      .map((a) => {
        const t = els.find((e) => e.type === "text" && e.containerId === a.id);
        if (!t) return null;
        const pts = a.points.map(([x, y]) => ({ x: a.x + x, y: a.y + y }));
        const c = { x: t.x + t.width / 2, y: t.y + t.height / 2 };
        let off = Infinity;
        for (let i = 1; i < pts.length; i++) off = Math.min(off, dist(c, pts[i - 1], pts[i]));
        // on the arrow, or beside a vertical stretch of it (half the label's width plus a gap)
        return { id: a.id, label: t.text, off, ok: off <= t.width / 2 + 20 };
      })
      .filter(Boolean);
  });
// build_diagram reports how clean the layout is.
assert.equal(typeof labelBuild.quality.score, "number", "quality score reported");
for (const k of ["arrowsOnTopOfEachOther", "arrowsThroughNodes", "labelsColliding", "crossings", "layout"]) assert.ok(k in labelBuild.quality, `quality.${k}`);
assert.equal(labelBuild.quality.labelsColliding, 0, "the chosen layout has no colliding labels");
assert.equal(labelBuild.quality.arrowsThroughNodes, 0, "and no arrow through a node");
const qLint = await call("lint_diagram", { rules: ["edge-overlap", "label-collision", "edge-through-node"] });
assert.equal(qLint.summary["label-collision"], 0, "lint agrees: no label collisions after build_diagram");
assert.equal(qLint.summary["edge-through-node"], 0, "lint agrees: no arrow through a node");
let offsets = await labelOffsets();
assert.equal(offsets.length, 8, "every labelled arrow has its label");
for (const o of offsets) assert.ok(o.ok, `label "${o.label}" sits on (or beside) its arrow (off by ${Math.round(o.off)} px)`);
// Simulate the defect (a label far from its arrow); the next agent change to that arrow puts it back.
const victim = offsets[2];
await page.evaluate((id) => {
  const api = window.__mydrawTest.api();
  const label = api.getSceneElements().find((e) => e.type === "text" && e.containerId === id);
  api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => (e.id === label.id ? { ...e, x: -5000, y: -5000, version: e.version + 1 } : e)) });
}, victim.id);
assert.ok((await labelOffsets()).find((o) => o.id === victim.id).off > 1000, "label displaced for the test");
await call("update_elements", { updates: [{ id: victim.id, strokeColor: "#c2255c" }] });
offsets = await labelOffsets();
assert.ok(offsets.find((o) => o.id === victim.id).ok, "the safety net put the detached label back on its arrow");
// lint_diagram finds a label dropped on a node and fixes it (one undo step).
const dropVictim = offsets[3];
await page.evaluate((id) => {
  const api = window.__mydrawTest.api();
  const els = api.getSceneElements();
  const label = els.find((e) => e.type === "text" && e.containerId === id);
  const node = els.find((e) => e.id === "ln1");
  api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => (e.id === label.id ? { ...e, x: node.x + 5, y: node.y + 5, version: e.version + 1 } : e)) });
}, dropVictim.id);
const foundLabels = await call("lint_diagram", { rules: ["label-collision"] });
assert.ok(foundLabels.issues.some((i) => i.id === dropVictim.id && i.rule === "label-collision"), "lint finds the label sitting on a node");
const fixedLabelLint = await call("lint_diagram", { rules: ["label-collision"], fix: true });
assert.ok(fixedLabelLint.fixed >= 1, "fix:true moves the label");
assert.ok((await labelOffsets()).find((o) => o.id === dropVictim.id).ok, "the label is back on its arrow");
assert.equal((await call("lint_diagram", { rules: ["label-collision"] })).summary["label-collision"], 0, "and nothing collides now");
step("Generated diagrams: professional and sketch looks, drawn shapes, emphasis, subtitles, arrow weights / heads / kinds");
const looksSpec = (look) => ({
  look,
  title: "Looks",
  subtitle: "smoke test",
  legend: true,
  kinds: { Main: { weight: "primary", color: "#1971c2" }, Mgmt: { weight: "secondary", style: "dashed", head: "dot" } },
  nodes: [
    { id: `${look}-users`, shape: "actor", label: "Users" },
    { id: `${look}-api`, label: "API", emphasis: "primary", subtitle: "10.0.0.1" },
    { id: `${look}-db`, shape: "cylinder", label: "Orders DB", subtitle: "pg 16" },
    { id: `${look}-q`, shape: "queue", label: "Events" },
    { id: `${look}-old`, shape: "ellipse", label: "Legacy", emphasis: "muted" },
  ],
  edges: [
    { id: `${look}-e1`, from: `${look}-users`, to: `${look}-api`, kind: "Main", label: "HTTPS" },
    { id: `${look}-e2`, from: `${look}-api`, to: `${look}-db`, kind: "Main" },
    { id: `${look}-e3`, from: `${look}-api`, to: `${look}-q`, head: "triangle_outline" },
    { id: `${look}-e4`, from: `${look}-old`, to: `${look}-api`, kind: "Mgmt" },
  ],
});
const lookScene = (look) =>
  page.evaluate((look) => {
    const els = window.__mydrawTest.api().getSceneElements();
    const at = (id) => els.findIndex((e) => e.id === id);
    const by = (id) => els.find((e) => e.id === id);
    const labelOf = (id) => els.find((e) => e.type === "text" && e.containerId === id);
    const db = by(`${look}-db`);
    const dbImage = els.find((e) => e.type === "image" && e.groupIds[0] === db.groupIds[0]);
    const pick = (e) => e && { strokeWidth: e.strokeWidth, opacity: e.opacity, strokeStyle: e.strokeStyle, strokeColor: e.strokeColor, startArrowhead: e.startArrowhead, endArrowhead: e.endArrowhead, roughness: e.roughness };
    const title = els.find((e) => e.type === "text" && e.text === "Looks");
    const sub = els.find((e) => e.type === "text" && e.text === "smoke test");
    const apiSub = els.find((e) => e.customData?.mydrawSubtitleOf === `${look}-api`);
    return {
      titleFont: title?.fontFamily,
      subColor: sub?.strokeColor,
      api: pick(by(`${look}-api`)),
      apiLabelFont: labelOf(`${look}-api`)?.fontFamily,
      apiSubText: apiSub?.text,
      apiSubGrouped: !!apiSub && apiSub.groupIds[0] === by(`${look}-api`).groupIds[0],
      old: pick(by(`${look}-old`)),
      dbShape: db.customData?.mydrawShape,
      dbLabel: labelOf(`${look}-db`)?.text,
      dbLabelAboveImage: !!dbImage && at(dbImage.id) < at(labelOf(`${look}-db`).id),
      users: by(`${look}-users`).customData?.mydrawShape,
      e1: pick(by(`${look}-e1`)),
      e3: pick(by(`${look}-e3`)),
      e4: pick(by(`${look}-e4`)),
    };
  }, look);
const fontIdOf = (name) => t((x, n) => x.fontId(n), name);

await call("new_drawing", { title: "Professional look" });
const pro = await call("build_diagram", looksSpec("professional"));
assert.ok(pro.legend, "legend drawn");
let L = await lookScene("professional");
assert.equal(L.titleFont, await fontIdOf("Montserrat Bold"), "professional title in Montserrat Bold");
// Grey, darkened to a palette grey that reads on the canvas (WCAG 4.5:1).
assert.ok(/^#[0-9a-f]{6}$/.test(L.subColor) && L.subColor !== "#1e1e1e" && parseInt(L.subColor.slice(1, 3), 16) < 0x80, `diagram subtitle in a readable grey (${L.subColor})`);
assert.equal(L.apiLabelFont, await fontIdOf("Inter Bold"), "a primary node's label is bold");
assert.equal(L.api.strokeWidth, 3, "a primary node has a thick border");
assert.equal(L.api.roughness, 0, "professional lines are crisp");
assert.equal(L.apiSubText, "10.0.0.1", "node subtitle drawn");
assert.ok(L.apiSubGrouped, "the subtitle moves with its node");
assert.equal(L.old.opacity, 70, "a muted node is faded");
assert.equal(L.old.strokeColor, "#868e96", "and grey");
assert.equal(L.dbShape, "cylinder", "a drawn database shape");
assert.equal(L.dbLabel, "Orders DB", "with its label inside");
assert.ok(L.dbLabelAboveImage, "the label is drawn above the shape image");
assert.equal(L.users, "actor", "a person shape");
assert.equal(L.e1.strokeWidth, 3, "a primary kind draws thick arrows");
assert.equal(L.e1.strokeColor, "#1971c2", "in the kind's colour");
assert.equal(L.e3.endArrowhead, "triangle_outline", "an arrowhead by name");
assert.deepEqual([L.e4.strokeWidth, L.e4.opacity, L.e4.strokeStyle, L.e4.endArrowhead], [1.25, 70, "dashed", "dot"], "a secondary kind: thin, faded, dashed, dot head");
const proScene = await call("get_scene", { ids: ["professional-db"] });
assert.equal(proScene.elements[0].type, "shape-node", "get_scene reports a shape node");
assert.equal(proScene.elements[0].subtitle, "pg 16", "with its subtitle");
assert.equal((await call("lint_diagram", { rules: ["label-collision", "edge-through-node", "overlap"] })).issues.length, 0, "the generated diagram lints clean");

await call("new_drawing", { title: "Sketch look" });
await call("build_diagram", looksSpec("sketch"));
L = await lookScene("sketch");
assert.equal(L.titleFont, await fontIdOf("Permanent Marker"), "sketch title in Permanent Marker");
assert.equal(L.apiLabelFont, await fontIdOf("Kalam Bold"), "sketch labels in Kalam");
assert.equal(L.api.roughness, 1, "sketch lines are rough");
assert.equal(L.e1.strokeWidth, 3.5, "sketch arrows are a bit heavier");

// The app records the build it started with; the MCP server warns when disk has a newer one.
const { buildId } = await import("../shared/buildId.ts");
const ctl = JSON.parse(fs.readFileSync(controlFile, "utf8"));
assert.equal(ctl.appPath, root, "control.json says where the app runs from");
assert.equal(ctl.build, buildId(root), "control.json carries the build the app started with");
const warns = async () => (await callRaw("list_drawings")).content.filter((c) => /^WARNING/.test(c.text)).map((c) => c.text);
assert.deepEqual(await warns(), [], "no warning while the app matches the build on disk");
const preload = path.join(root, "app/dist/preload.cjs");
const preloadOrig = fs.readFileSync(preload);
try {
  fs.appendFileSync(preload, "\n// smoke: simulate a newer build\n");
  const stale = await warns();
  assert.equal(stale.length, 1, "a rebuilt checkout makes list_drawings warn");
  assert.match(stale[0], /restart the app/, "and says to restart the app");
} finally {
  fs.writeFileSync(preload, preloadOrig);
}
assert.deepEqual(await warns(), [], "the warning goes away when the build matches again");

await client.close();

app.process().kill("SIGKILL");

// ---------- mydraw CLI (headless; the app is closed now) ----------
step("CLI: export and convert with the app closed");
// Async with a hard timeout that kills the whole process tree (Electron included) and shows what
// the command printed: a hung export fails the step instead of the whole CI job.
const cli = (...args) =>
  new Promise((resolve, reject) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [path.join(root, "bin", "mydraw.mjs"), ...args], {
      cwd: work,
      env: { ...process.env, ...(process.env.SMOKE_DEBUG ? { MYDRAW_CLI_DEBUG: "1" } : {}) },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => {
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      else child.kill("SIGKILL");
      reject(new Error(`mydraw ${args.join(" ")} did not finish in 120 s\nstdout: ${out}\nstderr: ${err}`));
    }, 120000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (process.env.SMOKE_DEBUG) console.log(`  cli ${args[0]} ${args.slice(-1)} -> ${code} in ${Date.now() - t0} ms`);
      // Don't wait for pipes a helper process may keep open.
      setTimeout(() => resolve({ code, out, err }), 200);
    });
  });
const help = await cli("help");
assert.equal(help.code, 0);
assert.ok(help.out.includes("mydraw export"), "CLI help");
assert.equal((await cli("export")).code, 2, "usage error exit code");

const cliJpg = path.join(work, "cli-prod.jpg");
let r = await cli("export", exportsFrozen, "--format", "jpg", "--scale", "2", "--frame", "Prod", "-o", cliJpg);
assert.equal(r.code, 0, r.err);
assert.deepEqual([...fs.readFileSync(cliJpg).subarray(0, 3)], [0xff, 0xd8, 0xff], "CLI JPG magic");
r = await cli("export", exportsFrozen, "--frame", "Nope", "-o", path.join(work, "nope.png"));
assert.equal(r.code, 1);
assert.ok(/no frame "Nope"/.test(r.err), r.err);

r = await cli("export", exportsFrozen, "--scope", "frames", "--format", "pdf", "--page", "a4", "-o", path.join(work, "cli.pdf"));
assert.equal(r.code, 0, r.err);
assert.ok(r.out.includes("2 pages"));
assert.equal(pdfPages(path.join(work, "cli.pdf")), 2, "CLI PDF, one page per frame");
r = await cli("export", exportsFrozen, "--scope", "frames", "-f", "pptx", "-o", path.join(work, "cli.pptx"), "--slides", "4:3", "--dark");
assert.equal(r.code, 0, r.err);
assert.equal(zipSlides(path.join(work, "cli.pptx")), 2, "CLI PPTX slides");
r = await cli("export", exportsFrozen, "--scope", "frames", "-o", path.join(work, "cli-frames"), "--format", "webp", "--no-background");
assert.equal(r.code, 0, r.err);
assert.deepEqual(fs.readdirSync(path.join(work, "cli-frames")).sort(), ["Prod.webp", "Staging.webp"]);
r = await cli("export", exportsFrozen, "-f", "csv");
assert.equal(r.code, 0, r.err);
assert.ok(fs.readFileSync(path.join(frozenDir, "exports-test.csv"), "utf8").startsWith("name,kind,type,zone"), "CLI default output next to the input");

// Document (item 16): <name>.md + the <name>.svg it links.
r = await cli("export", exportsFrozen, "--format", "doc", "-o", path.join(work, "cli-doc.md"));
assert.equal(r.code, 0, r.err);
const cliDoc = fs.readFileSync(path.join(work, "cli-doc.md"), "utf8");
assert.ok(cliDoc.startsWith("# exports-test\n") && cliDoc.includes("](cli-doc.svg)") && cliDoc.includes("## Nodes"), "CLI document");
assert.ok(fs.readFileSync(path.join(work, "cli-doc.svg"), "utf8").includes("<svg"), "CLI document picture");
assert.equal((await cli("export", exportsFrozen, "--format", "doc", "--scope", "frames")).code, 2, "doc is one document");

// draw.io -> excalidraw keeps the node labels (and the properties).
const labelsOf = (file) => {
  const els = JSON.parse(fs.readFileSync(file, "utf8")).elements.filter((e) => !e.isDeleted);
  const byId = new Map(els.map((e) => [e.id, e]));
  return els
    .filter((e) => e.type === "text" && e.containerId && ["rectangle", "ellipse", "diamond"].includes(byId.get(e.containerId)?.type))
    .map((e) => e.text)
    .sort();
};
const converted = path.join(work, "converted.excalidraw");
r = await cli("convert", drawioFile, "--to", "excalidraw", "-o", converted);
assert.equal(r.code, 0, r.err);
assert.deepEqual(labelsOf(converted), labelsOf(exportsFrozen), "draw.io round trip keeps the node labels");
assert.ok(labelsOf(converted).includes("Web | 1"));
const convEls = JSON.parse(fs.readFileSync(converted, "utf8")).elements;
assert.ok(convEls.some((e) => e.customData?.ip === "10.0.0.5"), "properties survive the round trip");
assert.ok(convEls.filter((e) => e.customData?.mydrawZone).length === 2, "zones survive the round trip");
assert.ok(convEls.filter((e) => e.type === "arrow" && e.startBinding && e.endBinding).length >= 2, "bound edges survive");
r = await cli("convert", drawioFile, "--to", "drawio");
assert.equal(r.code, 1);
assert.ok(/refusing to overwrite/.test(r.err), "never overwrites the input");

const fontPdf = path.join(work, "foreign-font.pdf");
r = await cli("export", path.join(work, "foreign-font-frozen.excalidraw"), "-o", fontPdf);
assert.equal(r.code, 0, r.err);
assert.ok(fs.readFileSync(fontPdf).toString("latin1").includes("Caveat-Regular"), "CLI PDF embeds the drawing's own font");

assert.deepEqual(errors, [], "no uncaught page errors");
fontServer.close();
console.log(`\nAll smoke checks passed. Screenshots in ${shots}`);
// Leftover handles (Electron helper processes holding the app's pipes on Windows, keep-alive
// sockets) would keep Node running after a pass: end now.
process.exit(0);
