// Ask Claude box (Phase 10), main process: runs `claude -p` with an MCP config that points at this
// app's own MCP server, streams what Claude does to the renderer (`ask:event`) and stops it on
// Cancel. One run at a time. Prompts, arguments and the stream parser: shared/askClaude.ts.
//
// Uses the user's Claude Code login and settings; each run counts against their Claude usage.
// Test override: MYDRAW_CLAUDE (see setup.ts) points at a fake claude.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { app, type WebContents } from "electron";
import { askStdin, builtDiagram, changedDrawing, checkFindings, checkPrompt, claudeArgs, mcpConfigFor, normalizeAskRequest, parseStreamLine, stderrSummary, wantsCheck, type AskEvent, type AskRequest, type CheckIssue } from "../../shared/askClaude";
import { READ_ONLY_TOOLS } from "../../shared/agent";
import { platform } from "./platform";
import { claudeEnv, findClaude } from "./setup";

/** A run that takes longer than this is stopped (a stuck MCP call, a model loop). */
const MAX_RUN_MS = 15 * 60_000;

interface Run {
  id: number;
  child: ChildProcess | null;
  cancelled: boolean;
  finished: boolean;
  timer: NodeJS.Timeout;
}

let current: Run | null = null;
let nextId = 1;

/** The MCP server script shipped with this build. */
function mcpScript(): string {
  return app.isPackaged ? path.join(process.resourcesPath, "mcp", "index.js") : path.join(app.getAppPath(), "mcp", "dist", "index.js");
}

/** Kills claude and the MCP server it started (its own process group). */
function killRun(r: Run): void {
  if (!r.child) return;
  if (r.child.pid) platform.killTree(r.child.pid);
  else r.child.kill("SIGTERM");
}

export function askRunning(): boolean {
  return !!current && !current.finished;
}

/** Lint + design findings on a drawing after a run (main wires it to the agent's lint_diagram). */
export type AskCheck = (drawingId: string) => Promise<CheckIssue[]>;

type Done = Extract<AskEvent, { type: "done" }>;

/**
 * Starts a run; events go to `target` until the run ends. Returns its id. When the run changed the
 * drawing and `check` finds problems, the same session gets one more round to fix them (the
 * check round); the user sees one run with both answers.
 */
