// Swimlanes (plan-upgrades item 24): a pool split into lanes. The pool is a zone (rectangle + title,
// `customData.mydrawPool = {orientation}`); each lane is a zone nested in it (kind "lane",
// `customData.mydrawLaneOf = poolId`), so membership, moving, folding, exports and the agent's zone
// tools all work on lanes as they do on zones.
//
// The geometry is the source of truth: lane order and sizes are read from the lane rectangles, never
// stored, so Excalidraw's undo (which restores geometry, not customData) always leaves a valid pool.
// `reconcilePool` turns a pool whose lanes no longer tile it (a lane was resized, dragged, folded,
// deleted, or a shape grew past a lane's edge) into a tiled layout again. Pure; the scene side is
// web/src/swimlaneOps.ts. Tested in tests/swimlanes.test.ts.
//
// Orientation "horizontal" = lanes are rows stacked top to bottom (the main axis is y); "vertical" =
// lanes are columns side by side (main axis x). The pool's title strip (`header`) is always on top.

export type PoolOrientation = "horizontal" | "vertical";
export const POOL_ORIENTATIONS: readonly PoolOrientation[] = ["horizontal", "vertical"];
export const POOL_KEY = "mydrawPool";
export const LANE_OF_KEY = "mydrawLaneOf";

/** Smallest lane along the main axis, smallest pool across it. */
export const MIN_LANE = 80;
export const MIN_CROSS = 160;
/** Room kept between a lane's contents and its far edges. */
export const LANE_PAD = 24;
export const MIN_LANES = 1;
export const MAX_LANES = 20;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LaneSize {
  id: string;
  size: number;
}

/** A tiled pool: top-left, title strip height, size across the lanes, lanes in order. */
export interface PoolLayout {
  orientation: PoolOrientation;
  x: number;
  y: number;
  header: number;
  cross: number;
  lanes: LaneSize[];
}

export const isOrientation = (v: unknown): v is PoolOrientation => v === "horizontal" || v === "vertical";

/** Default sizes for a new pool: lane size along the main axis and the size across. */
export function defaultSizes(orientation: PoolOrientation): { lane: number; cross: number } {
  return orientation === "horizontal" ? { lane: 160, cross: 760 } : { lane: 240, cross: 480 };
}

// ---------- axes ----------

const H = (o: PoolOrientation) => o === "horizontal";
/** Start / size of a box along the main axis (the one lanes are stacked on). */
export const mainStart = (o: PoolOrientation, b: Box) => (H(o) ? b.y : b.x);
export const mainSize = (o: PoolOrientation, b: Box) => (H(o) ? b.height : b.width);
export const crossStart = (o: PoolOrientation, b: Box) => (H(o) ? b.x : b.y);
export const crossSize = (o: PoolOrientation, b: Box) => (H(o) ? b.width : b.height);

/** The pool's box and each lane's box. */
export function poolBoxes(l: PoolLayout): { pool: Box; lanes: Map<string, Box> } {
  const total = l.lanes.reduce((s, x) => s + x.size, 0);
  const lanes = new Map<string, Box>();
  let off = 0;
  for (const lane of l.lanes) {
    lanes.set(
      lane.id,
      H(l.orientation)
        ? { x: l.x, y: l.y + l.header + off, width: l.cross, height: lane.size }
        : { x: l.x + off, y: l.y + l.header, width: lane.size, height: l.cross },
    );
    off += lane.size;
  }
  const pool = H(l.orientation) ? { x: l.x, y: l.y, width: l.cross, height: l.header + total } : { x: l.x, y: l.y, width: total, height: l.header + l.cross };
  return { pool, lanes };
}

/** A new pool's layout at (x, y). */
export function newPool(o: { orientation: PoolOrientation; x: number; y: number; header: number; ids: string[]; laneSize?: number; cross?: number }): PoolLayout {
  const d = defaultSizes(o.orientation);
  const size = Math.max(MIN_LANE, o.laneSize ?? d.lane);
  return { orientation: o.orientation, x: o.x, y: o.y, header: o.header, cross: Math.max(MIN_CROSS, o.cross ?? d.cross), lanes: o.ids.map((id) => ({ id, size })) };
}

/** The lane under a scene point (null outside every lane). */
export function laneAt(l: PoolLayout, x: number, y: number): string | null {
  for (const [id, b] of poolBoxes(l).lanes) if (x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height) return id;
  return null;
}

// ---------- edits (later lanes shift) ----------

