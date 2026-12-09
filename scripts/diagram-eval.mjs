#!/usr/bin/env node
// Diagram quality test set (docs/notes/diagrams.md, "Evaluation").
//
//   node scripts/diagram-eval.mjs specs [--judge] [--only a,b] [--specs dir] [--out dir] [--compare old/report.json]
//   node scripts/diagram-eval.mjs ask   [--judge] [--only a,b] [--model sonnet|opus] [--out dir] [--compare ...]
//
// specs: builds every spec in tests/fixtures/diagram-eval/specs (the layout engine alone, no model cost)
//        and records build_diagram's quality score and timing.
// ask:   runs each prompt of tests/fixtures/diagram-eval/prompts.json through Ask Claude exactly as the
//        app does (claude -p with the mydraw MCP server), then lints and screenshots the drawing.
// --judge: Opus rates every screenshot on a fixed rubric (main path, balance, space, crossings,
//        legibility, grouping, overall; 1-10) and lists what it would fix (~$0.03-0.06 a picture).
//
// It drives an isolated app instance: `--user-data dir` (default: a temp folder) with its own settings
// and recovery. A running instance there is reused; otherwise the built app (npm run build) is started
// and stopped at the end. Never touches the installed app or your own drawings.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const mode = args[0];
if (mode !== "specs" && mode !== "ask") {
  console.error("usage: node scripts/diagram-eval.mjs specs|ask [--judge] [--only a,b] [--model sonnet] [--out dir] [--compare report.json] [--user-data dir]");
  process.exit(2);
}
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);
const only = opt("only")?.split(",");
const model = opt("model", "sonnet");
// --no-brief: never ask before drawing (A/B against the brief, shared/brief.ts).
const noBrief = process.argv.includes("--no-brief");
const userData = path.resolve(opt("user-data", path.join(os.tmpdir(), "mydraw-eval")));
const out = path.resolve(opt("out", path.join(os.tmpdir(), "mydraw-eval-out", `${mode}-${new Date().toISOString().replace(/[:.]/g, "-")}`)));
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(userData, { recursive: true });

// ---------- the app instance ----------