export async function askStart(raw: unknown, target: WebContents, check?: AskCheck): Promise<number> {
  if (askRunning()) throw new Error("Claude is still working on the last request. Wait for it or press Cancel.");
  const req = normalizeAskRequest(raw);
  const id = nextId++;
  const send = (e: AskEvent) => {
    if (!target.isDestroyed()) target.send("ask:event", e);
  };

  const claude = await findClaude();
  if (!claude) {
    send({ type: "error", runId: id, noClaude: true, message: "Claude Code isn't installed (no `claude` command found). Install it, then try again." });
    return id;
  }
  const script = mcpScript();
  if (!fs.existsSync(script)) {
    send({ type: "error", runId: id, message: `The mydraw MCP server is missing (${script}). Run npm run build.` });
    return id;
  }
  const workDir = path.join(app.getPath("userData"), "ask-claude");
  fs.mkdirSync(workDir, { recursive: true });
  let launch: { file: string; args: string[] };
  try {
    launch = platform.claudeLaunch(claude);
  } catch (e) {
    send({ type: "error", runId: id, message: (e as Error).message });
    return id;
  }
  const env = await claudeEnv();
  const mcp = mcpConfigFor({ execPath: process.execPath, script, userData: app.getPath("userData"), readOnly: req.mode === "document" });

  const run: Run = { id, child: null, cancelled: false, finished: false, timer: setTimeout(() => killRun(run), MAX_RUN_MS) };
  current = run;
  send({ type: "started", runId: id, mode: req.mode, model: req.model });

  let tools = 0;
  /** Answer and cost of the first round, when a check round follows. */
  let first: Done | null = null;
  const finishRun = (event: AskEvent) => {
    if (run.finished) return;
    run.finished = true;
    clearTimeout(run.timer);
    if (current === run) current = null;
    send(run.cancelled ? { type: "cancelled", runId: id } : event);
  };

  /** One `claude -p` round; resolves with its done event, or null after an error (already reported). */
  const round = (r: AskRequest) =>
    new Promise<{ done: Done | null; toolNames: string[] }>((resolve) => {
      // detached: its own process group (Cancel stops claude and the MCP server it started); windowsHide: no console window.
      const child = spawn(launch.file, [...launch.args, ...claudeArgs(r, mcp)], { cwd: workDir, env, stdio: ["pipe", "pipe", "pipe"], detached: true, windowsHide: true });
      run.child = child;
      let done: Done | null = null;
      const toolNames: string[] = [];
      let buf = "";
      let stderr = "";
      let closed = false;
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        buf += chunk;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          for (const e of parseStreamLine(line, id)) {
            if (e.type === "tool") {
              tools++;
              toolNames.push(e.name);
            }
            if (e.type === "done") done = e; // sent at the end, with the tool count
            else if (e.type === "init" && first) continue; // the panel already showed the session start
            else send(e);
          }
        }
      });
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-8000);
      });
      const close = (code: number | null, err?: Error) => {
        if (closed) return;
        closed = true;
        if (!done && !run.cancelled) finishRun({ type: "error", runId: id, message: err?.message || stderrSummary(stderr) || `claude stopped (exit code ${code ?? "?"}) without an answer.` });
        resolve({ done, toolNames });
      };
      child.on("error", (e) => close(null, e));
      child.on("close", (code) => close(code));
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(askStdin(r));
    });

  void (async () => {
    const one = await round(req);
    if (run.finished) return;
    if (run.cancelled || !one.done) return finishRun({ type: "cancelled", runId: id });
    // The check round: lint + design rules on the drawing; problems go back to the same session once.
    let findings: string[] = [];
    // A diagram built in this run also gets the look-again round (does its type and layout fit?), problems or not.
    let built = false;
    if (check && one.done.sessionId && wantsCheck(req, one.done.ok, changedDrawing(one.toolNames, READ_ONLY_TOOLS))) {
      built = builtDiagram(one.toolNames);
      try {
        findings = checkFindings(await check(req.drawing.id), req.selection);
      } catch {
        findings = []; // a drawing closed meanwhile: nothing to check
        built = false;
      }
    }
    if ((!findings.length && !built) || run.cancelled) return finishRun({ ...one.done, tools });
    first = one.done;
    send({
      type: "text",
      runId: id,
      text: findings.length
        ? `The app checked the drawing and found ${findings.length} thing${findings.length === 1 ? "" : "s"} to fix; asking Claude to fix ${findings.length === 1 ? "it" : "them"}.`
        : "Asking Claude to look at the new diagram once more.",
    });
    const two = await round({ ...req, resume: one.done.sessionId, followUp: checkPrompt(findings), image: undefined });
    if (run.finished) return;
    if (run.cancelled) return finishRun({ type: "cancelled", runId: id });
    if (!two.done) return finishRun({ ...first, tools });
    const cost = (first.costUsd ?? 0) + (two.done.costUsd ?? 0);
    finishRun({
      ...two.done,
      text: [first.text.trim(), two.done.text.trim()].filter(Boolean).join("\n\n"),
      tools,
      ...(first.costUsd !== undefined || two.done.costUsd !== undefined ? { costUsd: cost } : {}),
      ...(first.seconds !== undefined && two.done.seconds !== undefined ? { seconds: first.seconds + two.done.seconds } : {}),
    });
  })();
  return id;
}

export function askCancel(): void {
  if (!current || current.finished) return;
  current.cancelled = true;
  killRun(current);
}

/** Stops a run when the app quits. */
export function askShutdown(): void {
  if (current && !current.finished) killRun(current);
}