const indexOf = (l: PoolLayout, id: string) => {
  const i = l.lanes.findIndex((x) => x.id === id);
  if (i < 0) throw new Error(`"${id}" is not a lane of this pool`);
  return i;
};

/** Resize one lane along the main axis; the lanes after it shift. */
export function resizeLane(l: PoolLayout, id: string, size: number): PoolLayout {
  const i = indexOf(l, id);
  return { ...l, lanes: l.lanes.map((x, j) => (j === i ? { ...x, size: Math.max(MIN_LANE, size) } : x)) };
}

/** Insert a lane at `index` (0 = first); the lanes from there on shift. */
export function insertLane(l: PoolLayout, index: number, id: string, size?: number): PoolLayout {
  if (l.lanes.length >= MAX_LANES) throw new Error(`a pool has at most ${MAX_LANES} lanes`);
  const at = Math.max(0, Math.min(l.lanes.length, Math.round(index)));
  const avg = l.lanes.length ? l.lanes.reduce((s, x) => s + x.size, 0) / l.lanes.length : defaultSizes(l.orientation).lane;
  const lanes = [...l.lanes];
  lanes.splice(at, 0, { id, size: Math.max(MIN_LANE, size ?? Math.round(avg)) });
  return { ...l, lanes };
}

/** Remove a lane; the lanes after it close the gap. The last lane can't be removed. */
export function removeLane(l: PoolLayout, id: string): PoolLayout {
  const i = indexOf(l, id);
  if (l.lanes.length <= MIN_LANES) throw new Error("a pool needs at least one lane (delete the pool instead)");
  return { ...l, lanes: l.lanes.filter((_, j) => j !== i) };
}

/** Move a lane to position `to` (clamped). */
export function moveLane(l: PoolLayout, id: string, to: number): PoolLayout {
  const i = indexOf(l, id);
  const lanes = [...l.lanes];
  const [lane] = lanes.splice(i, 1);
  lanes.splice(Math.max(0, Math.min(lanes.length, Math.round(to))), 0, lane);
  return { ...l, lanes };
}

/** Switch rows <-> columns, keeping lane sizes (sizes across become the old size along). */
export function reorient(l: PoolLayout, orientation: PoolOrientation): PoolLayout {
  if (orientation === l.orientation) return l;
  const d = defaultSizes(orientation);
  return { ...l, orientation, cross: Math.max(MIN_CROSS, d.cross), lanes: l.lanes.map((x) => ({ ...x, size: Math.max(MIN_LANE, d.lane) })) };
}

// ---------- reconcile after a change by hand ----------

export interface LaneState {
  id: string;
  /** Where the lane rectangle is now. */
  box: Box;
  /** Where it was after the last reconcile (absent for a new lane). */
  prev?: Box;
  /** Folded (item 23): it keeps its folded size and does not set the size across. */
  folded?: boolean;
  /** Bounding box of what is in the lane now (null / absent = empty). */
  content?: Box | null;
}

export interface ReconcileInput {
  orientation: PoolOrientation;
  header: number;
  pool: Box;
  poolPrev?: Box;
  lanes: LaneState[];
}

export interface ReconcileResult {
  layout: PoolLayout;
  pool: Box;
  boxes: Map<string, Box>;
  /**
   * Per lane, the box its contents are measured from: a lane that was resized keeps its contents
   * where they were (its previous box), any other lane carries them (its current box). Contents
   * move by (new box - base) on both axes.
   */
  base: Map<string, Box>;
  /** Something has to change (false = the pool is tiled already). */
  changed: boolean;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
const sameBox = (a: Box, b: Box) => near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height);
const sameSize = (a: Box, b: Box) => near(a.width, b.width) && near(a.height, b.height);

/**
 * Tile a pool again. Rules: lane order by position along the main axis (a lane dragged past another
 * swaps with it; a resized lane keeps its place); each lane keeps its own size along (min MIN_LANE)
 * and grows to hold its contents; the size across comes from a lane resized across, else from the
 * pool (resized or not); a pool resized along gives / takes the difference to its last lane. The
 * pool keeps its top-left (a lane resized across from its start edge moves it).
 */
