// End-to-end check of the Windows installer (after `npm run package:win`; run by
// `npm run verify-package` on Windows, i.e. in .github/workflows/windows.yml). It INSTALLS mydraw
// for the current user (%LOCALAPPDATA%\Programs\mydraw): meant for a throwaway CI machine.
//  1. release/win-unpacked: app.asar contents, command wrapper, MCP server
//  2. the installer runs silently (/S) and installs per user, no admin
//  3. the installed app starts with a temp userData and library
//  4. the bundled MCP server, started the way Claude Code is told to (mydraw.exe in Node mode)
//  5. "Set up mydraw": the command (user PATH in a file, MYDRAW_USER_PATH_FILE) and Claude Code
//     (fake claude through an npm-style .cmd shim, fake home)
//  6. the `mydraw` command (mydraw.cmd) with the app closed: --version, export, convert
//  7. in-app update: a fake GitHub release with the next patch version's installer (built by
//     MYDRAW_NEXT_INSTALLER, see windows.yml) is downloaded, checked, and installed silently on quit
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32") throw new Error("verify-package-win runs on Windows");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const short = (v) => v.replace(/^(\d+\.\d+)\.0$/, "$1");
const unpacked = path.join(root, "release", "win-unpacked");
const installer = path.join(root, "release", `mydraw-${version}-x64-setup.exe`);
const installDir = path.join(process.env.LOCALAPPDATA, "Programs", "mydraw");
const exe = path.join(installDir, "mydraw.exe");
const res = path.join(installDir, "resources");
const step = (s) => console.log(`\n▸ ${s}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(what, fn, timeout = 60_000) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${what}`);
    await sleep(250);
  }
}

/** Runs a program to the end without blocking the event loop (the fake release server runs here). */
function runAsync(file, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(file, args, { windowsHide: true, ...opts });
    let stdout = "";
    let stderr = "";
    p.stdout?.on("data", (d) => (stdout += d));
    p.stderr?.on("data", (d) => (stderr += d));
    p.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

/** The exe's version resource (electron-builder writes the app version), as x.y.z. */
const fileVersion = (file) =>
  /^\d+\.\d+\.\d+/.exec(
    spawnSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Item -LiteralPath '${file.replace(/'/g, "''")}').VersionInfo.ProductVersion`], { encoding: "utf8" }).stdout.trim(),
  )?.[0] ?? "";

