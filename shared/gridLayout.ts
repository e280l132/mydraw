// Grid zones: rows x columns, e.g. tiers (public / web / app / data subnets) x availability zones.
// ELK can nest zones but cannot line up rows across columns, so a grid is laid out here and enters
// the ELK graph as one fixed-size node. Pure (no DOM), used by build_diagram (web/src/agent/diagram.ts).
import { alignedPorts, routeAround, portPoint } from "./avoidRoute";
import { coreSegments, runsCross, runsOverlap, type Seg } from "./diagramQuality";
import type { Box, Point } from "./geometry";
import { ELBOW_GAP, type Side } from "./routing";
import type { ZoneKind } from "./zoneKinds";

export interface GridBand {
  id: string;
  label?: string;
  kind?: ZoneKind;
}

export interface DiagramGrid {
  id: string;
  /** Title of the whole grid (drawn as a zone around it); none = no outer zone. */
  label?: string;
  /** Zone the grid sits in (e.g. the VPC). */
  parent?: string;
  /** Tiers, top to bottom (cells are drawn per column, titled with the row's label). */
  rows: GridBand[];
  /** Columns, left to right (availability zones: dashed bands across every row). */
  columns: GridBand[];
  /** Cell titles that differ from the row label, by "row/column" (e.g. "Public subnet 10.0.1.0/24"). */
  cells?: Record<string, string>;
}

/**
 * A node in the grid: its row and column. `col: null` = across the whole row (a load balancer
 * spanning AZ columns), `row: null` = across the whole column (spanning AZ rows when the tiers are
 * the columns). Not both.
 */
export interface GridNodeIn {
  id: string;
  width: number;
  height: number;
  row: string | null;
  col: string | null;
}

export interface GridLayoutOptions {
  /** Height of a zone title strip (column bands and cells). */
  titleHeight: (label: string | undefined) => number;
  /** Width a title needs. */
  titleWidth: (label: string | undefined) => number;
  /** Space between nodes in a cell (default 48). */
  gap?: number;
  /** Padding inside cells (default 20). */
  pad?: number;
  /** Arrows between the grid's nodes: nodes in a cell are ordered to keep them short and uncrossed. */
  edges?: readonly GridEdgeIn[];
  /** Where a cell title's text ends, from the cell's left edge (default: no title lanes kept free). */
  titleTextEnd?: (label: string | undefined) => number;
}

/** An arrow between two of the grid's nodes; `weight` 2 for the main path, 1 normal, 0.5 secondary. */
export interface GridEdgeIn {
  from: string;
  to: string;
  weight?: number;
}

export interface GridLayout {
  width: number;
  height: number;
  /** Boxes relative to the grid's top-left corner. */
  nodes: Map<string, Box>;
  /** Column bands (full height). */
  columns: Map<string, Box>;
  /** Cells by "row/column". */
  cells: Map<string, Box>;
}

export const cellKey = (row: string, col: string) => `${row}/${col}`;

/** Zone ids a grid adds to the diagram: the outer zone (when labelled), one per column, one per cell. */
export function gridZoneIds(g: DiagramGrid): { outer: string | null; column: (c: string) => string; cell: (r: string, c: string) => string } {
  return {
    outer: g.label ? g.id : null,
    column: (c) => `${g.id}.${c}`,
    cell: (r, c) => `${g.id}.${r}.${c}`,
  };
}

// Parse a node's `cell` against the grid: "row/column", "row/*" across the row, "*/column" across the column.
export function parseCell(cell: string, g: DiagramGrid): { row: string | null; col: string | null } {
  const m = /^([^/]+)\/([^/]+)$/.exec(cell.trim());
  if (!m) throw new Error(`cell "${cell}" must be "row/column" ("row/*" across a row, "*/column" across a column)`);
  const [, row, col] = m;
  if (row === "*" && col === "*") throw new Error(`cell "${cell}": give a row or a column`);
  if (row !== "*" && !g.rows.some((r) => r.id === row)) throw new Error(`cell "${cell}": no row "${row}" in grid ${g.id} (rows: ${g.rows.map((r) => r.id).join(", ")})`);
  if (col !== "*" && !g.columns.some((c) => c.id === col)) throw new Error(`cell "${cell}": no column "${col}" in grid ${g.id} (columns: ${g.columns.map((c) => c.id).join(", ")})`);
  return { row: row === "*" ? null : row, col: col === "*" ? null : col };
}

