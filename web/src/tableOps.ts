// Table element (plan-upgrades item 20), the renderer side: model -> tableLayout -> elements
// (same ids where a cell still exists), one undo step per change; a cell text typed in Excalidraw's
// editor is read back into the model in App's onChange (syncTables, EVENTUALLY so it joins the
// edit). The model is pure in shared/table.ts; editing by hand (cell keys, border drag, paste,
// double-click into a cell) is in web/src/tableEdit.ts.
import { CaptureUpdateAction, convertToExcalidrawElements, newElementWith } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { TableOpId } from "../../shared/types";
import {
  CELL_KEY,
  deleteCol,
  deleteRow,
  insertCol,
  insertRow,
  setHeader,
  toCsv,
  toMarkdown,
  cellFill,
  idsOf,
  modelFromScene,
  scaledModel,
  storedModel,
  TABLE_KEY,
  tableDrift,
  tableFromCells,
  tableLayout,
  tableModelOf,
  tableParts,
  type CellAlign,
  type NewTableOptions,
  type TableEl,
  type TableModel,
  type TableParts,
} from "../../shared/table";
import type { El } from "./agent/sceneOps";
import type { DiagramTable } from "../../shared/diagram";
import { randomId } from "./library/stencilContent";

type Loose = Record<string, unknown>;
export type TEl = El & TableEl;
const asT = (els: readonly El[]) => els as unknown as TEl[];

export const isTableContainer = (e: { customData?: Record<string, unknown> } | undefined): boolean => !!e?.customData?.[TABLE_KEY];
export const isTableCell = (e: { customData?: Record<string, unknown> } | undefined): boolean => !!e?.customData?.[CELL_KEY];

/** The table container an element belongs to (container, cell, or a cell's text). */
export function tableOfElement(elements: readonly El[], el: El | undefined): El | undefined {
  if (!el) return undefined;
  if (isTableContainer(el)) return el;
  let cell = el;
  const cid = (el as El & { containerId?: string | null }).containerId;
  if (el.type === "text" && cid) cell = elements.find((e) => e.id === cid) ?? el;
  if (!isTableCell(cell)) return undefined;
  const g = cell.groupIds[0];
  return elements.find((e) => !e.isDeleted && isTableContainer(e) && (g ? e.groupIds[0] === g : e.id === (cell.customData![CELL_KEY] as Loose).table));
}

/** The parts of the table `id` names (container, cell or cell text). */
export function partsOf(elements: readonly El[], id: string): TableParts<TEl> | null {
  const el = elements.find((e) => e.id === id && !e.isDeleted);
  const k = tableOfElement(elements, el);
  return k ? tableParts(k as TEl, asT(elements)) : null;
}

/** Every table in a scene. */
export function tablesIn(elements: readonly El[]): TableParts<TEl>[] {
  const out: TableParts<TEl>[] = [];
  for (const e of elements) {
    if (e.isDeleted || !isTableContainer(e)) continue;
    const p = tableParts(e as TEl, asT(elements));
    if (p) out.push(p);
  }
  return out;
}

/** The cell (r, c) an element is, or holds the text of, in its table. */
export function cellOf(elements: readonly El[], el: El | undefined): { table: El; r: number; c: number; cell: El } | null {
  if (!el) return null;
  const cid = (el as El & { containerId?: string | null }).containerId;
  const cell = el.type === "text" && cid ? elements.find((e) => e.id === cid) : el;
  if (!cell || !isTableCell(cell)) return null;
  const table = tableOfElement(elements, cell);
  if (!table) return null;
  const ref = cell.customData![CELL_KEY] as { r: number; c: number };
  return { table, r: ref.r, c: ref.c, cell };
}

// ---------- measuring ----------

interface Font {
  fontSize: number;
  fontFamily: number;
}

const measureCache = new Map<string, number>();