const controlFile = path.join(userData, "control.json");
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
let started = null;
async function control() {
  if (fs.existsSync(controlFile)) {
    const c = JSON.parse(fs.readFileSync(controlFile, "utf8"));
    if (c.pid && alive(c.pid)) return c;
    fs.rmSync(controlFile);
  }
  fs.rmSync(path.join(userData, "recovery"), { recursive: true, force: true });
  started = spawn(process.execPath, [path.join(root, "scripts/start.mjs")], { cwd: root, env: { ...process.env, MYDRAW_USER_DATA: userData }, stdio: "ignore", detached: true });
  for (let i = 0; i < 60 && !fs.existsSync(controlFile); i++) await new Promise((r) => setTimeout(r, 1000));
  if (!fs.existsSync(controlFile)) throw new Error("the app did not start (run npm run build first)");
  await new Promise((r) => setTimeout(r, 2000));
  return JSON.parse(fs.readFileSync(controlFile, "utf8"));
}
const c = await control();
async function rpc(method, params = {}) {
  const r = await fetch(`http://127.0.0.1:${c.port}/rpc`, { method: "POST", headers: { Authorization: `Bearer ${c.key}`, "content-type": "application/json" }, body: JSON.stringify({ method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message ?? j.error}`);
  return j.result;
}
const savePng = (shot, file) => fs.writeFileSync(file, Buffer.from(shot.png, "base64"));

// ---------- runs ----------

const results = [];

if (mode === "specs") {
  const dir = path.resolve(opt("specs", path.join(root, "tests/fixtures/diagram-eval/specs")));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    const id = f.replace(/\.json$/, "");
    if (only && !only.includes(id)) continue;
    const spec = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    const d = await rpc("new_drawing", { title: id });
    const t0 = Date.now();
    const r = await rpc("build_diagram", { ...spec, drawing: d.id ?? d, x: 0, y: 0 });
    const ms = Date.now() - t0;
    const png = path.join(out, `${id}.png`);
    savePng(await rpc("screenshot", { drawing: d.id ?? d }), png);
    results.push({ id, type: r.type ?? spec.type ?? "architecture", algorithm: spec.algorithm ?? null, score: r.quality?.score, layout: r.quality?.layout, crossings: r.quality?.crossings, emptySpace: r.quality?.emptySpace ?? null, ms, png, request: spec.title ?? id });
    console.log(`${id.padEnd(18)} score ${String(r.quality?.score).padStart(6)}  ${String(r.quality?.layout).padEnd(28)} ${ms} ms`);
  }
}

/** One `claude -p` run as the Ask panel starts it: the tools it called and its result message. */
function runClaude(ask, req, mcp) {
  return new Promise((resolve) => {
    const child = spawn("claude", ask.claudeArgs(req, mcp), { cwd: out, stdio: ["pipe", "pipe", "ignore"] });
    child.stdin.end(ask.askStdin(req));
    const tools = [];
    let result = null;
    let buf = "";
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          const m = JSON.parse(line);
          if (m.type === "assistant") for (const b of m.message.content ?? []) if (b.type === "tool_use") tools.push(b.name.replace("mcp__mydraw__", ""));
          if (m.type === "result") result = m;
        } catch {
          /* not JSON */
        }
      }
    });
    child.on("close", () => resolve({ tools, result }));
  });
}

if (mode === "ask") {
  // shared/askClaude.ts builds the same claude command line the app uses.
  const { build } = await import("esbuild");
  const bundle = path.join(out, "askClaude.mjs");
  // Also the brief (ask before drawing, shared/brief.ts): the harness asks and answers like the panel does.
  const entry = 'export * from "./shared/askClaude.ts"; export * from "./shared/brief.ts"; export { isHowToQuestion } from "./shared/helpTopics.ts";';
  await build({ stdin: { contents: entry, resolveDir: root, loader: "ts" }, bundle: true, platform: "node", format: "esm", outfile: bundle, logLevel: "error" });
  const ask = await import(pathToFileURL(bundle).href);
  const prompts = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/diagram-eval/prompts.json"), "utf8"));
  for (const p of prompts) {
    if (only && !only.includes(p.id)) continue;
    const d = await rpc("new_drawing", { title: p.id });
    const drawing = d.id ?? d;
    const plan = !noBrief && ask.needsBrief({ prompt: p.prompt, setting: "auto", followUp: false, image: false, howTo: ask.isHowToQuestion(p.prompt), emptyDrawing: true });
    const req = { mode: "ask", prompt: p.prompt, drawing: { id: drawing, title: p.id }, selection: [], keep: false, model, ...(plan ? { plan: true } : {}) };
    const mcp = ask.mcpConfigFor({ execPath: process.execPath, script: path.join(root, "mcp/dist/index.js"), userData, readOnly: false });
    const t0 = Date.now();
    let run = await runClaude(ask, req, mcp);
    // Ask before drawing: answer the questions (the prompt's `answers`, else Claude's picks) and build.
    let asked = null;
    const brief = plan ? ask.parseBrief(run.result?.result ?? "") : null;
    if (plan && run.result?.session_id) {
      const answers = brief ? ask.defaultAnswers(brief) : {};
      for (const q of brief?.questions ?? []) {
        const given = p.answers?.[q.id] ?? p.answers?.[q.header.toLowerCase()] ?? (q.kind === "feel" ? p.answers?.feel : undefined);
        if (given) answers[q.id] = Array.isArray(given) ? given : [given];
      }
      asked = brief ? brief.questions.map((q) => ({ q: q.question, a: answers[q.id] })) : [];
      const message = brief ? ask.answersMessage(brief, answers) : "Build it as outlined.";
      const second = await runClaude(ask, { ...req, plan: undefined, prompt: message, resume: run.result.session_id }, mcp);
      run = { tools: [...run.tools, ...second.tools], result: second.result ? { ...second.result, total_cost_usd: (run.result.total_cost_usd ?? 0) + (second.result.total_cost_usd ?? 0) } : run.result };
    }
    const lint = await rpc("lint_diagram", { drawing });
    const spec = await rpc("get_diagram_spec", { drawing }).catch(() => null);
    if (spec) fs.writeFileSync(path.join(out, `${p.id}-spec.json`), JSON.stringify(spec, null, 1));
    const png = path.join(out, `${p.id}.png`);
    try {
      savePng(await rpc("screenshot", { drawing }), png);
    } catch (e) {
      // A run that drew nothing (Claude stopped early): recorded as failed, the set carries on.
      console.log(`${p.id.padEnd(18)} no picture: ${e.message}`);
      results.push({ id: p.id, request: p.prompt, ok: false, cost: run.result?.total_cost_usd ?? null, seconds: Math.round((Date.now() - t0) / 1000), builds: 0, handEdits: 0, warnings: [], png: null });
      continue;
    }
    const warnings = lint.issues.filter((x) => x.severity !== "info").map((x) => x.rule);
    const builds = run.tools.filter((t) => t === "build_diagram").length;
    const hand = run.tools.filter((t) => ["move", "connect", "update_elements", "add_elements", "delete_elements"].includes(t)).length;
    const built = spec?.spec ?? null;
    results.push({ id: p.id, request: p.prompt, asked, type: built ? (built.type ?? "architecture") : null, algorithm: built?.algorithm ?? null, look: built?.look ?? null, ok: run.result?.subtype === "success", cost: run.result?.total_cost_usd ?? null, seconds: Math.round((Date.now() - t0) / 1000), builds, handEdits: hand, warnings, png });
    console.log(`${p.id.padEnd(18)} ${run.result?.subtype ?? "no result"}  $${(run.result?.total_cost_usd ?? 0).toFixed(2)}  ${Math.round((Date.now() - t0) / 1000)} s  builds ${builds}  hand edits ${hand}  lint ${warnings.length}`);
  }
}

// ---------- judge ----------

const RUBRIC = `You are judging a diagram for a design review. Read the image file given below with the Read tool, look at it carefully, then answer with ONLY a JSON object, no prose:
{"fit": n, "look": n, "mainPath": n, "balance": n, "space": n, "crossings": n, "legibility": n, "grouping": n, "overall": n, "fix": ["...", "..."]}
Scores are integers 1-10 (10 = what a senior designer would ship):
- fit: the KIND of diagram and its layout suit the request below (an org chart reads top down, a mind map radiates from its centre, a sequence shows lifelines, a timeline runs in order, a cycle goes round, an architecture shows its tiers and paths); 1 = the wrong kind of diagram.
- look: the look and feel suits the request's audience, formality and medium (a formal document figure, a network map, an engineer's working diagram on grid paper, a hand-drawn whiteboard explainer, a slide showcase): typography, line treatment, label placement, colour and background all say the same thing; 1 = a generic default style when the request clearly asks for another feel.
- mainPath: what matters most (the main flow, the centre, the top, the critical path) is obvious at a glance.
- balance: the composition is balanced; related things line up; no lopsided clumps.
- space: no large empty areas and no cramping; zones fit their contents.
- crossings: arrows don't cross each other or run through shapes; no loops or detours; fan-outs are tidy.
- legibility: all text readable, labels next to what they label, not on lines or borders.
- grouping: zones / groups make sense and nothing sits in the wrong one.
- overall: how good the diagram is, all things considered.
"fix": up to 4 short, concrete changes that would improve it most.`;

async function judge(png, request) {
  return new Promise((resolve) => {
    const child = spawn("claude", ["-p", "--model", "opus", "--output-format", "json", "--allowedTools", "Read", "--max-turns", "4"], { cwd: path.dirname(png), stdio: ["pipe", "pipe", "ignore"] });
    child.stdin.end(`${RUBRIC}\n\nThe request it was drawn for: ${request ?? "(unknown)"}\nImage file: ${png}`);
    let s = "";
    child.stdout.on("data", (d) => (s += d));
    child.on("close", () => {
      try {
        const r = JSON.parse(s);
        const m = String(r.result ?? "").match(/\{[\s\S]*\}/);
        resolve({ ...(m ? JSON.parse(m[0]) : {}), cost: r.total_cost_usd ?? null });
      } catch {
        resolve(null);
      }
    });
  });
}

if (flag("judge")) {
  for (const r of results) {
    if (!r.png) continue;
    r.judge = await judge(r.png, r.request);
    console.log(`judge ${r.id.padEnd(18)} overall ${r.judge?.overall ?? "?"}  ${(r.judge?.fix ?? []).join(" | ")}`);
  }
}

// ---------- report ----------

const avg = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);
const nums = (k) => results.map((r) => r[k]).filter((v) => typeof v === "number");
const judged = (k) => results.map((r) => r.judge?.[k]).filter((v) => typeof v === "number");
const summary = {
  mode,
  model: mode === "ask" ? model : null,
  n: results.length,
  avgScore: avg(nums("score")),
  avgMs: avg(nums("ms")),
  avgSeconds: avg(nums("seconds")),
  totalCost: avg(nums("cost")) === null ? null : Math.round(nums("cost").reduce((a, b) => a + b, 0) * 100) / 100,
  // Variety: how many different kinds of diagram and layouts the run produced (everything layered = the old problem).
  variety: {
    types: Object.fromEntries([...new Set(results.map((r) => r.type).filter(Boolean))].map((t) => [t, results.filter((r) => r.type === t).length])),
    algorithms: [...new Set(results.map((r) => r.algorithm ?? "default"))],
    looks: [...new Set(results.map((r) => r.look).filter(Boolean))],
  },
  judge: flag("judge") ? Object.fromEntries(["overall", "fit", "look", "mainPath", "balance", "space", "crossings", "legibility", "grouping"].map((k) => [k, avg(judged(k))])) : null,
};
fs.writeFileSync(path.join(out, "report.json"), JSON.stringify({ summary, results }, null, 1));
const cols = mode === "specs" ? ["type", "score", "layout", "ms"] : ["type", "algorithm", "builds", "handEdits", "seconds", "cost"];
const lines = [`# Diagram eval (${mode}${mode === "ask" ? `, ${model}` : ""})`, "", `| id | ${cols.join(" | ")} | judge | fix |`, `|---|${cols.map(() => "---").join("|")}|---|---|`];
for (const r of results) lines.push(`| ${r.id} | ${cols.map((k) => r[k] ?? "").join(" | ")} | ${r.judge ? `${r.judge.overall ?? ""} (fit ${r.judge.fit ?? "?"}, look ${r.judge.look ?? "?"})` : ""} | ${(r.judge?.fix ?? []).join("; ")} |`);
lines.push("", "```", JSON.stringify(summary, null, 1), "```");
fs.writeFileSync(path.join(out, "report.md"), lines.join("\n"));

const cmp = opt("compare");
if (cmp) {
  const old = JSON.parse(fs.readFileSync(cmp, "utf8"));
  const byId = new Map(old.results.map((r) => [r.id, r]));
  console.log("\ncompared with", cmp);
  for (const r of results) {
    const o = byId.get(r.id);
    if (!o) continue;
    const d = (a, b) => (typeof a === "number" && typeof b === "number" ? (a - b > 0 ? "+" : "") + Math.round((a - b) * 10) / 10 : "");
    console.log(`${r.id.padEnd(18)} score ${d(r.score, o.score).padStart(7)}  judge ${d(r.judge?.overall, o.judge?.overall).padStart(5)}  look ${d(r.judge?.look, o.judge?.look).padStart(5)}`);
  }
  console.log("summary judge overall", old.summary.judge?.overall, "->", summary.judge?.overall, " avg score", old.summary.avgScore, "->", summary.avgScore);
}
console.log(`\n${JSON.stringify(summary)}\nreport: ${path.join(out, "report.md")}`);
if (started) {
  try {
    process.kill(JSON.parse(fs.readFileSync(controlFile, "utf8")).pid);
  } catch {
    /* already gone */
  }
}