/**
 * Lay out a grid. Each column is a band as tall as the grid (title on top); in it each row has a
 * cell box. Nodes of a cell sit in one line, centred. Row heights are the tallest cell of the row,
 * column widths the widest cell of the column, so rows and columns line up.
 *
 * Spanning nodes: with an even number of columns a row-spanning node sits in the gap between the
 * two middle columns, level with the row's nodes (the way AWS diagrams draw a load balancer across
 * two AZs); with an odd number, in a strip above the row. Column-spanning nodes likewise sit in the
 * gap between the two middle rows, or in a strip at the top of the column.
 *
 * Empty cells of a row (or column) that holds nothing but spanning nodes are drawn short, beside
 * those nodes, instead of as tall empty boxes. With `edges`, the nodes of each cell are put in the
 * order that keeps the arrows between them shortest and uncrossed (counterparts line up across AZs).
 */
export function layoutGrid(g: DiagramGrid, nodes: readonly GridNodeIn[], o: GridLayoutOptions): GridLayout {
  const edges = (o.edges ?? []).filter((e) => e.from !== e.to);
  if (!edges.length || nodes.length < 3) return placeGrid(g, nodes, o);
  return placeGrid(g, orderNodes(g, nodes, o, edges), o);
}

/** How costly a grid's arrows look with straight lines between node centres (lower is better). */
export function gridOrderCost(lay: GridLayout, edges: readonly GridEdgeIn[]): number {
  const segs: { a: Point; b: Point; from: string; to: string }[] = [];
  let cost = 0;
  const mid = (b: Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  for (const e of edges) {
    const p = lay.nodes.get(e.from);
    const q = lay.nodes.get(e.to);
    if (!p || !q) continue;
    const w = e.weight ?? 1;
    const a = mid(p);
    const b = mid(q);
    // Longer arrows, and arrows that cannot be straight, cost more.
    cost += w * (0.2 * (Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) + (Math.abs(a.x - b.x) > 4 && Math.abs(a.y - b.y) > 4 ? 30 : 0));
    // A node in the way means a detour.
    for (const [id, box] of lay.nodes) if (id !== e.from && id !== e.to && lineHitsBox(a, b, box)) cost += 120 * w;
    segs.push({ a, b, from: e.from, to: e.to });
  }
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i];
      const t = segs[j];
      if (s.from === t.from || s.from === t.to || s.to === t.from || s.to === t.to) continue;
      if (linesCross(s.a, s.b, t.a, t.b)) cost += 150;
    }
  }
  return cost;
}

const MAX_PERMUTE = 5;