/** Height a cell `width` wide needs for `text` (Excalidraw's own wrapping and padding). */
export function measureCell(text: string, width: number, font: Font): number {
  const key = `${width}|${font.fontSize}|${font.fontFamily}|${text}`;
  const hit = measureCache.get(key);
  if (hit !== undefined) return hit;
  const made = convertToExcalidrawElements([{ type: "rectangle", x: 0, y: 0, width, height: 1, label: { text, fontSize: font.fontSize, fontFamily: font.fontFamily as never } } as never]);
  const h = made.find((e) => e.type === "rectangle")?.height ?? 0;
  if (measureCache.size > 4000) measureCache.clear();
  measureCache.set(key, h);
  return h;
}

// ---------- model -> elements ----------

export interface BuildOptions {
  /** Where the table's top-left goes (default: the container's, else 0, 0). */
  at?: { x: number; y: number };
  /** Fills and borders from the model's style for every cell (header toggle, MCP style). */
  restyle?: boolean;
  /** Defaults for a new table's texts. */
  fontFamily?: number;
  /** Id for a new container. */
  id?: string;
  /** Extra customData for a new container (e.g. a diagram id). */
  data?: Loose;
}

export interface BuildResult {
  container: El;
  changed: El[];
  added: El[];
}

/**
 * Elements for `model`: the existing table's (`parts`) updated in place, keeping ids where a cell
 * still exists (model.ids, else the scene's), their style (colours, fonts set by hand) and arrows
 * bound to cells; new cells get the style of their column's neighbour or the model's.
 */
