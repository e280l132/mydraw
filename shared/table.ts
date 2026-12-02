// Table element (plan-upgrades item 20), the pure model. A table is stored as real elements (an
// outer container rectangle holding the model in customData.mydrawTable, one rectangle per cell with
// customData.mydrawCellOf = {table, r, c} and a bound text, all grouped); this file knows nothing of
// Excalidraw: it lays a model out into cell boxes, edits it (rows, columns, cells, widths), reads
// pasted CSV / TSV and writes Markdown / CSV. The renderer side is web/src/tableOps.ts.
import { parseCsv } from "./csv";
import { csvCell } from "./inventory";

export const TABLE_KEY = "mydrawTable";
export const CELL_KEY = "mydrawCellOf";

export type CellAlign = "left" | "center" | "right";

export interface TableStyle {
  /** Fill of the header row (when `header`). */
  headerFill: string;
  /** Fill of every other body row (zebra), null = none. */
  stripe: string | null;
  /** Cell border colour. */
  border: string;
  /** Font size of new cell texts. */
  fontSize: number;
  /** Fill of body cells. */
  fill: string;
  /** Text colour of new cell texts. */
  textColor: string;
}

export interface TableModel {
  rows: number;
  cols: number;
  /** cells[r][c], always rows x cols. */
  cells: string[][];
  colWidths: number[];
  /** Minimum row heights set by dragging a row border (null = automatic). */
  rowHeights?: (number | null)[];
  /** First row is a header (filled with style.headerFill). */
  header: boolean;
  /** Text alignment of new cell texts per column (default left). */
  align?: CellAlign[];
  style: TableStyle;
  /**
   * Element ids of the cells, moved along by the row / column ops so the renderer keeps ids where a
   * cell still exists ("" = a new cell). Never stored: the renderer reads them from the scene.
   */
  ids?: string[][];
}

export interface CellRef {
  table: string;
  r: number;
  c: number;
}

export const DEFAULT_COL_WIDTH = 120;
export const MIN_COL_WIDTH = 24;
export const MIN_ROW_HEIGHT = 36;
export const MAX_ROWS = 500;
export const MAX_COLS = 50;

export const DEFAULT_TABLE_STYLE: TableStyle = {
  headerFill: "#e9ecef",
  stripe: null,
  border: "#495057",
  fontSize: 16,
  fill: "#ffffff",
  textColor: "#1e1e1e",
};

const isColor = (v: unknown): v is string => typeof v === "string" && /^(#[0-9a-f]{3,8}|transparent|[a-z]+)$/i.test(v.trim());
const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));

/** A style from untrusted input, over `base`. */
export function normalizeStyle(raw: unknown, base: TableStyle = DEFAULT_TABLE_STYLE): TableStyle {
  const s: TableStyle = { ...base };
  if (!raw || typeof raw !== "object") return s;
  const r = raw as Record<string, unknown>;
  if (isColor(r.headerFill)) s.headerFill = r.headerFill;
  if (r.stripe === null || r.stripe === false) s.stripe = null;
  else if (r.stripe === true) s.stripe = "#f8f9fa";
  else if (isColor(r.stripe)) s.stripe = r.stripe;
  if (isColor(r.border)) s.border = r.border;
  if (isColor(r.fill)) s.fill = r.fill;
  if (isColor(r.textColor)) s.textColor = r.textColor;
  if (typeof r.fontSize === "number" && Number.isFinite(r.fontSize)) s.fontSize = clampInt(r.fontSize, 6, 120);
  return s;
}

/** Rows padded to a rectangle of strings (at least 1 x 1, capped at MAX_ROWS x MAX_COLS). */
export function rectangular(rows: readonly (readonly unknown[])[]): string[][] {
  const cut = rows.slice(0, MAX_ROWS);
  const cols = Math.min(MAX_COLS, Math.max(1, ...cut.map((r) => r.length)));
  const out = cut.map((r) => Array.from({ length: cols }, (_, c) => (r[c] === undefined || r[c] === null ? "" : String(r[c]))));
  return out.length ? out : [[""]];
}

export interface NewTableOptions {
  header?: boolean;
  colWidths?: readonly number[];
  align?: readonly CellAlign[];
  style?: unknown;
}

