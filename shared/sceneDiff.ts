// What changed between two versions of a drawing (version history Compare, MCP compare_versions,
// the scrubber's highlight). Pure; tests/sceneDiff.test.ts. Elements are matched by id; Excalidraw's
// bookkeeping (version, nonce, seed, updated, index, bound element lists) is ignored. A label's
// text change counts as a change of its shape.

export interface DiffEl {
  id: string;
  type: string;
  isDeleted?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  angle?: number;
  points?: readonly (readonly [number, number])[];
  text?: string;
  containerId?: string | null;
  customData?: Record<string, unknown> | null;
  [k: string]: unknown;
}

export type ChangeKind = "position" | "size" | "style" | "text" | "properties";

export interface SceneDiff {
  added: string[];
  removed: string[];
  changed: { id: string; what: ChangeKind[] }[];
}

const STYLE_KEYS = ["strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity", "roundness", "fontFamily", "fontSize", "textAlign", "startArrowhead", "endArrowhead", "fileId", "link", "locked"];
/** customData keys that are look, not data (shadows, gradients, dashes, icon colour, ...). */
const LOOK_DATA = /^mydraw(Shadow|Gradient|Dash|FillPattern|TextOutline|IconColor|IconSketch|OriginalSvg|OriginalImage)$/;

const near = (a: number | undefined, b: number | undefined) => Math.abs((a ?? 0) - (b ?? 0)) < 0.5;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function split(data: Record<string, unknown> | null | undefined): { look: Record<string, unknown>; props: Record<string, unknown> } {
  const look: Record<string, unknown> = {};
  const props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data ?? {})) (LOOK_DATA.test(k) ? look : props)[k] = v;
  return { look, props };
}

/** What differs between two versions of one element. */
export function elementChanges(a: DiffEl, b: DiffEl): ChangeKind[] {
  const out: ChangeKind[] = [];
  if (!near(a.x, b.x) || !near(a.y, b.y)) out.push("position");
  if (!near(a.width, b.width) || !near(a.height, b.height) || !near(a.angle, b.angle) || !same(a.points, b.points)) out.push("size");
  const da = split(a.customData);
  const db = split(b.customData);
  if (STYLE_KEYS.some((k) => !same(a[k], b[k])) || !same(da.look, db.look)) out.push("style");
  if ((a.text ?? null) !== (b.text ?? null)) out.push("text");
  if (!same(da.props, db.props)) out.push("properties");
  return out;
}

/** Changes from `before` to `after`. Labels are folded into their shapes. */
export function diffScenes(before: readonly DiffEl[], after: readonly DiffEl[]): SceneDiff {
  const live = (els: readonly DiffEl[]) => new Map(els.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const a = live(before);
  const b = live(after);
  const isLabel = (e: DiffEl, map: Map<string, DiffEl>) => e.type === "text" && !!e.containerId && map.has(e.containerId);
  const added: string[] = [];
  const removed: string[] = [];
  const changed = new Map<string, Set<ChangeKind>>();
  const mark = (id: string, kinds: readonly ChangeKind[]) => {
    if (!kinds.length) return;
    const set = changed.get(id) ?? new Set<ChangeKind>();
    for (const k of kinds) set.add(k);
    changed.set(id, set);
  };
  for (const [id, e] of b) {
    const old = a.get(id);
    if (isLabel(e, b)) {
      // A label: its text (and style) count for its shape; added/removed with it.
      if (old && b.has(e.containerId!) && a.has(e.containerId!)) mark(e.containerId!, elementChanges(old, e).filter((k) => k === "text" || k === "style"));
      else if (!old && a.has(e.containerId!)) mark(e.containerId!, ["text"]);
      continue;
    }
    if (!old) added.push(id);
    else mark(id, elementChanges(old, e));
  }
  for (const [id, e] of a) {
    if (b.has(id)) continue;
    if (isLabel(e, a)) {
      if (b.has(e.containerId!)) mark(e.containerId!, ["text"]);
      continue;
    }
    removed.push(id);
  }
  const order: ChangeKind[] = ["position", "size", "style", "text", "properties"];
  return {
    added,
    removed,
    changed: [...changed].filter(([id]) => b.has(id) && a.has(id)).map(([id, set]) => ({ id, what: order.filter((k) => set.has(k)) })),
  };
}

/** "3 added, 1 removed, 2 changed" (or "no changes"). */
export function diffSummary(d: SceneDiff): string {
  const parts = [d.added.length && `${d.added.length} added`, d.removed.length && `${d.removed.length} removed`, d.changed.length && `${d.changed.length} changed`].filter(Boolean);
  return parts.length ? parts.join(", ") : "no changes";
}