export function buildTable(model: TableModel, parts: TableParts<TEl> | null, opts: BuildOptions = {}): BuildResult {
  const old = parts?.container;
  const ids = model.ids ?? (parts ? idsOf(parts) : undefined);
  const oldById = new Map<string, TEl>();
  for (const e of parts?.members ?? []) oldById.set(e.id, e);
  const textOf = (cell: TEl | undefined): TEl | undefined => {
    const ref = cell?.boundElements?.find((b) => b.type === "text");
    return ref ? oldById.get(ref.id) : undefined;
  };
  const anyText = parts?.members.find((e) => e.type === "text") as (TEl & Loose) | undefined;
  const baseFont: Font = {
    fontSize: model.style.fontSize,
    fontFamily: (anyText?.fontFamily as number | undefined) ?? opts.fontFamily ?? 6,
  };
  const cellAt = (r: number, c: number) => {
    const id = ids?.[r]?.[c];
    return id ? oldById.get(id) : undefined;
  };
  /** The element whose look a new cell copies: same column, nearest row (header rows only copy header rows). */
  const neighbour = (r: number, c: number): TEl | undefined => {
    for (let d = 1; d < model.rows; d++) {
      for (const rr of [r - d, r + d]) {
        if (rr < 0 || rr >= model.rows) continue;
        if (model.header && (rr === 0) !== (r === 0)) continue;
        const e = cellAt(rr, c);
        if (e) return e;
      }
    }
    return undefined;
  };
  const fontAt = (r: number, c: number): Font => {
    const t = (textOf(cellAt(r, c)) ?? textOf(neighbour(r, c))) as (TEl & Loose) | undefined;
    return t ? { fontSize: t.fontSize as number, fontFamily: t.fontFamily as number } : baseFont;
  };
  const layout = tableLayout(model, (text, w, r, c) => measureCell(text, w, fontAt(r, c)));
  const origin = opts.at ?? (old ? { x: old.x, y: old.y } : { x: 0, y: 0 });
  const tableId = old?.id ?? opts.id ?? randomId();
  const groupIds = old?.groupIds.length ? [...old.groupIds] : [randomId()];
  const frameId = old?.frameId ?? null;
  const live = { locked: false, isDeleted: false };
  const changed: El[] = [];
  const added: El[] = [];

  const kData = { ...(old?.customData ?? {}), ...(opts.data ?? {}), [TABLE_KEY]: storedModel(model) };
  let container: El;
  if (old) {
    container = newElementWith(old as El, { x: origin.x, y: origin.y, width: layout.width, height: layout.height, customData: kData, ...live, ...(opts.restyle ? { strokeColor: model.style.border } : {}) } as never);
    changed.push(container);
  } else {
    const [made] = convertToExcalidrawElements([
      { type: "rectangle", id: tableId, x: origin.x, y: origin.y, width: layout.width, height: layout.height, strokeColor: model.style.border, backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, roughness: 0, roundness: null } as never,
    ], { regenerateIds: false });
    container = { ...made, groupIds, frameId, customData: kData, ...live } as El;
    added.push(container);
  }

  const keep = new Set<string>([tableId]);
  for (const b of layout.cells) {
    const { r, c } = b;
    const prev = cellAt(r, c);
    const like = prev ?? neighbour(r, c);
    const prevText = textOf(prev) as (TEl & Loose) | undefined;
    const likeText = (prevText ?? textOf(like)) as (TEl & Loose) | undefined;
    const text = model.cells[r][c];
    const cellId = prev?.id ?? randomId();
    keep.add(cellId);
    const fill = opts.restyle || !like || model.style.stripe ? cellFill(model, r) : (like.backgroundColor as string);
    const stroke = opts.restyle || !like ? model.style.border : like.strokeColor;
    const look: Loose = like && !opts.restyle
      ? { strokeColor: stroke, backgroundColor: fill, fillStyle: like.fillStyle, strokeWidth: like.strokeWidth, strokeStyle: like.strokeStyle, roughness: like.roughness, opacity: like.opacity }
      : { strokeColor: stroke, backgroundColor: fill, fillStyle: "solid", strokeWidth: 1, roughness: 0 };
    const font = fontAt(r, c);
    const labelStyle: Loose = likeText
      ? { fontSize: likeText.fontSize, fontFamily: likeText.fontFamily, strokeColor: likeText.strokeColor, textAlign: prevText ? prevText.textAlign : (model.align?.[c] ?? likeText.textAlign), verticalAlign: "middle" }
      : { fontSize: font.fontSize, fontFamily: font.fontFamily, strokeColor: model.style.textColor, textAlign: (model.align?.[c] ?? "left") as CellAlign, verticalAlign: "middle" };
    const skeleton: Loose = {
      type: "rectangle",
      id: cellId,
      x: origin.x + b.x,
      y: origin.y + b.y,
      width: b.width,
      height: b.height,
      roundness: null,
      ...look,
      ...(text ? { label: { text, ...labelStyle } } : {}),
    };
    const made = convertToExcalidrawElements([skeleton as never], { regenerateIds: false });
    const madeCell = made.find((e) => e.id === cellId)!;
    const madeText = made.find((e) => e.type === "text") as (El & Loose) | undefined;
    const cellData = { ...((prev?.customData as Loose | undefined) ?? {}), [CELL_KEY]: { table: tableId, r, c } };
    // Arrows bound to the cell stay bound; the text entry is set below.
    const otherBound = (prev?.boundElements ?? []).filter((x) => x.type !== "text");
    let textEl: El | undefined;
    if (madeText) {
      const { id: _id, version: _v, versionNonce: _n, ...rest } = madeText;
      textEl = prevText
        ? newElementWith(prevText as El, { ...rest, containerId: cellId, groupIds, frameId, ...live } as never)
        : ({ ...madeText, containerId: cellId, groupIds, frameId, ...live } as El);
      keep.add(textEl.id);
    }
    const bound = [...otherBound, ...(textEl ? [{ id: textEl.id, type: "text" as const }] : [])];
    const geo = { x: madeCell.x, y: madeCell.y, width: b.width, height: b.height, groupIds, frameId, customData: cellData, boundElements: bound, ...live };
    if (prev) changed.push(newElementWith(prev as El, { ...geo, ...(opts.restyle || model.style.stripe ? { backgroundColor: fill, ...(opts.restyle ? { strokeColor: stroke } : {}) } : {}) } as never));
    else added.push({ ...madeCell, ...geo } as El);
    if (textEl) (prevText ? changed : added).push(textEl);
  }
  // Cells (and texts) no longer in the table.
  for (const e of parts?.members ?? []) if (!keep.has(e.id)) changed.push(newElementWith(e as El, { isDeleted: true } as never));
  return { container, changed, added };
}