/** A model holding `cells` (rows of text). */
export function tableFromCells(cells: readonly (readonly unknown[])[], opts: NewTableOptions = {}): TableModel {
  const grid = rectangular(cells);
  const cols = grid[0].length;
  const style = normalizeStyle(opts.style);
  const colWidths = Array.from({ length: cols }, (_, c) => {
    const w = opts.colWidths?.[c];
    return typeof w === "number" && Number.isFinite(w) ? Math.max(MIN_COL_WIDTH, w) : autoWidth(grid, c, style.fontSize);
  });
  const align = opts.align?.length ? Array.from({ length: cols }, (_, c) => normalizeAlign(opts.align![c])) : undefined;
  return { rows: grid.length, cols, cells: grid, colWidths, header: opts.header ?? true, ...(align ? { align } : {}), style };
}

/** An empty rows x cols table. */
export function newTable(rows: number, cols: number, opts: NewTableOptions = {}): TableModel {
  const r = clampInt(rows, 1, MAX_ROWS);
  const c = clampInt(cols, 1, MAX_COLS);
  return tableFromCells(
    Array.from({ length: r }, () => Array.from({ length: c }, () => "")),
    { colWidths: Array.from({ length: c }, () => DEFAULT_COL_WIDTH), ...opts },
  );
}

/** A column width that fits most of its text on one line (estimated: 0.6 em per character), 80..320. */
function autoWidth(grid: string[][], c: number, fontSize: number): number {
  const longest = Math.max(0, ...grid.map((r) => Math.max(0, ...r[c].split("\n").map((l) => l.length))));
  if (!longest) return DEFAULT_COL_WIDTH;
  return Math.round(Math.max(80, Math.min(320, longest * fontSize * 0.6 + 24)));
}

function normalizeAlign(v: unknown): CellAlign {
  return v === "center" || v === "right" ? v : "left";
}

/** A model read from customData (untrusted: a file or an agent). Null when it is not a table. */
export function normalizeTable(raw: unknown): TableModel | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.cells) || !r.cells.length || !r.cells.every(Array.isArray)) return null;
  const cells = rectangular(r.cells as unknown[][]);
  const rows = cells.length;
  const cols = cells[0].length;
  const widths = Array.isArray(r.colWidths) ? r.colWidths : [];
  const colWidths = Array.from({ length: cols }, (_, c) => {
    const w = widths[c];
    return typeof w === "number" && Number.isFinite(w) ? Math.max(MIN_COL_WIDTH, w) : DEFAULT_COL_WIDTH;
  });
  const m: TableModel = { rows, cols, cells, colWidths, header: r.header !== false, style: normalizeStyle(r.style) };
  if (Array.isArray(r.rowHeights)) {
    const rh = Array.from({ length: rows }, (_, i) => {
      const h = (r.rowHeights as unknown[])[i];
      return typeof h === "number" && Number.isFinite(h) && h > 0 ? Math.max(MIN_ROW_HEIGHT / 2, h) : null;
    });
    if (rh.some((h) => h !== null)) m.rowHeights = rh;
  }
  if (Array.isArray(r.align)) m.align = Array.from({ length: cols }, (_, c) => normalizeAlign((r.align as unknown[])[c]));
  return m;
}

/** What is stored in customData (no ids). */
export function storedModel(m: TableModel): TableModel {
  const { ids: _ids, ...rest } = m;
  return rest;
}

// ---------- layout ----------

