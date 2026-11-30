// "Show what Claude is changing" (plan-upgrades item 15), pure parts: what an agent command did to
// the scene (a version diff of before and after it: added / changed / deleted), how that folds into
// the units the user sees (one outline per group, labels count as their shape, an arrow traced along
// its path, many units = one area), and which Ask step a command's changes belong to. The overlay is
// web/src/AgentActivity.tsx, the event bus web/src/activityBus.ts. Tested in tests/agentActivity.test.ts.

export interface Point {
  x: number;
  y: number;
}

export interface ActivityEl {
  id: string;
  type?: string;
  version: number;
  isDeleted?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  groupIds: readonly string[];
  containerId?: string | null;
  points?: readonly (readonly [number, number])[];
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ChangeKind = "added" | "changed" | "deleted";

export interface ActivityChange {
  id: string;
  kind: ChangeKind;
}

/** At most this many changes per command are reported (a whole re-layout touches everything). */
export const MAX_TOUCHED = 1000;
/** More units than this are shown as one outline around the changed area. */
export const MAX_UNITS = 40;

/** Versions of the live elements (deleted ones are not "there" before the command). */
export function versionsOf(els: readonly ActivityEl[]): Map<string, number> {
  return new Map(els.filter((e) => !e.isDeleted).map((e) => [e.id, e.version]));
}

/**
 * What a command did: live elements that are new (added) or re-versioned (changed), and elements
 * that were live before and are deleted now (Excalidraw keeps them, with their geometry). A bound
 * label is reported as its shape: a label edit = the shape changed; a new or deleted shape speaks
 * for itself. `exclude` = ids the user was dragging or typing in meanwhile: those changes are theirs.
 */
export function diffScene(before: ReadonlyMap<string, number>, after: readonly ActivityEl[], exclude: ReadonlySet<string> = new Set()): ActivityChange[] {
  const byId = new Map(after.map((e) => [e.id, e]));
  const own = new Map<string, ChangeKind>();
  const viaLabel = new Set<string>();
  for (const e of after) {
    const was = before.get(e.id);
    const kind: ChangeKind | null = e.isDeleted ? (was !== undefined ? "deleted" : null) : was === undefined ? "added" : was !== e.version ? "changed" : null;
    if (!kind) continue;
    const container = e.containerId ? byId.get(e.containerId) : undefined;
    if (container) {
      // The shape is reported for itself when it was added or deleted; otherwise it changed.
      if (!container.isDeleted && before.has(container.id)) viaLabel.add(container.id);
      continue;
    }
    own.set(e.id, kind);
  }
  for (const id of viaLabel) if (!own.has(id)) own.set(id, "changed");
  const out: ActivityChange[] = [];
  for (const [id, kind] of own) {
    if (exclude.has(id)) continue;
    out.push({ id, kind });
    if (out.length >= MAX_TOUCHED) break;
  }
  return out;
}

/** Live ids of a command's changes (what a click on its Ask step selects; what Follow shows). */
export function liveIds(changes: readonly ActivityChange[]): string[] {
  return changes.filter((c) => c.kind !== "deleted").map((c) => c.id);
}

export interface Unit {
  kind: ChangeKind | "area";
  box: Box;
  /** Scene points of a lone arrow or line, traced instead of boxed. */
  path?: Point[];
  /** Area only: what it holds, e.g. "12 changed · 3 added". */
  label?: string;
}

/**
 * Outlines for a command's changes: one per outermost group (an icon node, a zone with its title, a
 * stencil), else one per element; a lone arrow or line is traced along its points. A group with
 * mixed kinds is "changed"; all new = "added", all gone = "deleted". `scene` must include deleted
 * elements (their old place is drawn). More than `max` units = one area outline.
 */
export function activityUnits(changes: readonly ActivityChange[], scene: readonly ActivityEl[], max = MAX_UNITS): Unit[] {
  const byId = new Map(scene.map((e) => [e.id, e]));
  const groups = new Map<string, { kinds: Set<ChangeKind>; members: ActivityEl[] }>();
  for (const c of changes) {
    const e = byId.get(c.id);
    if (!e) continue;
    const g = e.groupIds.at(-1);
    const key = g ? `g:${g}` : `e:${e.id}`;
    let u = groups.get(key);
    if (!u) {
      // A group is drawn around its members in the change's state: the live ones, or the deleted
      // ones when the change is a deletion.
      const members = g ? scene.filter((m) => m.groupIds.includes(g) && !!m.isDeleted === (c.kind === "deleted")) : [e];
      groups.set(key, (u = { kinds: new Set(), members: members.length ? members : [e] }));
    }
    u.kinds.add(c.kind);
  }
  const units: Unit[] = [...groups.values()].map((u) => {
    const kind: ChangeKind = u.kinds.size === 1 ? [...u.kinds][0] : "changed";
    const one = u.members.length === 1 ? u.members[0] : null;
    const traced = one && (one.type === "arrow" || one.type === "line") && one.points && one.points.length >= 2;
    return { kind, box: boundsOf(u.members), ...(traced ? { path: one.points!.map(([px, py]) => ({ x: one.x + px, y: one.y + py })) } : {}) };
  });
  if (units.length <= max) return units;
  const count = (k: ChangeKind) => units.filter((u) => u.kind === k).length;
  const label = (["changed", "added", "deleted"] as const)
    .map((k) => [count(k), k === "deleted" ? "removed" : k] as const)
    .filter(([n]) => n > 0)
    .map(([n, w]) => `${n} ${w}`)
    .join(" · ");
  return [{ kind: "area", box: unionBox(units.map((u) => u.box)), label }];
}

export function boundsOf(els: readonly ActivityEl[]): Box {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const e of els) {
    // Lines and arrows may have negative width/height in old files; normalise.
    const ax = Math.min(e.x, e.x + e.width);
    const ay = Math.min(e.y, e.y + e.height);
    x1 = Math.min(x1, ax);
    y1 = Math.min(y1, ay);
    x2 = Math.max(x2, ax + Math.abs(e.width));
    y2 = Math.max(y2, ay + Math.abs(e.height));
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export function unionBox(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
}

/** Whether `inner` lies inside `outer` (with a margin, in scene px). */
export function contains(outer: Box, inner: Box, margin = 0): boolean {
  return inner.x >= outer.x + margin && inner.y >= outer.y + margin && inner.x + inner.width <= outer.x + outer.width - margin && inner.y + inner.height <= outer.y + outer.height - margin;
}

/**
 * The net effect of several commands in order (a replayed tab, a batched Follow): added then
 * changed = added, added then deleted = nothing, deleted then added = changed, else the latest.
 */
export function mergeChanges(lists: readonly (readonly ActivityChange[])[]): ActivityChange[] {
  const out = new Map<string, ChangeKind | null>();
  for (const list of lists) {
    for (const c of list) {
      const prev = out.get(c.id);
      out.set(c.id, prev === "added" ? (c.kind === "deleted" ? null : "added") : prev === "deleted" && c.kind === "added" ? "changed" : c.kind);
    }
  }
  return [...out].filter((x): x is [string, ChangeKind] => x[1] !== null).map(([id, kind]) => ({ id, kind }));
}

// ---------- Ask steps ----------

export interface StepRef {
  /** Claude's tool name, e.g. "mcp__mydraw__add_elements". */
  name: string;
  done?: boolean;
  failed?: string;
}

/** The mydraw tool a tool name calls ("" for other servers' tools). */
export function methodOfTool(name: string): string {
  const m = /^mcp__mydraw__(.+)$/.exec(name);
  return m ? m[1] : "";
}

/** Tools the main process runs through another renderer method (app/src/agent.ts). */
const TOOL_METHODS: Record<string, readonly string[]> = {
  import_diagram: ["build_diagram", "mermaid_to_scene"],
  import_infra: ["build_diagram"],
  set_diagram_code: ["build_diagram"],
  apply_template: ["build_diagram"],
  open_drawing: ["open_files"],
};

/** Whether the executor method `method` is what the tool `name` runs. */
export function toolRuns(name: string, method: string): boolean {
  const tool = methodOfTool(name);
  return !!tool && (tool === method || (TOOL_METHODS[tool] ?? []).includes(method));
}

/**
 * Which step a command's changes belong to: the oldest unfinished mydraw step that runs that method
 * (several calls of one tool are matched in order). -1 = its step has not been reported yet (the
 * stream line can come after the command ran): keep the changes until a step that runs it arrives.
 * No guessing by position: with parallel tool calls that would credit the wrong step.
 */
export function stepForActivity(steps: readonly StepRef[], method: string): number {
  return steps.findIndex((s) => !s.done && !s.failed && toolRuns(s.name, method));
}
