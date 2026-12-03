// Ask Claude box: state of the current / last run, kept outside React so a run carries on (and its
// log stays) when the panel is closed. Fed by `ask:event` from app/src/askClaude.ts.
import { useSyncExternalStore } from "react";
import type { AskEvent, AskRequest } from "../../shared/askClaude";
import { stepForActivity, toolRuns } from "../../shared/agentActivity";
import { onActivity, type AgentActivity } from "./activityBus";

export interface AskStep {
  id: string;
  /** Claude's tool name (mcp__mydraw__add_elements). */
  name: string;
  label: string;
  failed?: string;
  /** The tool's result arrived. */
  done?: boolean;
  /** Elements this step changed (plan-upgrades item 15): a click in the box selects them. */
  ids?: string[];
  /** How many things this step deleted (they can't be selected). */
  removed?: number;
}

/** An earlier turn of the conversation; its steps keep their links to what they changed. */
export interface AskTurn {
  asked: string;
  result: string;
  steps: AskStep[];
}

export interface AskState {
  status: "idle" | "starting" | "running" | "done" | "failed" | "cancelled";
  runId: number | null;
  mode: AskRequest["mode"] | null;
  /** What the user asked (shown above the log). */
  asked: string;
  steps: AskStep[];
  /** Claude's latest words while it works. */
  note: string;
  /** Final answer or error message. */
  result: string;
  noClaude: boolean;
  mcpFailed: boolean;
  costUsd?: number;
  seconds?: number;
  tools: number;
  /** Claude Code's session of this conversation: a follow-up resumes it. */
  sessionId?: string;
  /** The drawing (tab id) the conversation is about; a follow-up on another drawing starts afresh. */
  drawingId: string | null;
  /** Earlier turns of this conversation, oldest first. */
  thread: AskTurn[];
  /** The current turn asked for an outline only (plan first). */
  plan: boolean;
  /** The ids the run was about (empty = whole drawing): a document covers the same part. */
  selection: string[];
}

const IDLE: AskState = { status: "idle", runId: null, mode: null, asked: "", steps: [], note: "", result: "", noClaude: false, mcpFailed: false, tools: 0, drawingId: null, thread: [], plan: false, selection: [] };

let state: AskState = IDLE;
const listeners = new Set<() => void>();
const doneListeners = new Set<(s: AskState) => void>();

function set(next: AskState) {
  state = next;
  for (const l of listeners) l();
  if (next.status === "done" || next.status === "failed" || next.status === "cancelled") for (const l of doneListeners) l(next);
}

export const askState = () => state;
export const askBusy = () => state.status === "starting" || state.status === "running";

export function useAskState(): AskState {
  return useSyncExternalStore((cb) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }, askState);
}

/** Called once a run finished, failed or was cancelled. */
export function onAskFinished(cb: (s: AskState) => void): () => void {
  doneListeners.add(cb);
  return () => doneListeners.delete(cb);
}

/** Changes made during the run that no step has claimed yet (see stepForActivity). */
let early: AgentActivity[] = [];

function withActivity(step: AskStep, a: AgentActivity): AskStep {
  const ids = [...new Set([...(step.ids ?? []), ...a.ids])];
  const removed = (step.removed ?? 0) + a.changes.filter((c) => c.kind === "deleted").length;
  return { ...step, ...(ids.length ? { ids } : {}), ...(removed ? { removed } : {}) };
}

/** The executor's report of what a command changed: kept on the Ask step that ran it. */
function onAgentActivity(a: AgentActivity) {
  if (state.status !== "running" || a.tabId !== state.drawingId) return;
  const i = stepForActivity(state.steps, a.method);
  if (i < 0) {
    early = [...early, a].slice(-20);
    return;
  }
  set({ ...state, steps: state.steps.map((s, j) => (j === i ? withActivity(s, a) : s)) });
}
onActivity(onAgentActivity);