/** Apply a build as one scene update (added elements go on top). */
export function commitTable(api: ExcalidrawImperativeAPI, r: BuildResult, capture: "now" | "join" = "now", appState?: Partial<AppState>): void {
  const byId = new Map(r.changed.map((e) => [e.id, e]));
  const els = api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e);
  api.updateScene({
    elements: [...els, ...r.added],
    ...(appState ? { appState: appState as AppState } : {}),
    captureUpdate: capture === "now" ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.EVENTUALLY,
  });
}

/** Group selection of a table (what a click selects). */
export function tableSelection(r: BuildResult): Partial<AppState> {
  const sel: Record<string, true> = {};
  for (const e of [...r.changed, ...r.added]) if (!e.isDeleted) sel[e.id] = true;
  const g = r.container.groupIds.at(-1);
  return { selectedElementIds: sel, selectedGroupIds: g ? { [g]: true } : {}, editingGroupId: null } as Partial<AppState>;
}

/** Insert a new table; returns its container id. One undo step; the table is selected. */
export function insertTable(api: ExcalidrawImperativeAPI, cells: readonly (readonly unknown[])[], opts: NewTableOptions & { at?: { x: number; y: number }; center?: { x: number; y: number }; select?: boolean } = {}): El {
  const model = tableFromCells(cells, opts);
  const st = api.getAppState();
  let at = opts.at;
  if (!at) {
    const c = opts.center ?? { x: st.width / 2 / st.zoom.value - st.scrollX, y: st.height / 2 / st.zoom.value - st.scrollY };
    const probe = tableLayout(model, (t, w) => measureCell(t, w, { fontSize: model.style.fontSize, fontFamily: st.currentItemFontFamily }));
    at = { x: Math.round(c.x - probe.width / 2), y: Math.round(c.y - probe.height / 2) };
  }
  const r = buildTable(model, null, { at, fontFamily: st.currentItemFontFamily });
  commitTable(api, r, "now", opts.select === false ? undefined : tableSelection(r));
  return r.container;
}

/**
 * Change a table through its model (`fn` gets the model with the scene's cell ids and texts). One
 * undo step. Returns the new model, or null when `id` is not part of a table.
 */
export function updateTable(api: ExcalidrawImperativeAPI, id: string, fn: (m: TableModel) => TableModel, opts: { restyle?: boolean; capture?: "now" | "join"; appState?: Partial<AppState> } = {}): TableModel | null {
  const parts = partsOf(api.getSceneElements(), id);
  if (!parts) return null;
  const base = { ...(modelFromScene(parts) ?? parts.model), ids: idsOf(parts) };
  const next = fn(base);
  const r = buildTable(next, parts, { restyle: opts.restyle });
  commitTable(api, r, opts.capture ?? "now", opts.appState);
  return storedModel(next);
}

// ---------- reading hand edits back (App onChange) ----------

const pending = new WeakMap<ExcalidrawImperativeAPI, boolean>();

/**
 * After a change by hand: tables whose cell text was typed (or whose cells grew, were copied or
 * scaled) get their model updated and are laid out again, joined to that change (EVENTUALLY). Not
 * while a text is being edited, something is drawn or the pointer is down.
 */
export function syncTables(api: ExcalidrawImperativeAPI, elements: readonly El[], appState: AppState): void {
  if (appState.editingTextElement || appState.newElement || appState.cursorButton === "down" || appState.multiElement) return;
  if (!elements.some((e) => !e.isDeleted && isTableContainer(e))) return;
  if (pending.get(api)) return;
  if (!tablesIn(elements).some(needsSync)) return;
  pending.set(api, true);
  queueMicrotask(() => {
    pending.set(api, false);
    const st = api.getAppState();
    if (st.editingTextElement || st.cursorButton === "down") return;
    const all = api.getSceneElements() as El[];
    const changed: El[] = [];
    const added: El[] = [];
    for (const p of tablesIn(all)) {
      if (!needsSync(p)) continue;
      let m = modelFromScene(p) ?? p.model;
      const sum = p.model.colWidths.reduce((a, b) => a + b, 0);
      const ratio = p.container.width / sum;
      // A group resize scales the whole table (Excalidraw keeps the proportions of grouped elements).
      if (Math.abs(ratio - 1) > 0.01 && p.cells[0][0] && Math.abs(p.cells[0][0].width / p.model.colWidths[0] - ratio) < 0.02) m = scaledModel(m, ratio);
      const r = buildTable({ ...m, ids: idsOf(p) }, p);
      changed.push(...r.changed);
      added.push(...r.added);
    }
    if (changed.length || added.length) commitTable(api, { container: changed[0], changed, added }, "join");
  });
}

