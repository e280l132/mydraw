// Align and distribute for the agent (MCP `align` / `distribute`). Pure: works on unit boxes and
// returns how far each unit moves. A unit is what moves as one (a shape with its label, an icon
// node, a group, a zone with its contents); the renderer builds them.
import type { Box } from "./geometry";

export const ALIGN_EDGES = ["left", "center", "right", "top", "middle", "bottom"] as const;
export type AlignEdge = (typeof ALIGN_EDGES)[number];
export type Axis = "horizontal" | "vertical";

export interface UnitBox {
  key: string;
  box: Box;
  /** Pinned (shared/pin.ts): never moves. In align it is the reference the others line up to. */
  pinned?: boolean;
}
export interface UnitMove {
  key: string;
  dx: number;
  dy: number;
}

export function isAlignEdge(v: unknown): v is AlignEdge {
  return typeof v === "string" && (ALIGN_EDGES as readonly string[]).includes(v);
}

export function unionOf(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.width));
  const btm = Math.max(...boxes.map((b) => b.y + b.height));
  return { x, y, width: r - x, height: btm - y };
}

const MOVE_EPS = 0.5;

/** A pinned unit that would have to move: refused with a message (pinned units never move). */
function refusePinnedMoves(units: readonly UnitBox[], moves: readonly UnitMove[], what: string): void {
  const pinned = new Set(units.filter((u) => u.pinned).map((u) => u.key));
  const bad = moves.filter((m) => pinned.has(m.key) && (Math.abs(m.dx) > MOVE_EPS || Math.abs(m.dy) > MOVE_EPS)).map((m) => `"${m.key}"`);
  if (!bad.length) return;
  throw new Error(`can't ${what}: ${bad.join(", ")} ${bad.length === 1 ? "is" : "are"} pinned and would have to move (unpin ${bad.length === 1 ? "it" : "them"} first)`);
}

/**
 * Line every unit up on one edge (or centre line) of `ref` (default: the units' common box). A
 * pinned unit is the reference when no `ref` is given; pinned units that would have to move (two
 * pinned ones that don't line up, or a `ref` elsewhere) make it refuse.
 */
export function alignMoves(units: readonly UnitBox[], edge: AlignEdge, ref?: Box): UnitMove[] {
  if (!units.length) return [];
  const pinned = units.find((u) => u.pinned);
  const r = ref ?? pinned?.box ?? unionOf(units.map((u) => u.box));
  const moves = alignTo(units, edge, r);
  refusePinnedMoves(units, moves, "align");
  return moves;
}

function alignTo(units: readonly UnitBox[], edge: AlignEdge, r: Box): UnitMove[] {
  return units.map(({ key, box: b }) => {
    let dx = 0;
    let dy = 0;
    if (edge === "left") dx = r.x - b.x;
    else if (edge === "right") dx = r.x + r.width - (b.x + b.width);
    else if (edge === "center") dx = r.x + r.width / 2 - (b.x + b.width / 2);
    else if (edge === "top") dy = r.y - b.y;
    else if (edge === "bottom") dy = r.y + r.height - (b.y + b.height);
    else dy = r.y + r.height / 2 - (b.y + b.height / 2);
    return { key, dx, dy };
  });
}

/**
 * Space units evenly along an axis, in their current order (by centre). Without `gap` the first and
 * last stay put and the gaps between neighbours become equal (needs 3+ units, like Excalidraw);
 * with `gap` the first stays put and each next unit starts `gap` px after the previous one ends.
 * Refuses when a pinned unit would have to move (pinned first/last units are fine).
 */
export function distributeMoves(units: readonly UnitBox[], axis: Axis, gap?: number): UnitMove[] {
  const h = axis === "horizontal";
  const start = (b: Box) => (h ? b.x : b.y);
  const size = (b: Box) => (h ? b.width : b.height);
  const sorted = [...units].sort((a, b) => start(a.box) + size(a.box) / 2 - (start(b.box) + size(b.box) / 2) || a.key.localeCompare(b.key));
  if (sorted.length < 2) return sorted.map((u) => ({ key: u.key, dx: 0, dy: 0 }));
  let step = gap;
  if (step === undefined) {
    if (sorted.length < 3) return sorted.map((u) => ({ key: u.key, dx: 0, dy: 0 }));
    const first = sorted[0].box;
    const last = sorted[sorted.length - 1].box;
    const span = start(last) + size(last) - start(first);
    const used = sorted.reduce((s, u) => s + size(u.box), 0);
    step = (span - used) / (sorted.length - 1);
  }
  let at = start(sorted[0].box);
  const moves = sorted.map(({ key, box }) => {
    const d = at - start(box);
    at += size(box) + (step as number);
    return { key, dx: h ? d : 0, dy: h ? 0 : d };
  });
  refusePinnedMoves(units, moves, "distribute");
  return moves;
}

export const SIZE_DIMENSIONS = ["width", "height", "both"] as const;
export type SizeDimension = (typeof SIZE_DIMENSIONS)[number];

export interface SizeChange {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The unit whose size the others take: `to` when given, else a pinned one, else the largest (by
 * area; ties: the first).
 */
export function sizeReference(units: readonly UnitBox[], to?: string): UnitBox | undefined {
  if (to !== undefined) return units.find((u) => u.key === to);
  return units.find((u) => u.pinned) ?? units.reduce<UnitBox | undefined>((best, u) => (!best || u.box.width * u.box.height > best.box.width * best.box.height ? u : best), undefined);
}

/**
 * Make units the same width, height or both as `ref`, each keeping its centre (so a row stays a row).
 * Only units whose size changes are returned. A pinned unit that would change makes it refuse.
 */
export function sameSizeChanges(units: readonly UnitBox[], dimension: SizeDimension, ref: Box): SizeChange[] {
  const out: SizeChange[] = [];
  for (const { key, box: b, pinned } of units) {
    const width = dimension === "height" ? b.width : ref.width;
    const height = dimension === "width" ? b.height : ref.height;
    if (Math.abs(width - b.width) < MOVE_EPS && Math.abs(height - b.height) < MOVE_EPS) continue;
    if (pinned) throw new Error(`can't resize: "${key}" is pinned (unpin it first, or make the others its size)`);
    out.push({ key, x: b.x + (b.width - width) / 2, y: b.y + (b.height - height) / 2, width, height });
  }
  return out;
}