let subscribed = false;
function subscribe() {
  if (subscribed || !window.mydraw?.onAskEvent) return;
  subscribed = true;
  window.mydraw.onAskEvent(handle);
}

function handle(e: AskEvent) {
  if (state.runId !== null && e.runId !== state.runId) return;
  switch (e.type) {
    case "started":
      return set({ ...state, runId: e.runId, status: "running" });
    case "init":
      return set({ ...state, ...(e.sessionId ? { sessionId: e.sessionId } : {}), ...(e.mcp !== "connected" ? { mcpFailed: true } : {}) });
    case "tool": {
      const step: AskStep = { id: e.id, name: e.name, label: e.label };
      // Changes reported before the step itself (the stream line can come after the command ran).
      const i = early.findIndex((a) => toolRuns(e.name, a.method));
      return set({ ...state, steps: [...state.steps, i >= 0 ? withActivity(step, early.splice(i, 1)[0]) : step] });
    }
    case "toolDone":
      return set({ ...state, steps: state.steps.map((s) => (s.id === e.id ? { ...s, done: true } : s)) });
    case "toolError":
      return set({ ...state, steps: state.steps.map((s) => (s.id === e.id ? { ...s, failed: e.message || "failed" } : s)) });
    case "text":
      return set({ ...state, note: e.text });
    case "done":
      return set({
        ...state,
        status: e.ok ? "done" : "failed",
        result: e.text || (e.ok ? "Done." : "Claude stopped with an error."),
        costUsd: e.costUsd,
        seconds: e.seconds,
        tools: e.tools,
        note: "",
        ...(e.sessionId ? { sessionId: e.sessionId } : {}),
      });
    case "error":
      return set({ ...state, runId: e.runId, status: "failed", result: e.message, noClaude: !!e.noClaude, note: "" });
    case "cancelled":
      return set({ ...state, status: "cancelled", result: "Cancelled. Changes Claude already made stay; undo steps back through them.", note: "" });
  }
}

/**
 * The session a new request on `drawingId` would continue: the last run's, when it finished on the
 * same drawing. Undefined = a fresh conversation.
 */
export function followUpSession(drawingId: string): string | undefined {
  if (askBusy() || state.drawingId !== drawingId || !state.sessionId) return undefined;
  return state.status === "done" || state.status === "failed" || state.status === "cancelled" ? state.sessionId : undefined;
}

const MODE_LABEL: Record<Exclude<AskRequest["mode"], "ask">, string> = { tidy: "Tidy", polish: "Polish", document: "Document", image: "Rebuild the picture as a diagram" };

/** Starts a run (one at a time). With `req.resume` the earlier turn stays in the thread. */
export async function startAsk(req: AskRequest): Promise<void> {
  subscribe();
  if (askBusy()) return;
  const thread = req.resume && state.asked ? [...state.thread, { asked: state.asked, result: state.result, steps: state.steps.filter((x) => x.ids?.length || x.removed) }].slice(-6) : [];
  early = [];
  set({
    ...IDLE,
    status: "starting",
    mode: req.mode,
    drawingId: req.drawing.id,
    thread,
    plan: !!req.plan,
    selection: req.selection,
    ...(req.resume ? { sessionId: req.resume } : {}),
    asked: req.mode === "ask" ? `${req.image ? "🖼 " : ""}${req.prompt}` : `${MODE_LABEL[req.mode]}${req.selection.length && req.mode !== "image" ? " the selection" : ""}${req.prompt ? `: ${req.prompt}` : ""}`,
  });
  try {
    const runId = await window.mydraw.askStart(req);
    // Events may already have arrived for this run (an early error is sent before the id returns).
    if (state.runId === null) set({ ...state, runId });
  } catch (e) {
    set({ ...state, status: "failed", result: e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e) });
  }
}

export function cancelAsk(): void {
  if (askBusy()) void window.mydraw.askCancel();
}

export function clearAsk(): void {
  if (!askBusy()) set(IDLE);
}

subscribe();
