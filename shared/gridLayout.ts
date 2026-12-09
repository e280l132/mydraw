// Grid zones: rows x columns, e.g. tiers (public / web / app / data subnets) x availability zones.
// ELK can nest zones but cannot line up rows across columns, so a grid is laid out here and enters
// the ELK graph as one fixed-size node. Pure (no DOM), used by build_diagram (web/src/agent/diagram.ts).
import type { Box, Point } from "./geometry";
import { routeDiagram } from "./router";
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
  /** Keep rows and columns as given (default: build_diagram may swap them when that draws cleaner). */
  fixed?: boolean;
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
  /** Spanning nodes drawn across the middle boundary, on top of two cells (they need a backing). */
  straddling: Set<string>;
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

/**
 * The spanning nodes placeGrid draws across the middle boundary (a row / column of an even-sized grid
 * that holds nothing but spanning nodes), with the cell each one sits on most: the renderer gives
 * them a backing in that cell's colour.
 */
export function straddlingCells(g: DiagramGrid, nodes: readonly { id: string; row: string | null; col: string | null }[]): Map<string, { row: string; col: string }> {
  const out = new Map<string, { row: string; col: string }>();
  const nC = g.columns.length;
  const nR = g.rows.length;
  for (const n of nodes) {
    if (n.row !== null && n.col === null && nC >= 2 && nC % 2 === 0) out.set(n.id, { row: n.row, col: g.columns[nC / 2 - 1].id });
    if (n.col !== null && n.row === null && nR >= 2 && nR % 2 === 0 && !nodes.some((m) => m.col === n.col && m.row !== null)) out.set(n.id, { row: g.rows[nR / 2 - 1].id, col: n.col });
  }
  return out;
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
 * Spanning nodes: with an even number of columns a row-spanning node sits between the two middle
 * columns, level with the row's nodes; with an odd number, in a strip above the row. Column-spanning
 * nodes likewise sit between the two middle rows, or in a strip at the top of the column.
 *
 * With an even number of columns, row-spanning nodes "straddle": the row's cells keep their full size
 * and the spanning nodes sit across the boundary of the two middle columns, on top of both cells, the
 * way AWS diagrams draw a load balancer across the public subnets of two AZs (the renderer puts a
 * backing behind them so the borders don't run through). The row's own nodes (NAT gateways) stay
 * centred in their cells, which widen to keep room beside the load balancer. A column that holds
 * nothing but spanning nodes straddles the two middle rows the same way. With `edges`, the nodes of each cell are put in the
 * order that keeps the arrows between them shortest and uncrossed (counterparts line up across AZs).
 */
export function layoutGrid(g: DiagramGrid, nodes: readonly GridNodeIn[], o: GridLayoutOptions): GridLayout {
  const edges = (o.edges ?? []).filter((e) => e.from !== e.to);
  if (!edges.length || nodes.length < 3) return placeGrid(g, nodes, o);
  const { order, stack } = orderNodes(g, nodes, o, edges);
  return placeGrid(g, order, o, stack);
}

/** Price of grid area in the order cost: stacking a cell only pays when it saves a detour. */
const AREA_COST = 0.0004;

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

const MAX_STACK = 4;

/**
 * Reorder the nodes of each cell (and of each spanning line) for the cheapest arrows, and choose
 * per cell between a row of nodes and a stack (one above the other: a source feeding two nodes of
 * a cell reaches both without passing the first); a few sweeps.
 */
function orderNodes(g: DiagramGrid, nodes: readonly GridNodeIn[], o: GridLayoutOptions, edges: readonly GridEdgeIn[]): { order: GridNodeIn[]; stack: Set<string> } {
  let order = [...nodes];
  let stack = new Set<string>();
  const groupKey = (n: GridNodeIn) => `${n.row ?? "*"}/${n.col ?? "*"}`;
  const keys = [...new Set(order.map(groupKey))].filter((k) => order.filter((n) => groupKey(n) === k).length > 1);
  if (!keys.length) return { order, stack };
  const costOf = (ord: readonly GridNodeIn[], st: ReadonlySet<string>) => {
    const lay = placeGrid(g, ord, o, st);
    return gridOrderCost(lay, edges) + AREA_COST * lay.width * lay.height;
  };
  let best = costOf(order, stack);
  for (let sweep = 0; sweep < 4; sweep++) {
    let improved = false;
    for (const k of keys) {
      const slots = order.map((n, i) => (groupKey(n) === k ? i : -1)).filter((i) => i >= 0);
      const members = slots.map((i) => order[i]);
      // Cells (not spanning lines) may stack a few nodes.
      const canStack = !k.includes("*") && members.length <= MAX_STACK;
      for (const stacked of canStack ? [false, true] : [false]) {
        const st = new Set(stack);
        if (stacked) st.add(k);
        else st.delete(k);
        for (const perm of orderings(members.length)) {
          const next = [...order];
          perm.forEach((m, si) => (next[slots[si]] = members[m]));
          const c = costOf(next, st);
          if (c < best - 1e-6) {
            best = c;
            order = next;
            stack = st;
            improved = true;
          }
        }
      }
    }
    // Counterpart cells (one per AZ) read best arranged alike: try stacking a whole column, or a
    // whole row, at once.
    const multi = (r: string, c: string) => order.filter((n) => n.row === r && n.col === c).length > 1;
    const bands: string[][] = [
      ...g.columns.map((c) => g.rows.filter((r) => multi(r.id, c.id)).map((r) => cellKey(r.id, c.id))),
      ...g.rows.map((r) => g.columns.filter((c) => multi(r.id, c.id)).map((c) => cellKey(r.id, c.id))),
    ].filter((b) => b.length > 1 && b.every((k) => order.filter((n) => groupKey(n) === k).length <= MAX_STACK));
    for (const band of bands) {
      const on = band.every((k) => stack.has(k));
      const st = new Set(stack);
      for (const k of band) if (on) st.delete(k);
      else st.add(k);
      const c = costOf(order, st);
      if (c < best - 1e-6) {
        best = c;
        stack = st;
        improved = true;
      }
    }
    if (!improved) break;
  }
  return { order, stack };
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

/** `stack`: cells ("row/col") whose nodes sit one above the other instead of in a row. */
export function placeGrid(g: DiagramGrid, nodes: readonly GridNodeIn[], o: GridLayoutOptions, stack: ReadonlySet<string> = new Set()): GridLayout {
  const vgap = 36; // between stacked nodes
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
  // A cell's content: a row of nodes, or a stack.
  const stacked = (r: string, c: string) => stack.has(cellKey(r, c));
  const contentW = (r: string, c: string) => {
    const list = inCell(r, c);
    return stacked(r, c) ? Math.max(0, ...list.map((n) => n.width)) : lineWidth(list);
  };
  const contentH = (r: string, c: string) => {
    const list = inCell(r, c);
    return stacked(r, c) ? list.reduce((s, n) => s + n.height, 0) + vgap * Math.max(0, list.length - 1) : lineHeight(list);
  };
  // A row / column with spanning nodes and nothing in its cells: its cells are drawn short.
  const emptyRow = (r: string) => rowSpan(r).length > 0 && g.columns.every((c) => !inCell(r, c.id).length);
  const emptyCol = (c: string) => colSpan(c).length > 0 && g.rows.every((r) => !inCell(r.id, c).length);
  const shortH = (r: GridBand, c: GridBand) => o.titleHeight(cellTitle(r, c)) + pad + 8;
  // Spanning nodes across the middle boundary, on top of full-size cells (see above).
  const straddleRow = (r: string) => midCol >= 0 && rowSpan(r).length > 0;
  const straddleCol = (c: string) => midRow >= 0 && emptyCol(c);

  // Cell sizes (content only, without the inset).
  const cellW = new Map<string, number>();
  const cellH = new Map<string, number>();
  for (const r of g.rows) {
    for (const c of g.columns) {
      const list = inCell(r.id, c.id);
      const title = cellTitle(r, c);
      cellW.set(cellKey(r.id, c.id), Math.max(140, contentW(r.id, c.id) + pad * 2, o.titleWidth(title)));
      cellH.set(cellKey(r.id, c.id), o.titleHeight(title) + (list.length ? contentH(r.id, c.id) + pad * 2 : pad * 2));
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
        if (list.length) start = Math.max(start, o.titleTextEnd!(cellTitle(r, c)) + 18 - (stacked(r.id, c.id) ? contentW(r.id, c.id) : list[0].width) / 2);
      }
      if (start <= 0) return;
      laneStart.set(c.id, start);
      const cw = colW[ci] - inset * 2;
      for (const r of g.rows) {
        const L = contentW(r.id, c.id);
        if (L && start > (cw - L) / 2) colW[ci] = Math.max(colW[ci], start + L + (cw - L) / 2 + inset * 2);
      }
    });
  }
  const colGaps = g.columns.map(() => colGap);
  if (midCol >= 0) {
    for (const r of g.rows) {
      if (!rowSpan(r.id).length) continue;
      // Straddling: each middle column keeps room beside the half of the line that lies on it; the
      // row's own nodes there stay centred (lined up with the rows above and below) beside it.
      const spanIn = lineWidth(rowSpan(r.id)) / 2 - colGap / 2 - inset; // the part inside one cell
      for (const i of [midCol, midCol + 1]) {
        const c = g.columns[i].id;
        const L = contentW(r.id, c);
        const lane = laneStart.get(c) ?? 0;
        const cw = L ? Math.max(L + 2 * (gap + spanIn), lane + L + gap + spanIn) : spanIn + 90;
        colW[i] = Math.max(colW[i], cw + inset * 2);
      }
    }
  }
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
  const between = (c: GridBand) => straddleCol(c.id);
  const rowGaps = g.rows.map(() => rowGap);
  if (midRow >= 0) {
    for (const c of g.columns) {
      if (!colSpan(c.id).length) continue;
      if (!between(c)) {
        rowGaps[midRow] = Math.max(rowGaps[midRow], lineHeight(colSpan(c.id)) + spanMargin * 2);
        continue;
      }
      // Straddling: each middle row keeps room (below its title) for the half of the line on it.
      const half = lineHeight(colSpan(c.id)) / 2 - rowGap / 2;
      for (const i of [midRow, midRow + 1]) rowH[i] = Math.max(rowH[i], rowTitleH(g.rows[i]) + half + pad * 2);
    }
  }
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
      if (!inCell(r.id, c.id).length && ((emptyRow(r.id) && !straddleRow(r.id)) || (emptyCol(c.id) && !straddleCol(c.id)))) {
        // Short: level with the row's spanning nodes, or against the outer edge of a column whose
        // spanning nodes sit between its cells.
        const sH = Math.min(h, shortH(r, c));
        const sy = emptyRow(r.id) && midCol >= 0 ? lineY - sH / 2 + th / 2 : between(c) ? (ri <= midRow ? top : top + h - sH) : top + (h - sH) / 2;
        box = { ...box, y: Math.max(top, Math.min(top + h - sH, sy)), height: sH };
      }
      cells.set(cellKey(r.id, c.id), box);
      const list = inCell(r.id, c.id);
      const L = contentW(r.id, c.id);
      const start = Math.max((box.width - L) / 2, laneStart.get(c.id) ?? 0);
      const cy = box.y + th + (box.height - th) / 2;
      if (stacked(r.id, c.id)) {
        let ny = cy - contentH(r.id, c.id) / 2;
        for (const n of list) {
          out.set(n.id, { x: box.x + start + L / 2 - n.width / 2, y: ny, width: n.width, height: n.height });
          ny += n.height + vgap;
        }
      } else placeLine(list, box.x + start + L / 2, cy);
    });
    if (midCol >= 0 && rowSpan(r.id).length) placeLine(rowSpan(r.id), colX[midCol] + colW[midCol] + colGaps[midCol] / 2, lineY);
    y = top + h;
    if (ri < nR - 1) {
      if (ri === midRow) for (const [i, c] of g.columns.entries()) if (!between(c)) placeLine(colSpan(c.id), colX[i] + colW[i] / 2, y + rowGaps[ri] / 2);
      y += rowGaps[ri];
    }
  });
  // Column-spanning nodes across the boundary of the two middle rows, on top of both cells.
  if (midRow >= 0) {
    for (const [i, c] of g.columns.entries()) {
      if (!between(c)) continue;
      const upper = cells.get(cellKey(g.rows[midRow].id, c.id))!;
      const lower = cells.get(cellKey(g.rows[midRow + 1].id, c.id))!;
      placeLine(colSpan(c.id), colX[i] + colW[i] / 2, (upper.y + upper.height + lower.y) / 2);
    }
  }
  const straddling = new Set<string>();
  for (const r of g.rows) if (straddleRow(r.id)) for (const n of rowSpan(r.id)) straddling.add(n.id);
  for (const c of g.columns) if (straddleCol(c.id)) for (const n of colSpan(c.id)) straddling.add(n.id);
  return { width, height, nodes: out, columns, cells, straddling };
}

export { routeBetweenBoxes } from "./router";

/** An arrow to route; `weight` orders them (main path first). */
export interface GridRouteEdge {
  id: string;
  from: string;
  to: string;
  weight?: number;
}

/**
 * Routes between boxes with mydraw's router (shared/router.ts), no zones: main-path arrows first,
 * each charged for crossing or running along the others, then rip-up and reroute. `walls` are kept
 * a small distance from.
 */
export function routeEdges(edges: readonly GridRouteEdge[], boxes: ReadonlyMap<string, Box>, walls: readonly Box[] = []): Map<string, Point[]> {
  const routes = routeDiagram({ nodes: new Map([...boxes].map(([id, b]) => [id, { ...b }])), zones: new Map(), edges, walls }, { tidy: false });
  return new Map(routes.map((r) => [r.id, r.points]));
}