export interface CellBox {
  r: number;
  c: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TableLayout {
  width: number;
  height: number;
  /** Left edge of each column and the right edge of the last (cols + 1 values), relative to the table. */
  colX: number[];
  /** Top edge of each row and the bottom of the last (rows + 1 values). */
  rowY: number[];
  rowHeights: number[];
  /** Row-major, relative to the table's top-left. */
  cells: CellBox[];
}

/**
 * Cell boxes for a model. `measure(text, width, r, c)` is the height a cell of that width needs for
 * its (wrapped) text; a row is as tall as its tallest cell, at least MIN_ROW_HEIGHT or the row's
 * dragged height.
 */
export function tableLayout(m: TableModel, measure: (text: string, width: number, r: number, c: number) => number): TableLayout {
  const colX = [0];
  for (const w of m.colWidths) colX.push(colX[colX.length - 1] + w);
  const rowHeights: number[] = [];
  for (let r = 0; r < m.rows; r++) {
    let h = Math.max(MIN_ROW_HEIGHT, m.rowHeights?.[r] ?? 0);
    for (let c = 0; c < m.cols; c++) {
      const text = m.cells[r][c];
      if (text) h = Math.max(h, Math.ceil(measure(text, m.colWidths[c], r, c)));
    }
    rowHeights.push(h);
  }
  const rowY = [0];
  for (const h of rowHeights) rowY.push(rowY[rowY.length - 1] + h);
  const cells: CellBox[] = [];
  for (let r = 0; r < m.rows; r++) for (let c = 0; c < m.cols; c++) cells.push({ r, c, x: colX[c], y: rowY[r], width: m.colWidths[c], height: rowHeights[r] });
  return { width: colX[m.cols], height: rowY[m.rows], colX, rowY, rowHeights, cells };
}

/** The fill a cell gets from the table style: header, zebra stripe or plain. */
export function cellFill(m: TableModel, r: number): string {
  if (m.header && r === 0) return m.style.headerFill;
  const body = m.header ? r - 1 : r;
  return m.style.stripe && body % 2 === 1 ? m.style.stripe : m.style.fill;
}

// ---------- ops (all return a new model) ----------

const copy = (m: TableModel): TableModel => ({
  ...m,
  cells: m.cells.map((r) => [...r]),
  colWidths: [...m.colWidths],
  ...(m.rowHeights ? { rowHeights: [...m.rowHeights] } : {}),
  ...(m.align ? { align: [...m.align] } : {}),
  ...(m.ids ? { ids: m.ids.map((r) => [...r]) } : {}),
  style: { ...m.style },
});

const clampIndex = (i: number, n: number) => Math.max(0, Math.min(n, Math.round(i)));

/** A new empty row before row `at` (at = rows appends). */
export function insertRow(m: TableModel, at: number): TableModel {
  if (m.rows >= MAX_ROWS) return m;
  const n = copy(m);
  const i = clampIndex(at, m.rows);
  n.cells.splice(i, 0, Array.from({ length: m.cols }, () => ""));
  n.ids?.splice(i, 0, Array.from({ length: m.cols }, () => ""));
  n.rowHeights?.splice(i, 0, null);
  n.rows++;
  return n;
}

/** Row `at` removed (the last row stays). */
export function deleteRow(m: TableModel, at: number): TableModel {
  if (m.rows <= 1 || at < 0 || at >= m.rows) return m;
  const n = copy(m);
  n.cells.splice(at, 1);
  n.ids?.splice(at, 1);
  n.rowHeights?.splice(at, 1);
  n.rows--;
  return n;
}

/** Row `from` moved to index `to`. */
export function moveRow(m: TableModel, from: number, to: number): TableModel {
  if (from < 0 || from >= m.rows) return m;
  const t = clampIndex(to, m.rows - 1);
  if (t === from) return m;
  const n = copy(m);
  const mv = <T>(a: T[] | undefined) => a && a.splice(t, 0, a.splice(from, 1)[0]);
  mv(n.cells);
  mv(n.ids);
  mv(n.rowHeights);
  return n;
}

/** A new empty column before column `at` (at = cols appends), as wide as its neighbour. */
export function insertCol(m: TableModel, at: number, width?: number): TableModel {
  if (m.cols >= MAX_COLS) return m;
  const n = copy(m);
  const i = clampIndex(at, m.cols);
  for (const row of n.cells) row.splice(i, 0, "");
  for (const row of n.ids ?? []) row.splice(i, 0, "");
  n.colWidths.splice(i, 0, Math.max(MIN_COL_WIDTH, width ?? m.colWidths[Math.min(i, m.cols - 1)] ?? DEFAULT_COL_WIDTH));
  n.align?.splice(i, 0, n.align[Math.min(i, m.cols - 1)] ?? "left");
  n.cols++;
  return n;
}

/** Column `at` removed (the last column stays). */
export function deleteCol(m: TableModel, at: number): TableModel {
  if (m.cols <= 1 || at < 0 || at >= m.cols) return m;
  const n = copy(m);
  for (const row of n.cells) row.splice(at, 1);
  for (const row of n.ids ?? []) row.splice(at, 1);
  n.colWidths.splice(at, 1);
  n.align?.splice(at, 1);
  n.cols--;
  return n;
}

/** Column `from` moved to index `to`. */
export function moveCol(m: TableModel, from: number, to: number): TableModel {
  if (from < 0 || from >= m.cols) return m;
  const t = clampIndex(to, m.cols - 1);
  if (t === from) return m;
  const n = copy(m);
  const mv = <T>(a: T[] | undefined) => a && a.splice(t, 0, a.splice(from, 1)[0]);
  for (const row of n.cells) mv(row);
  for (const row of n.ids ?? []) mv(row);
  mv(n.colWidths);
  mv(n.align);
  return n;
}

/** The text of one cell (out of range: unchanged). */
export function setCell(m: TableModel, r: number, c: number, text: string): TableModel {
  if (r < 0 || c < 0 || r >= m.rows || c >= m.cols || m.cells[r][c] === text) return m;
  const n = copy(m);
  n.cells[r][c] = text;
  return n;
}

/** Column `c` made `width` wide (at least MIN_COL_WIDTH). */
export function resizeCol(m: TableModel, c: number, width: number): TableModel {
  if (c < 0 || c >= m.cols || !Number.isFinite(width)) return m;
  const n = copy(m);
  n.colWidths[c] = Math.max(MIN_COL_WIDTH, Math.round(width));
  return n;
}

/** Row `r` at least `height` tall (null = automatic again). */
export function resizeRow(m: TableModel, r: number, height: number | null): TableModel {
  if (r < 0 || r >= m.rows) return m;
  const n = copy(m);
  const rh = n.rowHeights ?? Array.from({ length: m.rows }, () => null);
  rh[r] = height === null || !Number.isFinite(height) ? null : Math.max(MIN_ROW_HEIGHT / 2, Math.round(height));
  if (rh.some((h) => h !== null)) n.rowHeights = rh;
  else delete n.rowHeights;
  return n;
}

export function setHeader(m: TableModel, header: boolean): TableModel {
  return m.header === header ? m : { ...copy(m), header };
}

/**
 * `block` written into the table from cell (r, c) on, growing the table where it does not fit
 * (pasting a spreadsheet range into a table).
 */
export function fillFrom(m: TableModel, r: number, c: number, block: readonly (readonly string[])[]): TableModel {
  let n = copy(m);
  const rows = Math.min(MAX_ROWS, r + block.length);
  const cols = Math.min(MAX_COLS, c + Math.max(0, ...block.map((b) => b.length)));
  while (n.rows < rows) n = insertRow(n, n.rows);
  while (n.cols < cols) n = insertCol(n, n.cols);
  block.forEach((row, i) => row.forEach((text, j) => {
    if (r + i < n.rows && c + j < n.cols) n.cells[r + i][c + j] = text;
  }));
  return n;
}

// ---------- navigation ----------

export type CellMove = "next" | "prev" | "down" | "up" | "left" | "right";

/**
 * Where a key moves the editing from (r, c): Tab = next (row by row; past the last cell a new row
 * is appended: "append"), Shift+Tab = prev, Enter = down, arrows. Null = nowhere to go.
 */
export function moveTarget(m: TableModel, r: number, c: number, move: CellMove): { r: number; c: number } | "append" | null {
  switch (move) {
    case "next":
      if (c + 1 < m.cols) return { r, c: c + 1 };
      return r + 1 < m.rows ? { r: r + 1, c: 0 } : "append";
    case "prev":
      if (c > 0) return { r, c: c - 1 };
      return r > 0 ? { r: r - 1, c: m.cols - 1 } : null;
    case "down":
      return r + 1 < m.rows ? { r: r + 1, c } : null;
    case "up":
      return r > 0 ? { r: r - 1, c } : null;
    case "left":
      return c > 0 ? { r, c: c - 1 } : null;
    case "right":
      return c + 1 < m.cols ? { r, c: c + 1 } : null;
  }
}

// ---------- text in and out ----------

/**
 * Rows of cells from pasted text: tab-separated when the text holds a tab, else CSV (comma or
 * semicolon guessed). Null when it does not look like a table: fewer than two cells, or rows of
 * different lengths in CSV (a sentence with a comma is not a table).
 */
export function fromDelimited(text: string): string[][] | null {
  const t = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  if (!t.trim()) return null;
  const tab = t.includes("\t");
  const rows = tab ? t.split("\n").map((l) => l.split("\t")) : parseCsv(t);
  if (!rows.length) return null;
  const widths = rows.map((r) => r.length);
  const cols = Math.max(...widths);
  if (rows.length * cols < 2) return null;
  if (!tab && (cols < 2 || rows.length < 2)) return null;
  if (!tab && widths.some((w) => w !== cols)) return null;
  return rectangular(rows.map((r) => r.map((c) => c.trim())));
}

function mdCell(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

/** A GitHub Markdown table (an empty header row when the table has none). */
export function toMarkdown(m: TableModel): string {
  const align = (c: number) => (m.align?.[c] === "center" ? ":---:" : m.align?.[c] === "right" ? "---:" : "---");
  const line = (cells: readonly string[]) => `| ${cells.map(mdCell).join(" | ")} |`;
  const head = m.header ? m.cells[0] : m.cells[0].map(() => "");
  const body = m.header ? m.cells.slice(1) : m.cells;
  return [line(head), `| ${m.colWidths.map((_, c) => align(c)).join(" | ")} |`, ...body.map(line)].join("\n") + "\n";
}

/** RFC 4180 CSV (formula-looking cells neutralised like the inventory export). */
export function toCsv(m: TableModel): string {
  return m.cells.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Tab-separated, the way spreadsheets put a range on the clipboard. */
export function toTsv(m: TableModel): string {
  return m.cells.map((r) => r.map((c) => c.replace(/[\t\n]/g, " ")).join("\t")).join("\n") + "\n";
}

// ---------- reading a table back from its elements ----------

/** The cell reference in an element's customData (null when it is not a cell). */
export function cellRefOf(customData: unknown): CellRef | null {
  const v = (customData as Record<string, unknown> | undefined)?.[CELL_KEY] as Record<string, unknown> | undefined;
  if (!v || typeof v.table !== "string" || typeof v.r !== "number" || typeof v.c !== "number") return null;
  return { table: v.table, r: v.r, c: v.c };
}

export interface TableEl {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
  groupIds: readonly string[];
  customData?: Record<string, unknown>;
  containerId?: string | null;
  text?: string;
  originalText?: string;
  boundElements?: readonly { id: string; type: string }[] | null;
}

/** The model of a table container (null when `el` is not one). */
export function tableModelOf(el: { customData?: Record<string, unknown> } | undefined): TableModel | null {
  return el ? normalizeTable(el.customData?.[TABLE_KEY]) : null;
}

export interface TableParts<E extends TableEl = TableEl> {
  container: E;
  model: TableModel;
  /** cells[r][c] = the cell rectangle (undefined when missing). */
  cells: (E | undefined)[][];
  /** texts[r][c] = its bound text. */
  texts: (E | undefined)[][];
  /** Every live element of the table (container, cells, texts). */
  members: E[];
  /** The stored model's rows / columns did not match the cells in the scene (an undo or redo reverts elements but not customData) and were fitted to them. */
  reshaped?: boolean;
}

/** The group a table's elements share (its container's innermost group). */
export const tableGroupOf = (container: { groupIds: readonly string[] }): string | undefined => container.groupIds[0];

/**
 * The parts of a table container. Cells are found by group and position reference, so a copy of a
 * table (new ids, customData pointing at the original) is read as its own table.
 */
export function tableParts<E extends TableEl>(container: E, elements: readonly E[]): TableParts<E> | null {
  const stored = tableModelOf(container);
  if (!stored) return null;
  const group = tableGroupOf(container);
  const fitted = fitToCells(stored, container, elements, group);
  const model = fitted ?? stored;
  const cells: (E | undefined)[][] = Array.from({ length: model.rows }, () => Array.from({ length: model.cols }, () => undefined));
  const texts: (E | undefined)[][] = Array.from({ length: model.rows }, () => Array.from({ length: model.cols }, () => undefined));
  const members: E[] = [container];
  const byContainer = new Map<string, E>();
  for (const e of elements) if (!e.isDeleted && e.type === "text" && e.containerId) byContainer.set(e.containerId, e);
  for (const e of elements) {
    if (e.isDeleted || e.id === container.id) continue;
    const ref = cellRefOf(e.customData);
    if (!ref) continue;
    if (ref.table !== container.id && !(group && e.groupIds[0] === group)) continue;
    if (group && e.groupIds[0] !== group) continue;
    if (ref.r >= model.rows || ref.c >= model.cols || cells[ref.r][ref.c]) continue;
    cells[ref.r][ref.c] = e;
    members.push(e);
    const t = byContainer.get(e.id);
    if (t) {
      texts[ref.r][ref.c] = t;
      members.push(t);
    }
  }
  return { container, model, cells, texts, members, ...(fitted ? { reshaped: true } : {}) };
}

/**
 * The model fitted to the cells really in the scene when they form a full grid of another size
 * (undo / redo bring cell elements back or take them away but leave the container's customData as
 * it was). Null when the stored model matches or the cells are no full grid.
 */
function fitToCells<E extends TableEl>(m: TableModel, container: E, elements: readonly E[], group: string | undefined): TableModel | null {
  const seen = new Map<string, E>();
  let rows = 0;
  let cols = 0;
  for (const e of elements) {
    if (e.isDeleted || e.id === container.id) continue;
    const ref = cellRefOf(e.customData);
    if (!ref) continue;
    if (ref.table !== container.id && !(group && e.groupIds[0] === group)) continue;
    if (group && e.groupIds[0] !== group) continue;
    const k = `${ref.r},${ref.c}`;
    if (seen.has(k)) continue;
    seen.set(k, e);
    rows = Math.max(rows, ref.r + 1);
    cols = Math.max(cols, ref.c + 1);
  }
  if ((rows === m.rows && cols === m.cols) || !rows || !cols || seen.size !== rows * cols) return null;
  const cells = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => m.cells[r]?.[c] ?? ""));
  const colWidths = Array.from({ length: cols }, (_, c) => m.colWidths[c] ?? Math.max(MIN_COL_WIDTH, Math.round(seen.get(`0,${c}`)!.width)));
  return {
    ...m,
    rows,
    cols,
    cells,
    colWidths,
    ...(m.rowHeights ? { rowHeights: Array.from({ length: rows }, (_, r) => m.rowHeights![r] ?? null) } : {}),
    ...(m.align ? { align: Array.from({ length: cols }, (_, c) => m.align![c] ?? "left") } : {}),
  };
}

/** The text a cell element holds as typed (not its wrapping). */
export const typedTextOf = (t: TableEl | undefined): string => (t ? (t.originalText ?? t.text ?? "") : "");

/** The model with the cell texts as they are in the scene (null = nothing differs). */
export function modelFromScene(p: TableParts): TableModel | null {
  let n: TableModel | null = null;
  for (let r = 0; r < p.model.rows; r++) {
    for (let c = 0; c < p.model.cols; c++) {
      if (!p.cells[r][c]) continue;
      const text = typedTextOf(p.texts[r][c]);
      if (text !== p.model.cells[r][c]) n = setCell(n ?? p.model, r, c, text);
    }
  }
  return n;
}

/**
 * Does the table need laying out again? When a cell is missing, belongs to another table (a
 * copy), a row's cells differ in height or top (a text grew), a column's in left or width, or the
 * container no longer frames the cells.
 */
export function tableDrift(p: TableParts, eps = 0.5): boolean {
  const { model: m, container: k } = p;
  const near = (a: number, b: number) => Math.abs(a - b) <= eps;
  let bottom = k.y;
  for (let r = 0; r < m.rows; r++) {
    const first = p.cells[r][0];
    if (!first) return true;
    for (let c = 0; c < m.cols; c++) {
      const cell = p.cells[r][c];
      if (!cell) return true;
      if (cellRefOf(cell.customData)?.table !== k.id) return true;
      if (!near(cell.y, first.y) || !near(cell.height, first.height)) return true;
      const top = p.cells[0][c];
      if (!top || !near(cell.x, top.x) || !near(cell.width, top.width)) return true;
    }
    if (!near(first.y, bottom)) return true;
    bottom = first.y + first.height;
  }
  let right = k.x;
  for (let c = 0; c < m.cols; c++) {
    const top = p.cells[0][c]!;
    if (!near(top.x, right)) return true;
    right = top.x + top.width;
  }
  return !near(right, k.x + k.width) || !near(bottom, k.y + k.height);
}

/** Ids of the cell elements as a matrix ("" where a cell is missing), for the ops to carry. */
export function idsOf(p: TableParts): string[][] {
  return p.cells.map((row) => row.map((e) => e?.id ?? ""));
}

/** The model's column widths when its container was scaled (a group resize keeps proportions). */
export function scaledModel(m: TableModel, ratio: number): TableModel {
  if (!Number.isFinite(ratio) || ratio <= 0 || Math.abs(ratio - 1) < 0.01) return m;
  const n = copy(m);
  n.colWidths = n.colWidths.map((w) => Math.max(MIN_COL_WIDTH, Math.round(w * ratio)));
  if (n.rowHeights) n.rowHeights = n.rowHeights.map((h) => (h === null ? null : Math.round(h * ratio)));
  n.style.fontSize = clampInt(n.style.fontSize * ratio, 6, 120);
  return n;
}

/** Column / row borders near a scene point (`tol` in scene px) for dragging: inner borders and the right / bottom edge. */
export function borderAt(
  layout: Pick<TableLayout, "colX" | "rowY" | "width" | "height">,
  origin: { x: number; y: number },
  p: { x: number; y: number },
  tol: number,
): { axis: "col" | "row"; index: number } | null {
  const lx = p.x - origin.x;
  const ly = p.y - origin.y;
  if (lx < -tol || ly < -tol || lx > layout.width + tol || ly > layout.height + tol) return null;
  let best: { axis: "col" | "row"; index: number; d: number } | null = null;
  for (let i = 1; i < layout.colX.length; i++) {
    const d = Math.abs(lx - layout.colX[i]);
    if (d <= tol && ly >= 0 && ly <= layout.height && (!best || d < best.d)) best = { axis: "col", index: i - 1, d };
  }
  for (let i = 1; i < layout.rowY.length; i++) {
    const d = Math.abs(ly - layout.rowY[i]);
    if (d <= tol && lx >= 0 && lx <= layout.width && (!best || d < best.d)) best = { axis: "row", index: i - 1, d };
  }
  return best ? { axis: best.axis, index: best.index } : null;
}

/** One line per table for an agent: "3 x 4 table (header): a | b | c". */
export function tableSummary(m: TableModel): string {
  return `${m.rows} x ${m.cols} table${m.header ? " (header)" : ""}: ${m.cells[0].join(" | ")}`;
}

// ---------- several rows / columns at once, cell looks (item 20 follow-up) ----------

/** `n` new empty rows before row `at`. */
export function insertRows(m: TableModel, at: number, n: number): TableModel {
  let out = m;
  for (let i = 0; i < Math.max(1, Math.min(MAX_ROWS, Math.round(n))); i++) out = insertRow(out, at);
  return out;
}

/** `n` new empty columns before column `at`, as wide as the column there. */
export function insertCols(m: TableModel, at: number, n: number): TableModel {
  let out = m;
  for (let i = 0; i < Math.max(1, Math.min(MAX_COLS, Math.round(n))); i++) out = insertCol(out, at);
  return out;
}

/** Rows `from`..`to` (inclusive) removed; at least one row stays. */
export function deleteRows(m: TableModel, from: number, to: number): TableModel {
  let out = m;
  for (let r = Math.min(to, m.rows - 1); r >= Math.max(0, from); r--) out = deleteRow(out, r);
  return out;
}

/** Columns `from`..`to` (inclusive) removed; at least one column stays. */
export function deleteCols(m: TableModel, from: number, to: number): TableModel {
  let out = m;
  for (let c = Math.min(to, m.cols - 1); c >= Math.max(0, from); c--) out = deleteCol(out, c);
  return out;
}

export interface CellRange {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

/** The rows and columns a set of cells spans (null for none). */
export function rangeOf(cells: readonly { r: number; c: number }[]): CellRange | null {
  if (!cells.length) return null;
  return {
    r0: Math.min(...cells.map((x) => x.r)),
    r1: Math.max(...cells.map((x) => x.r)),
    c0: Math.min(...cells.map((x) => x.c)),
    c1: Math.max(...cells.map((x) => x.c)),
  };
}

/** The cells of a range, row by row. */
export function cellsIn(range: CellRange): { r: number; c: number }[] {
  const out: { r: number; c: number }[] = [];
  for (let r = range.r0; r <= range.r1; r++) for (let c = range.c0; c <= range.c1; c++) out.push({ r, c });
  return out;
}

/**
 * A cell's own look, chosen for that cell (Table cells section, MCP cellStyle), kept in the cell's
 * customData.mydrawCellLook: it wins over the table style and survives every re-layout.
 */
export const CELL_LOOK_KEY = "mydrawCellLook";
/** Marks a cell text the table has laid out (a text without it was just typed into an empty cell). */
export const CELL_TEXT_KEY = "mydrawCellText";

export interface CellLook {
  fill?: string;
  /** The cell's border colour. */
  border?: string;
  textColor?: string;
  fontSize?: number;
  fontFamily?: number;
  align?: CellAlign;
}

/** A look change: a value sets it, null takes the cell back to the table's default. */
export type CellLookPatch = { [K in keyof CellLook]?: CellLook[K] | null };

/** A cell look from untrusted input (customData, agent). */
export function normalizeCellLook(raw: unknown): CellLook {
  const out: CellLook = {};
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  if (isColor(r.fill)) out.fill = r.fill;
  if (isColor(r.border)) out.border = r.border;
  if (isColor(r.textColor)) out.textColor = r.textColor;
  if (typeof r.fontSize === "number" && Number.isFinite(r.fontSize)) out.fontSize = clampInt(r.fontSize, 6, 120);
  if (typeof r.fontFamily === "number" && Number.isInteger(r.fontFamily) && r.fontFamily > 0) out.fontFamily = r.fontFamily;
  if (r.align === "left" || r.align === "center" || r.align === "right") out.align = r.align;
  return out;
}

/** A patch from untrusted input: valid values, and null for "back to default". */
export function normalizeLookPatch(raw: unknown): CellLookPatch {
  const out: CellLookPatch = { ...normalizeCellLook(raw) };
  if (raw && typeof raw === "object") for (const k of ["fill", "border", "textColor", "fontSize", "fontFamily", "align"] as const) if ((raw as Record<string, unknown>)[k] === null) out[k] = null;
  return out;
}

/** `look` with `patch` applied (null removes a field). */
export function patchLook(look: CellLook, patch: CellLookPatch): CellLook {
  const out: Record<string, unknown> = { ...look };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out as CellLook;
}

/** What the table last drew on a cell and its text (customData.mydrawCellApplied / the text's mark). */
export const CELL_APPLIED_KEY = "mydrawCellApplied";
export interface AppliedLook {
  fill?: string;
  border?: string;
  textColor?: string;
  fontSize?: number;
  fontFamily?: number;
  align?: CellAlign;
}

/**
 * The look changes made to a cell by hand since the table drew it (any tool: Colors & styles,
 * Excalidraw's font controls, the style brush): every field whose value now differs from what the
 * table applied. Empty when nothing changed or nothing was recorded.
 */
export function absorbLook(applied: AppliedLook | null | undefined, now: AppliedLook): CellLookPatch {
  const out: CellLookPatch = {};
  if (!applied) return out;
  for (const k of ["fill", "border", "textColor", "fontSize", "fontFamily", "align"] as const) {
    const a = applied[k];
    const n = now[k];
    if (a === undefined || n === undefined || a === n) continue;
    (out as Record<string, unknown>)[k] = n;
  }
  return normalizeLookPatch(out);
}