for (const f of [installer, unpacked]) if (!fs.existsSync(f)) throw new Error(`${path.relative(root, f)} not found: run npm run package:win`);
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mydraw-verify-"));
let appProc = null;
let server = null;
try {
  // ---------------------------------------------------------------------------------------------
  step("win-unpacked contents");
  const asar = require("@electron/asar");
  const files = asar.listPackage(path.join(unpacked, "resources", "app.asar"), {}).map((f) => f.replaceAll("\\", "/"));
  for (const f of ["/package.json", "/app/dist/boot.cjs", "/app/dist/main.cjs", "/app/dist/cli.cjs", "/app/dist/preload.cjs", "/web/dist/index.html", "/assets/icon.png"]) {
    assert.ok(files.includes(f), `app.asar has ${f}`);
  }
  assert.ok(!files.some((f) => f.includes("/node_modules/")), "no node_modules packed");
  assert.ok(!files.some((f) => f.endsWith(".map")), "no source maps packed");
  for (const f of ["bin/mydraw.cmd", "bin/mydraw.mjs", "mcp/index.js"]) assert.ok(fs.existsSync(path.join(unpacked, "resources", f)), `resources/${f}`);
  assert.ok(!fs.existsSync(path.join(unpacked, "resources", "bin", "mydraw")), "no Mac shell wrapper");
  assert.match(fs.readFileSync(path.join(unpacked, "resources", "bin", "mydraw.cmd"), "utf8"), /\r\n/, "mydraw.cmd has CRLF line ends");
  console.log(`  installer ${(fs.statSync(installer).size / 1048576).toFixed(0)} MB, ${files.length} files in app.asar`);

  // ---------------------------------------------------------------------------------------------
  step("silent per-user install");
  let r = await runAsync(installer, ["/S"]);
  assert.equal(r.status, 0, `installer exit code ${r.status}`);
  await waitFor("mydraw.exe installed", () => fs.existsSync(exe) && fs.existsSync(path.join(installDir, "Uninstall mydraw.exe")));
  assert.equal(fileVersion(exe), version, "exe version");
  for (const f of ["bin/mydraw.cmd", "bin/mydraw.mjs", "mcp/index.js", "app.asar"]) assert.ok(fs.existsSync(path.join(res, f)), `installed resources/${f}`);
  // The installer may start the app; stop it (the checks below start their own).
  spawnSync("taskkill", ["/im", "mydraw.exe", "/f"], { stdio: "ignore" });
  await sleep(1000);

  // ---------------------------------------------------------------------------------------------
  step("fake release of the next patch version");
  const next = version.replace(/(\d+)$/, (n) => String(Number(n) + 1));
  const nextInstaller = process.env.MYDRAW_NEXT_INSTALLER;
  const assetName = `mydraw-${next}-x64-setup.exe`;
  const sha = nextInstaller ? crypto.createHash("sha256").update(fs.readFileSync(nextInstaller)).digest("hex") : "";
  server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url === "/repos/e280l132/mydraw/releases/latest") {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          tag_name: `v${next}`,
          draft: false,
          prerelease: false,
          body: `## ${next}\n- test release`,
          html_url: `${base}/release`,
          assets: nextInstaller
            ? [
                { name: assetName, browser_download_url: `${base}/dl/${assetName}`, size: fs.statSync(nextInstaller).size },
                { name: `${assetName}.sha256`, browser_download_url: `${base}/dl/${assetName}.sha256`, size: 90 },
              ]
            : [],
        }),
      );
    } else if (req.url === `/dl/${assetName}`) {
      res.writeHead(302, { location: `/files/${assetName}` }).end();
    } else if (req.url === `/files/${assetName}` && nextInstaller) {
      res.setHeader("content-length", String(fs.statSync(nextInstaller).size));
      fs.createReadStream(nextInstaller).pipe(res);
    } else if (req.url === `/dl/${assetName}.sha256`) {
      res.end(`${sha}  ${assetName}\n`);
    } else res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const api = `http://127.0.0.1:${server.address().port}`;

  // ---------------------------------------------------------------------------------------------
  step("start the installed app");
  const userData = path.join(work, "userData");
  const library = path.join(work, "Library");
  fs.mkdirSync(library);
  const fakeHome = path.join(work, "home");
  fs.mkdirSync(fakeHome);
  const devEntry = { type: "stdio", command: "node", args: ["C:\\somewhere\\mydraw\\mcp\\dist\\index.js"] };
  fs.writeFileSync(path.join(fakeHome, ".claude.json"), JSON.stringify({ mcpServers: { mydraw: devEntry } }));
  // Fake claude: a Node script behind an npm-style .cmd shim (the app runs `node fake-claude.mjs`).
  const claudeLog = path.join(work, "claude.log");
  const fakeClaudeJs = path.join(work, "fake-claude.mjs");
  fs.writeFileSync(
    fakeClaudeJs,
    `import fs from "node:fs";
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(claudeLog)}, JSON.stringify(a) + "\\n");
const file = ${JSON.stringify(path.join(fakeHome, ".claude.json"))};
if (a[1] === "add") {
  const dd = a.indexOf("--");
  const env = {};
  for (let i = 0; i < dd; i++) if (a[i] === "-e") { const [k, ...v] = a[i + 1].split("="); env[k] = v.join("="); }
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { mydraw: { type: "stdio", command: a[dd + 1], args: a.slice(dd + 2), env } } }));
} else if (a[1] === "remove") fs.writeFileSync(file, JSON.stringify({ mcpServers: {} }));
`,
  );
  const fakeClaude = path.join(work, "claude.cmd");
  fs.writeFileSync(fakeClaude, '@ECHO off\r\n"%_prog%" "%dp0%\\fake-claude.mjs" %*\r\n');
  const userPathFile = path.join(work, "user-path.txt");
  fs.writeFileSync(userPathFile, "%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps");
  const env = {
    ...process.env,
    MYDRAW_USER_DATA: userData,
    MYDRAW_LIBRARY: library,
    MYDRAW_UPDATE_API: api,
    MYDRAW_SETUP_HOME: fakeHome,
    MYDRAW_CLAUDE: fakeClaude,
    MYDRAW_USER_PATH_FILE: userPathFile,
  };
  for (const k of ["MYDRAW_TEST", "MYDRAW_DEV_URL", "ELECTRON_RUN_AS_NODE"]) delete env[k];
  appProc = spawn(exe, [], { env, stdio: "ignore" });
  const exited = new Promise((r) => appProc.once("exit", r));
  const controlFile = path.join(userData, "control.json");
  const info = await waitFor("control.json", () => (fs.existsSync(controlFile) ? JSON.parse(fs.readFileSync(controlFile, "utf8")) : null));
  assert.equal(info.version, version);
  assert.equal(info.appPath.toLowerCase(), path.join(res, "app.asar").toLowerCase());
  const rpc = async (method, params = {}) => {
    const resp = await fetch(`http://127.0.0.1:${info.port}/rpc`, { method: "POST", headers: { authorization: `Bearer ${info.key}`, "content-type": "application/json" }, body: JSON.stringify({ method, params }) });
    const body = await resp.json();
    if (!body.ok) throw new Error(`${method}: ${body.error}`);
    return body.result;
  };
  await waitFor("renderer ready", async () => (await rpc("ping")).ready);

  // ---------------------------------------------------------------------------------------------
  step("bundled MCP server, as Claude Code starts it");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const client = new Client({ name: "mydraw-verify", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({ command: exe, args: [path.join(res, "bin", "mydraw.mjs"), "mcp"], env: { ...env, ELECTRON_RUN_AS_NODE: "1", MYDRAW_NO_LAUNCH: "1" }, stderr: "inherit" }),
  );
  assert.equal(client.getServerVersion()?.version, version, "MCP reports the app version");
  const tools = (await client.listTools()).tools.length;
  assert.ok(tools >= 50, `MCP lists its tools (${tools})`);
  const call = async (name, args = {}) => {
    const out = await client.callTool({ name, arguments: args });
    if (out.isError) throw new Error(`${name}: ${out.content[0].text}`);
    return out.content.find((c) => c.type === "text")?.text;
  };
  assert.ok(!/WARNING/.test(await call("list_drawings")), "no stale/mismatch warning for its own app");
  await call("new_drawing", { title: "verify" });
  await call("add_elements", {
    elements: [
      { type: "rectangle", id: "a", x: 0, y: 0, width: 180, height: 80, label: "Web" },
      { type: "ellipse", id: "b", x: 320, y: 0, width: 160, height: 90, label: "DB" },
      { type: "arrow", id: "c", from: "a", to: "b", label: "SQL" },
    ],
  });
  const png = path.join(work, "out.png");
  const pdf = path.join(work, "out.pdf");
  await call("export", { path: png });
  await call("export", { path: pdf });
  assert.equal(fs.readFileSync(png).subarray(1, 4).toString(), "PNG", "PNG export");
  assert.equal(fs.readFileSync(pdf).subarray(0, 5).toString(), "%PDF-", "PDF export");
  const saved = path.join(work, "verify.excalidraw");
  await call("save", { path: saved });
  assert.ok(JSON.parse(fs.readFileSync(saved, "utf8")).elements.some((e) => e.id === "a"), "saved file has the shapes");
  await client.close();

  // ---------------------------------------------------------------------------------------------
  step("Set up mydraw: the command (user PATH) and Claude Code (fake claude.cmd)");
  const binDir = path.join(res, "bin");
  let setup = await rpc("setup_status");
  assert.equal(setup.platform, "win");
  assert.equal(setup.packaged, true);
  assert.equal(setup.location.state, "ok", JSON.stringify(setup.location));
  assert.equal(setup.command.state, "missing", JSON.stringify(setup.command));
  assert.equal(setup.claude.state, "other", "an existing dev registration is noticed");
  setup = await rpc("setup_action", { action: "installCommand" });
  assert.equal(setup.command.state, "installed");
  assert.equal(fs.readFileSync(userPathFile, "utf8"), `%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;${binDir}`, "folder added to the user PATH once");
  await rpc("setup_action", { action: "installCommand" });
  assert.equal(fs.readFileSync(userPathFile, "utf8").split(";").length, 2, "not added twice");
  setup = await rpc("setup_action", { action: "connectClaude" });
  assert.equal(setup.claude.state, "connected", JSON.stringify(setup.claude));
  const calls = fs.readFileSync(claudeLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(calls, [
    ["mcp", "remove", "--scope", "user", "mydraw"],
    ["mcp", "add", "--scope", "user", "mydraw", "-e", "ELECTRON_RUN_AS_NODE=1", "--", exe, path.join(binDir, "mydraw.mjs"), "mcp"],
  ]);
  setup = await rpc("setup_action", { action: "disconnectClaude" });
  assert.equal(setup.claude.state, "missing");
  setup = await rpc("setup_action", { action: "removeCommand" });
  assert.equal(setup.command.state, "missing");
  assert.equal(fs.readFileSync(userPathFile, "utf8"), "%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps", "folder removed from the user PATH");

  // ---------------------------------------------------------------------------------------------
  if (nextInstaller) {
    step(`in-app update ${version} -> ${next}`);
    const found = await rpc("update_action", { action: "check" });
    assert.equal(found.state, "available", `update found (${JSON.stringify(found)})`);
    assert.equal(found.version, next);
    const staged = await rpc("update_action", { action: "install" });
    assert.equal(staged.state, "ready", `update staged (${JSON.stringify(staged)})`);
    assert.ok(fs.existsSync(path.join(userData, "update", `mydraw-${next}-setup.exe`)), "installer kept in userData");
    await rpc("app_quit");
    await Promise.race([exited, sleep(20_000).then(() => Promise.reject(new Error("the app did not quit")))]);
    appProc = null;
    await waitFor("the silent install of the next version", () => fileVersion(exe) === next, 180_000);
    assert.ok(!fs.existsSync(controlFile), "control.json removed on quit");
  } else {
    console.log("  (skipped: set MYDRAW_NEXT_INSTALLER to the next patch version's installer)");
    await rpc("app_quit");
    await Promise.race([exited, sleep(20_000).then(() => Promise.reject(new Error("the app did not quit")))]);
    appProc = null;
  }

  // ---------------------------------------------------------------------------------------------
  step("the mydraw command (mydraw.cmd), app closed");
  // Through cmd.exe, as a user types it (Node won't spawn a .cmd without a shell).
  const cmd = (...args) => runAsync("cmd.exe", ["/d", "/c", "mydraw", ...args], { cwd: work, env: { ...env, PATH: `${binDir};${process.env.PATH}` } });
  r = await cmd("--version");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `mydraw ${short(nextInstaller ? next : version)}`, "the installed command runs");
  r = await cmd("export", "verify.excalidraw", "--format", "pdf", "-o", "cli.pdf");
  assert.equal(r.status, 0, `export: ${r.stdout}${r.stderr}`);
  assert.equal(fs.readFileSync(path.join(work, "cli.pdf")).subarray(0, 5).toString(), "%PDF-");
  fs.writeFileSync(
    path.join(work, "x.drawio"),
    `<mxfile><diagram name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="n1" value="Router" style="rounded=1;" vertex="1" parent="1"><mxGeometry x="10" y="10" width="120" height="60" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`,
  );
  r = await cmd("convert", "x.drawio", "--to", "excalidraw");
  assert.equal(r.status, 0, `convert: ${r.stdout}${r.stderr}`);
  assert.ok(fs.existsSync(path.join(work, "x.excalidraw")), "converted next to the source");

  console.log("\n✓ Windows installer verified");
} finally {
  if (appProc) appProc.kill();
  server?.close();
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