/** Reorder the nodes of each cell (and of each spanning line) for the cheapest arrows; a few sweeps. */
function orderNodes(g: DiagramGrid, nodes: readonly GridNodeIn[], o: GridLayoutOptions, edges: readonly GridEdgeIn[]): GridNodeIn[] {
  let order = [...nodes];
  const groupKey = (n: GridNodeIn) => `${n.row ?? "*"}/${n.col ?? "*"}`;
  const keys = [...new Set(order.map(groupKey))].filter((k) => order.filter((n) => groupKey(n) === k).length > 1);
  if (!keys.length) return order;
  let best = gridOrderCost(placeGrid(g, order, o), edges);
  for (let sweep = 0; sweep < 4; sweep++) {
    let improved = false;
    for (const k of keys) {
      const slots = order.map((n, i) => (groupKey(n) === k ? i : -1)).filter((i) => i >= 0);
      const members = slots.map((i) => order[i]);
      for (const perm of orderings(members.length)) {
        const next = [...order];
        perm.forEach((m, si) => (next[slots[si]] = members[m]));
        const c = gridOrderCost(placeGrid(g, next, o), edges);
        if (c < best - 1e-6) {
          best = c;
          order = next;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return order;
}

/** Orderings of n items to try: every permutation for a few, else each single swap. */
function orderings(n: number): number[][] {
  const id = [...Array(n).keys()];
  if (n > MAX_PERMUTE) {
    const out: number[][] = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) out.push(id.map((v) => (v === i ? j : v === j ? i : v)));
    return out;
  }
  const out: number[][] = [];
  const walk = (rest: number[], acc: number[]) => {
    if (!rest.length) return out.push(acc);
    rest.forEach((v, i) => walk([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, v]));
  };
  walk(id, []);
  return out;
}

function lineHitsBox(a: Point, b: Point, r: Box): boolean {
  // Sample the segment: boxes are big compared with the step.
  const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 8));
  for (let i = 1; i < n; i++) {
    const x = a.x + ((b.x - a.x) * i) / n;
    const y = a.y + ((b.y - a.y) * i) / n;
    if (x > r.x + 2 && x < r.x + r.width - 2 && y > r.y + 2 && y < r.y + r.height - 2) return true;
  }
  return false;
}

function linesCross(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const d = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = d(q1, q2, p1);
  const d2 = d(q1, q2, p2);
  const d3 = d(p1, p2, q1);
  const d4 = d(p1, p2, q2);
  return ((d1 > 1e-6 && d2 < -1e-6) || (d1 < -1e-6 && d2 > 1e-6)) && ((d3 > 1e-6 && d4 < -1e-6) || (d3 < -1e-6 && d4 > 1e-6));
}

function placeGrid(g: DiagramGrid, nodes: readonly GridNodeIn[], o: GridLayoutOptions): GridLayout {
  const gap = o.gap ?? 48;
  const pad = o.pad ?? 20;
  const inset = 14; // cell inside its column band
  const colGap = 24;
  const rowGap = 16;
  const spanMargin = 36; // around a node placed in a gap
  const nC = g.columns.length;
  const nR = g.rows.length;
  const midCol = nC >= 2 && nC % 2 === 0 ? nC / 2 - 1 : -1; // gap after this column holds row-spanning nodes
  const midRow = nR >= 2 && nR % 2 === 0 ? nR / 2 - 1 : -1;
  const cellTitle = (r: GridBand, c: GridBand) => g.cells?.[cellKey(r.id, c.id)] ?? r.label;
  const colTitleH = Math.max(0, ...g.columns.map((c) => o.titleHeight(c.label)));

  const inCell = (r: string, c: string) => nodes.filter((n) => n.row === r && n.col === c);
  const rowSpan = (r: string) => nodes.filter((n) => n.row === r && n.col === null);
  const colSpan = (c: string) => nodes.filter((n) => n.col === c && n.row === null);
  const lineWidth = (list: readonly GridNodeIn[]) => list.reduce((s, n) => s + n.width, 0) + gap * Math.max(0, list.length - 1);
  const lineHeight = (list: readonly GridNodeIn[]) => Math.max(0, ...list.map((n) => n.height));
  // A row / column with spanning nodes and nothing in its cells: its cells are drawn short.
  const emptyRow = (r: string) => rowSpan(r).length > 0 && g.columns.every((c) => !inCell(r, c.id).length);
  const emptyCol = (c: string) => colSpan(c).length > 0 && g.rows.every((r) => !inCell(r.id, c).length);
  const shortH = (r: GridBand, c: GridBand) => o.titleHeight(cellTitle(r, c)) + pad + 8;

  // Cell sizes (content only, without the inset).
  const cellW = new Map<string, number>();
  const cellH = new Map<string, number>();
  for (const r of g.rows) {
    for (const c of g.columns) {
      const list = inCell(r.id, c.id);
      const title = cellTitle(r, c);
      cellW.set(cellKey(r.id, c.id), Math.max(140, lineWidth(list) + pad * 2, o.titleWidth(title)));
      cellH.set(cellKey(r.id, c.id), o.titleHeight(title) + (list.length ? lineHeight(list) + pad * 2 : pad * 2));
    }
  }
  const rowTitleH = (r: GridBand) => Math.max(...g.columns.map((c) => o.titleHeight(cellTitle(r, c))));

  // Column widths, and the gaps between columns (the middle one may hold row-spanning nodes).
  const colW = g.columns.map((c) => Math.max(o.titleWidth(c.label), ...g.rows.map((r) => cellW.get(cellKey(r.id, c.id))! + inset * 2), lineWidth(colSpan(c.id)) + pad * 2));
  // Columns with arrows going up or down between their cells: those arrows enter the nodes from
  // above, through the cell's title strip, so each cell's first node starts right of the title text
  // (the column widens instead). The same start in every cell keeps counterparts lined up.
  const laneStart = new Map<string, number>();
  if (o.titleTextEnd) {
    const at = new Map(nodes.map((n) => [n.id, n]));
    const vertical = new Set<string>();
    for (const e of o.edges ?? []) {
      const a = at.get(e.from);
      const b = at.get(e.to);
      if (!a || !b || a.row === b.row) continue;
      for (const [p, q] of [[a, b], [b, a]] as const) if (p.col !== null && (q.col === null || q.col === p.col)) vertical.add(p.col);
    }
    g.columns.forEach((c, ci) => {
      if (!vertical.has(c.id)) return;
      let start = 0;
      for (const r of g.rows) {
        const list = inCell(r.id, c.id);
        if (list.length) start = Math.max(start, o.titleTextEnd!(cellTitle(r, c)) + 18 - list[0].width / 2);
      }
      if (start <= 0) return;
      laneStart.set(c.id, start);
      const cw = colW[ci] - inset * 2;
      for (const r of g.rows) {
        const L = lineWidth(inCell(r.id, c.id));
        if (L && start > (cw - L) / 2) colW[ci] = Math.max(colW[ci], start + L + (cw - L) / 2 + inset * 2);
      }
    });
  }
  const colGaps = g.columns.map(() => colGap);
  if (midCol >= 0) for (const r of g.rows) colGaps[midCol] = Math.max(colGaps[midCol], lineWidth(rowSpan(r.id)) + spanMargin * 2);
  const totalCols = () => colW.reduce((s, w) => s + w, 0) + colGaps.slice(0, nC - 1).reduce((s, w) => s + w, 0);
  // Odd column count: row-spanning nodes in a strip above the row; the row must be wide enough.
  if (midCol < 0) {
    for (const r of g.rows) {
      const need = lineWidth(rowSpan(r.id)) + pad * 2;
      const have = totalCols();
      if (need > have && nC) for (let i = 0; i < nC; i++) colW[i] += (need - have) / nC;
    }
  }
  const stripH = (r: GridBand) => (midCol < 0 && rowSpan(r.id).length ? lineHeight(rowSpan(r.id)) + rowGap * 2 : 0);

  // Row heights; a row with nodes in the middle column gap is at least tall enough for them.
  const rowH = g.rows.map((r) => {
    const cells = Math.max(...g.columns.map((c) => cellH.get(cellKey(r.id, c.id))!));
    const inline = midCol >= 0 && rowSpan(r.id).length ? rowTitleH(r) + lineHeight(rowSpan(r.id)) + pad * 2 : 0;
    return Math.max(cells, inline);
  });
  // Column-spanning nodes: the gap between the middle rows, or a strip at the top of every column.
  // A column with empty cells keeps its spanning nodes between its (short) cells when they fit there.
  const between = (c: GridBand) =>
    midRow >= 0 && emptyCol(c.id) && rowH[midRow] - shortH(g.rows[midRow], c) + rowH[midRow + 1] - shortH(g.rows[midRow + 1], c) + rowGap >= lineHeight(colSpan(c.id)) + spanMargin;
  const rowGaps = g.rows.map(() => rowGap);
  if (midRow >= 0) for (const c of g.columns) if (!between(c)) rowGaps[midRow] = Math.max(rowGaps[midRow], lineHeight(colSpan(c.id)) + spanMargin * 2);
  const topStrip = midRow < 0 ? Math.max(0, ...g.columns.map((c) => (colSpan(c.id).length ? lineHeight(colSpan(c.id)) + rowGap * 2 : 0))) : 0;

  const width = totalCols();
  const height =
    colTitleH + rowGap + topStrip + g.rows.reduce((s, r, i) => s + stripH(r) + rowH[i], 0) + rowGaps.slice(0, nR - 1).reduce((s, w) => s + w, 0) + rowGap;

  const columns = new Map<string, Box>();
  const colX: number[] = [];
  let x = 0;
  g.columns.forEach((c, i) => {
    colX.push(x);
    columns.set(c.id, { x, y: 0, width: colW[i], height });
    x += colW[i] + colGaps[i];
  });

  const cells = new Map<string, Box>();
  const out = new Map<string, Box>();
  const placeLine = (list: readonly GridNodeIn[], cx: number, cy: number) => {
    let nx = cx - lineWidth(list) / 2;
    for (const n of list) {
      out.set(n.id, { x: nx, y: cy - n.height / 2, width: n.width, height: n.height });
      nx += n.width + gap;
    }
  };
  let y = colTitleH + rowGap;
  if (topStrip) for (const [i, c] of g.columns.entries()) placeLine(colSpan(c.id), colX[i] + colW[i] / 2, y + topStrip / 2);
  y += topStrip;
  g.rows.forEach((r, ri) => {
    const sh = stripH(r);
    if (sh) placeLine(rowSpan(r.id), width / 2, y + sh / 2);
    const top = y + sh;
    const h = rowH[ri];
    const th = rowTitleH(r);
    const lineY = top + th + (h - th) / 2;
    g.columns.forEach((c, ci) => {
      let box = { x: colX[ci] + inset, y: top, width: colW[ci] - inset * 2, height: h };
      if (!inCell(r.id, c.id).length && (emptyRow(r.id) || emptyCol(c.id))) {
        // Short: level with the row's spanning nodes, or against the outer edge of a column whose
        // spanning nodes sit between its cells.
        const sH = Math.min(h, shortH(r, c));
        const sy = emptyRow(r.id) && midCol >= 0 ? lineY - sH / 2 + th / 2 : between(c) ? (ri <= midRow ? top : top + h - sH) : top + (h - sH) / 2;
        box = { ...box, y: Math.max(top, Math.min(top + h - sH, sy)), height: sH };
      }
      cells.set(cellKey(r.id, c.id), box);
      const list = inCell(r.id, c.id);
      const L = lineWidth(list);
      const start = Math.max((box.width - L) / 2, laneStart.get(c.id) ?? 0);
      placeLine(list, box.x + start + L / 2, box.y + th + (box.height - th) / 2);
    });
    if (midCol >= 0 && rowSpan(r.id).length) placeLine(rowSpan(r.id), colX[midCol] + colW[midCol] + colGaps[midCol] / 2, lineY);
    y = top + h;
    if (ri < nR - 1) {
      if (ri === midRow) for (const [i, c] of g.columns.entries()) if (!between(c)) placeLine(colSpan(c.id), colX[i] + colW[i] / 2, y + rowGaps[ri] / 2);
      y += rowGaps[ri];
    }
  });
  // Spanning nodes between a column's short cells: in the middle of the free space.
  if (midRow >= 0) {
    for (const [i, c] of g.columns.entries()) {
      if (!between(c)) continue;
      const upper = cells.get(cellKey(g.rows[midRow].id, c.id))!;
      const lower = cells.get(cellKey(g.rows[midRow + 1].id, c.id))!;
      placeLine(colSpan(c.id), colX[i] + colW[i] / 2, (upper.y + upper.height + lower.y) / 2);
    }
  }
  return { width, height, nodes: out, columns, cells };
}

const SIDES: readonly Side[] = ["right", "left", "bottom", "top"];
/** Positions along a side, used in turn so arrows leaving one side don't share a port. */
const SLOTS = [0.5, 0.3, 0.7, 0.18, 0.82];

/** What a route costs against routes already drawn: crossing one, and running along one (worse). */
const CROSS_COST = 60;
const ALONG_COST = 400;

function softCost(points: readonly Point[], others: readonly (readonly Seg[])[]): number {
  const mine = coreSegments(points);
  let c = 0;
  for (const segs of others) {
    for (const p of mine) {
      for (const q of segs) {
        if (runsOverlap(p, q)) c += ALONG_COST;
        else if (runsCross(p, q)) c += CROSS_COST;
      }
    }
  }
  return c;
}

/**
 * An orthogonal route from box `a` to box `b` that keeps clear of `obstacles` (and, more tightly,
 * of `walls`): every pair of sides is tried, with straight ports when the sides face each other,
 * and the cheapest clear route wins; `others` (routes already drawn) make crossing or running along
 * them cost extra. `slot(box id, side)` gives the port position along a side (default the middle).
 */
export function routeBetweenBoxes(
  a: Box,
  b: Box,
  obstacles: readonly Box[],
  slot: (end: "a" | "b", side: Side) => number = () => 0.5,
  opts: { walls?: readonly Box[]; others?: readonly (readonly Seg[])[] } = {},
): { points: Point[]; startSide: Side; endSide: Side; cost: number; soft: number } {
  let best: { points: Point[]; cost: number; soft: number; startSide: Side; endSide: Side } | null = null;
  const others = opts.others ?? [];
  for (const s of SIDES) {
    for (const t of SIDES) {
      const ports = [{ start: portPoint(a, s, slot("a", s), ELBOW_GAP), end: portPoint(b, t, slot("b", t), ELBOW_GAP) }];
      const al = alignedPorts(a, s, b, t, 0.5, { explicit: false, gap: ELBOW_GAP });
      if (al.straight) ports.unshift({ start: al.start, end: al.end });
      for (const p of ports) {
        const r = routeAround({ start: p.start, startSide: s, end: p.end, endSide: t, startBox: a, endBox: b, obstacles, walls: opts.walls });
        const soft = others.length ? softCost(r.points, others) : 0;
        const cost = r.cost + (r.ok ? 0 : 100000) + soft;
        if (!best || cost < best.cost) best = { points: r.points, cost, soft, startSide: s, endSide: t };
      }
    }
  }
  return best!;
}

/** An arrow to route; `weight` orders them (main path first) and scales what it costs. */
export interface GridRouteEdge {
  id: string;
  from: string;
  to: string;
  weight?: number;
}

/**
 * Routes for arrows the ELK layout could not route (those touching a grid). Main-path arrows go
 * first, then shorter ones; each avoids every other node and the `walls` (zone titles), and is
 * charged for crossing or running along arrows already routed. Ends take the next free port
 * position on a side so arrows leaving one side fan out. Then each arrow is taken up and routed
 * again against all the others (twice), and kept when that is cheaper.
 */
export function routeEdges(edges: readonly GridRouteEdge[], boxes: ReadonlyMap<string, Box>, walls: readonly Box[] = []): Map<string, Point[]> {
  const mid = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  const span = (e: GridRouteEdge) => {
    const a = boxes.get(e.from);
    const b = boxes.get(e.to);
    return a && b ? Math.abs(mid(a).x - mid(b).x) + Math.abs(mid(a).y - mid(b).y) : 0;
  };
  const list = edges.filter((e) => boxes.has(e.from) && boxes.has(e.to)).sort((p, q) => (q.weight ?? 1) - (p.weight ?? 1) || span(p) - span(q));
  const used = new Map<string, number>();
  const key = (id: string, side: Side) => `${id}|${side}`;
  const routes = new Map<string, { points: Point[]; segs: Seg[]; cost: number; soft: number; sides: [Side, Side] }>();

  const route = (e: GridRouteEdge) => {
    const a = boxes.get(e.from)!;
    const b = boxes.get(e.to)!;
    const obstacles = [...boxes].filter(([id]) => id !== e.from && id !== e.to).map(([, box]) => box);
    const ws = walls.filter((w) => !overlaps(w, a) && !overlaps(w, b));
    const slot = (end: "a" | "b", side: Side) => SLOTS[Math.min(used.get(key(end === "a" ? e.from : e.to, side)) ?? 0, SLOTS.length - 1)];
    const others = [...routes].filter(([id]) => id !== e.id).map(([, r]) => r.segs);
    const r = routeBetweenBoxes(a, b, obstacles, slot, { walls: ws, others });
    return { points: r.points, segs: coreSegments(r.points), cost: r.cost, soft: r.soft, sides: [r.startSide, r.endSide] as [Side, Side] };
  };
  const take = (e: GridRouteEdge, r: { sides: [Side, Side] }, d: number) => {
    used.set(key(e.from, r.sides[0]), (used.get(key(e.from, r.sides[0])) ?? 0) + d);
    used.set(key(e.to, r.sides[1]), (used.get(key(e.to, r.sides[1])) ?? 0) + d);
  };

  for (const e of list) {
    const r = route(e);
    routes.set(e.id, r);
    take(e, r, 1);
  }
  // Rip up and reroute: an early arrow did not know about the ones routed after it.
  for (let pass = 0; pass < 2; pass++) {
    let changed = false;
    for (const e of list) {
      const old = routes.get(e.id)!;
      routes.delete(e.id);
      take(e, old, -1);
      const others = [...routes.values()].map((r) => r.segs);
      const now = route(e);
      // The old route, costed against today's neighbours.
      const soft = softCost(old.points, others);
      const before = old.cost - old.soft + soft;
      const keep = now.cost < before - 1 ? now : { ...old, cost: before, soft };
      if (keep === now) changed = true;
      routes.set(e.id, keep);
      take(e, keep, 1);
    }
    if (!changed) break;
  }
  return new Map([...routes].map(([id, r]) => [id, r.points]));
}

function overlaps(p: Box, q: Box): boolean {
  return p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
}