function needsSync(p: TableParts<TEl>): boolean {
  return !!modelFromScene(p) || tableDrift(p);
}

// ---------- small helpers for menus / MCP ----------

/** The model of the table holding `id`, with the scene's texts. */
export function modelOf(elements: readonly El[], id: string): TableModel | null {
  const p = partsOf(elements, id);
  return p ? storedModel(modelFromScene(p) ?? p.model) : null;
}

/** The table and cell of the current selection (one cell selected inside a table, or the table). */
export function selectedTableCell(api: ExcalidrawImperativeAPI): { table: El; r: number; c: number } | { table: El; r: null; c: null } | null {
  const st = api.getAppState();
  const els = api.getSceneElements() as El[];
  const ids = Object.keys(st.selectedElementIds).filter((k) => st.selectedElementIds[k]);
  const editing = st.editingTextElement?.id;
  if (editing) ids.unshift(editing);
  for (const id of ids) {
    const c = cellOf(els, els.find((e) => e.id === id));
    if (c && (ids.length <= 2 || editing)) return { table: c.table, r: c.r, c: c.c };
  }
  for (const id of ids) {
    const t = tableOfElement(els, els.find((e) => e.id === id));
    if (t) return { table: t, r: null, c: null };
  }
  return null;
}

/** Ids of the cell elements that make up row r / column c (for selecting them). */
export function textsOfTable(p: TableParts): string[] {
  return p.members.filter((e) => e.type === "text").map((e) => e.id);
}

export { tableModelOf };

export type CellTarget = { table: El; r: number | null; c: number | null };

/**
 * A row / column op on `target` (a right-clicked cell) or the selection's cell / table. With the
 * whole table selected, "above" / "left" go first and "below" / "right" last. One undo step.
 * Returns a message for a toast (warn when nothing happened).
 */
export function tableOp(api: ExcalidrawImperativeAPI, op: TableOpId, target?: CellTarget | null): { message: string; warn?: boolean } {
  const t = target ?? selectedTableCell(api);
  if (!t) return { message: "Select a table or one of its cells first", warn: true };
  const m = modelOf(api.getSceneElements() as El[], t.table.id);
  if (!m) return { message: "Select a table or one of its cells first", warn: true };
  const r = t.r;
  const c = t.c;
  if ((op === "deleteRow" || op === "deleteCol") && (r === null || c === null)) return { message: "Right-click the cell whose row or column to delete (or select it inside the table)", warn: true };
  if (op === "deleteRow" && m.rows <= 1) return { message: "A table keeps at least one row", warn: true };
  if (op === "deleteCol" && m.cols <= 1) return { message: "A table keeps at least one column", warn: true };
  const fn: Record<TableOpId, (x: TableModel) => TableModel> = {
    rowAbove: (x) => insertRow(x, r ?? 0),
    rowBelow: (x) => insertRow(x, r === null ? x.rows : r + 1),
    colLeft: (x) => insertCol(x, c ?? 0),
    colRight: (x) => insertCol(x, c === null ? x.cols : c + 1),
    deleteRow: (x) => deleteRow(x, r!),
    deleteCol: (x) => deleteCol(x, c!),
    toggleHeader: (x) => setHeader(x, !x.header),
  };
  const next = updateTable(api, t.table.id, fn[op], { restyle: op === "toggleHeader" });
  if (!next) return { message: "That table could not be changed", warn: true };
  const messages: Record<TableOpId, string> = {
    rowAbove: "Row inserted",
    rowBelow: "Row inserted",
    colLeft: "Column inserted",
    colRight: "Column inserted",
    deleteRow: "Row deleted",
    deleteCol: "Column deleted",
    toggleHeader: next.header ? "Header row on" : "Header row off",
  };
  return { message: `${messages[op]} (${next.rows} × ${next.cols})` };
}