export function reconcilePool(input: ReconcileInput): ReconcileResult {
  const o = input.orientation;
  const header = Math.max(0, input.header);
  const lanes = input.lanes.map((l) => {
    const resized = !!l.prev && !sameSize(l.box, l.prev);
    return { ...l, resized, base: resized ? l.prev! : l.box };
  });
  // Order: a resized lane by where it was, a dragged lane by where it is now.
  const order = [...lanes].sort((a, b) => {
    const ka = mainStart(o, a.base) + mainSize(o, a.base) / 2;
    const kb = mainStart(o, b.base) + mainSize(o, b.base) / 2;
    return ka - kb;
  });
  const sizes = order.map((l) => (l.folded ? Math.max(1, mainSize(o, l.box)) : Math.max(MIN_LANE, mainSize(o, l.box))));

  // Size across.
  const poolCross = (b: Box) => (H(o) ? b.width : b.height - header);
  const poolCrossStart = (b: Box) => (H(o) ? b.x : b.y + header);
  const acrossChanged = order.find((l) => !l.folded && l.prev && !near(crossSize(o, l.box), crossSize(o, l.prev)));
  let cStart: number;
  let cross: number;
  if (acrossChanged) {
    cStart = crossStart(o, acrossChanged.box);
    cross = crossSize(o, acrossChanged.box);
  } else {
    cStart = poolCrossStart(input.pool);
    cross = poolCross(input.pool);
  }
  // The pool resized along the main axis (no lane resized): the last open lane takes the difference.
  const anyResized = lanes.some((l) => l.resized);
  if (!anyResized && input.poolPrev && !near(mainSize(o, input.pool), mainSize(o, input.poolPrev))) {
    const total = sizes.reduce((s, x) => s + x, 0);
    const want = mainSize(o, input.pool) - (H(o) ? header : 0);
    for (let i = order.length - 1; i >= 0; i--) {
      if (order[i].folded) continue;
      sizes[i] = Math.max(MIN_LANE, sizes[i] + (want - total));
      break;
    }
  }
  // Grow to fit contents (measured from each lane's base box, which they move with).
  for (let i = 0; i < order.length; i++) {
    const l = order[i];
    if (l.folded || !l.content) continue;
    const needMain = mainStart(o, l.content) + mainSize(o, l.content) - mainStart(o, l.base) + LANE_PAD;
    const needCross = crossStart(o, l.content) + crossSize(o, l.content) - crossStart(o, l.base) + LANE_PAD;
    sizes[i] = Math.max(sizes[i], Math.ceil(needMain));
    cross = Math.max(cross, Math.ceil(needCross));
  }
  cross = Math.max(MIN_CROSS, cross);

  const layout: PoolLayout = {
    orientation: o,
    x: H(o) ? cStart : input.pool.x,
    y: H(o) ? input.pool.y : cStart - header,
    header,
    cross,
    lanes: order.map((l, i) => ({ id: l.id, size: sizes[i] })),
  };
  const { pool, lanes: boxes } = poolBoxes(layout);
  // A folded lane keeps its own size across too (folding shrinks a column's height).
  for (const l of order) {
    if (!l.folded) continue;
    const b = boxes.get(l.id)!;
    boxes.set(l.id, H(o) ? { ...b, width: l.box.width } : { ...b, height: l.box.height });
  }
  const changed = !sameBox(pool, input.pool) || lanes.some((l) => !sameBox(boxes.get(l.id)!, l.box));
  return { layout, pool, boxes, base: new Map(lanes.map((l) => [l.id, l.base])), changed };
}

/** The layout of a pool that is tiled already (lanes read in order, sizes as drawn). */
export function readLayout(orientation: PoolOrientation, header: number, pool: Box, lanes: readonly { id: string; box: Box; folded?: boolean }[]): PoolLayout {
  return reconcilePool({ orientation, header, pool, lanes: lanes.map((l) => ({ id: l.id, box: l.box, folded: l.folded })) }).layout;
}

/** How far each lane's contents move: new box - base box. */
export function laneDeltas(base: ReadonlyMap<string, Box>, next: ReadonlyMap<string, Box>): Map<string, { dx: number; dy: number }> {
  const out = new Map<string, { dx: number; dy: number }>();
  for (const [id, b] of next) {
    const a = base.get(id);
    if (a) out.set(id, { dx: b.x - a.x, dy: b.y - a.y });
  }
  return out;
}

// ---------- draw.io ----------

/**
 * Orientation of a draw.io pool from its lanes' boxes (stacked top to bottom = horizontal), or null
 * when fewer than two lanes are given and the style says nothing.
 */
export function orientationOfLanes(lanes: readonly Box[], horizontalStack?: string): PoolOrientation | null {
  if (horizontalStack === "0") return "horizontal";
  if (horizontalStack === "1") return "vertical";
  if (lanes.length < 2) return null;
  const xs = lanes.map((b) => b.x + b.width / 2);
  const ys = lanes.map((b) => b.y + b.height / 2);
  const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
  return spread(ys) >= spread(xs) ? "horizontal" : "vertical";
}
