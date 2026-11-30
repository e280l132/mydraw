// "Show what Claude is changing" (plan-upgrades item 15), pure parts: which elements an agent
// command touched (a version diff of the scene before and after it), how they fold into the units
// the user sees (one outline per group, labels count as their shape), and which Ask step a
// command's changes belong to. The flash overlay is web/src/AgentActivity.tsx, the event bus
// web/src/activityBus.ts. Tested in tests/agentActivity.test.ts.

export interface ActivityEl {
  id: string;
  version: number;
  isDeleted?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  groupIds: readonly string[];
  containerId?: string | null;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** At most this many ids per command are reported (a whole re-layout touches everything). */
export const MAX_TOUCHED = 400;

export function versionsOf(els: readonly ActivityEl[]): Map<string, number> {
  return new Map(els.map((e) => [e.id, e.version]));
}

/**
 * Ids of live elements that are new or whose version changed since `before`. A bound label counts as
 * its container (the label is redrawn whenever its shape changes, and the shape is what to show).
 */
export function touchedIds(before: ReadonlyMap<string, number>, after: readonly ActivityEl[]): string[] {
  const live = new Map(after.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const out = new Set<string>();
  for (const e of live.values()) {
    if (before.get(e.id) === e.version) continue;
    const owner = e.containerId && live.has(e.containerId) ? e.containerId : e.id;
    out.add(owner);
    if (out.size >= MAX_TOUCHED) break;
  }
  return [...out];
}

/**
 * Screen-independent boxes to outline: one per outermost group (an icon node, a zone with its
 * title, a stencil), else one per element. Deleted or unknown ids are skipped.
 */
export function unitBoxes(ids: readonly string[], scene: readonly ActivityEl[]): Box[] {
  const live = scene.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  const units = new Map<string, ActivityEl[]>();
  for (const id of ids) {
    const e = byId.get(id);
    if (!e) continue;
    const g = e.groupIds.at(-1);
    const key = g ? `g:${g}` : `e:${e.id}`;
    if (units.has(key)) continue;
    units.set(key, g ? live.filter((m) => m.groupIds.includes(g)) : [e]);
  }
  return [...units.values()].map(boundsOf);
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

/** Whether `inner` lies inside `outer` (with a small margin, in scene px). */
export function contains(outer: Box, inner: Box, margin = 0): boolean {
  return inner.x >= outer.x + margin && inner.y >= outer.y + margin && inner.x + inner.width <= outer.x + outer.width - margin && inner.y + inner.height <= outer.y + outer.height - margin;
}

// ---------- Ask steps ----------

export interface StepRef {
  /** Claude's tool name, e.g. "mcp__mydraw__add_elements". */
  name: string;
  done?: boolean;
  failed?: string;
}

/** The mydraw method a tool name calls ("" for other servers' tools). */
export function methodOfTool(name: string): string {
  const m = /^mcp__mydraw__(.+)$/.exec(name);
  return m ? m[1] : "";
}

/**
 * Which step a command's changes belong to: the oldest unfinished mydraw step calling the same
 * method, else the oldest unfinished mydraw step (a tool may run under another method name), else
 * -1 (the step has not been reported yet: keep the changes until it is).
 */
export function stepForActivity(steps: readonly StepRef[], method: string): number {
  const open = (s: StepRef) => !s.done && !s.failed && !!methodOfTool(s.name);
  const same = steps.findIndex((s) => open(s) && methodOfTool(s.name) === method);
  return same >= 0 ? same : steps.findIndex(open);
}