/** The selected (or given) table as CSV or Markdown text. */
export function tableText(api: ExcalidrawImperativeAPI, format: "csv" | "markdown", target?: CellTarget | null): string | null {
  const t = target ?? selectedTableCell(api);
  const m = t ? modelOf(api.getSceneElements() as El[], t.table.id) : null;
  return m ? (format === "csv" ? toCsv(m) : toMarkdown(m)) : null;
}

// ---------- build_diagram tables ----------

/** A spec's table nodes get the width and height of their table (the layout places boxes that size). */
export function sizeTableNodes<S extends { nodes: { table?: DiagramTable; width?: number; height?: number }[] }>(spec: S, fontFamily: number): S {
  if (!spec.nodes.some((n) => n.table)) return spec;
  return {
    ...spec,
    nodes: spec.nodes.map((n) => {
      if (!n.table) return n;
      const m = modelOfSpec(n.table);
      const l = tableLayout(m, (t, w) => measureCell(t, w, { fontSize: m.style.fontSize, fontFamily }));
      return { ...n, width: l.width, height: l.height };
    }),
  };
}

const modelOfSpec = (t: DiagramTable): TableModel => tableFromCells(t.rows, { header: t.header ?? true, colWidths: t.columnWidths, style: t.style });

const DIAGRAM_KEYS = new Set(["mydrawDiagram", "mydrawZoneId", "mydrawDiagramSpec", "mydrawPinned"]);

/**
 * build_diagram table nodes: the box the layout placed is swapped for a table whose container
 * takes the node's id (arrows stay bound), its diagram / zone data and its groups and frame.
 */
export function swapTableNodes(added: El[], spec: { nodes: { id: string; table?: DiagramTable; data?: Record<string, unknown> }[] }, fontFamily: number): El[] {
  const want = spec.nodes.filter((n) => n.table);
  if (!want.length) return added;
  let out = [...added];
  for (const n of want) {
    const node = out.find((e) => e.id === n.id);
    if (!node) continue;
    const label = out.find((e) => e.type === "text" && (e as El & { containerId?: string | null }).containerId === n.id);
    const keep = Object.fromEntries(Object.entries(node.customData ?? {}).filter(([k]) => DIAGRAM_KEYS.has(k) || !k.startsWith("mydraw")));
    const memberKeep = Object.fromEntries(Object.entries(keep).filter(([k]) => k === "mydrawDiagram" || k === "mydrawZoneId"));
    const r = buildTable(modelOfSpec(n.table!), null, { at: { x: node.x, y: node.y }, id: n.id, fontFamily, data: keep });
    const g = r.container.groupIds[0];
    const arrows = (node.boundElements ?? []).filter((x) => x.type === "arrow");
    const els = r.added.map((e) => {
      const base = { ...e, groupIds: [g, ...node.groupIds], frameId: node.frameId } as El;
      if (e.id === n.id) return { ...base, boundElements: [...(e.boundElements ?? []), ...arrows] } as El;
      return { ...base, customData: { ...(e.customData ?? {}), ...memberKeep } } as El;
    });
    out = [...out.filter((e) => e.id !== n.id && e.id !== label?.id), ...els];
  }
  return out;
}

/** add_table: elements of a new table at (0, 0) (the caller moves them into place). */
export function tableElements(cells: readonly (readonly unknown[])[], opts: NewTableOptions & { fontFamily: number; align?: CellAlign[] }): { container: El; elements: El[]; model: TableModel } {
  const model = tableFromCells(cells, opts);
  const r = buildTable(model, null, { at: { x: 0, y: 0 }, fontFamily: opts.fontFamily });
  return { container: r.container, elements: r.added, model };
}
