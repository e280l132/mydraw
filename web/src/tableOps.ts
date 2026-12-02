// Table element (plan-upgrades item 20), the renderer side: model -> tableLayout -> elements
// (same ids where a cell still exists), one undo step per change; a cell text typed in Excalidraw's
// editor is read back into the model in App's onChange (syncTables, EVENTUALLY so it joins the
// edit). The model is pure in shared/table.ts; editing by hand (cell keys, border drag, paste,
// double-click into a cell) is in web/src/tableEdit.ts.
import { CaptureUpdateAction, convertToExcalidrawElements, newElementWith } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { TableOpId } from "../../shared/types";
import {
  CELL_APPLIED_KEY,
  absorbLook,
  type AppliedLook,
  CELL_KEY,
  CELL_LOOK_KEY,
  CELL_TEXT_KEY,
  cellRefOf,
  normalizeCellLook,
  patchLook,
  type CellLook,
  type CellLookPatch,
  deleteCols,
  deleteRows,
  insertCols,
  insertRows,
  rangeOf,
  setCell,
  setHeader,
  type CellRange,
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
  /** Every cell without a look of its own takes the model's fills, borders and text style again. */
  restyle?: boolean;
  /** Defaults for a new table's texts. */
  fontFamily?: number;
  /** Id for a new container. */
  id?: string;
  /** Extra customData for a new container (e.g. a diagram id). */
  data?: Loose;
  /** Look changes per cell element id (Table cells section, MCP cellStyle); null = back to default. */
  looks?: Record<string, CellLookPatch>;
}

export interface BuildResult {
  container: El;
  changed: El[];
  added: El[];
}

interface TextStyle {
  fontSize: number;
  fontFamily: number;
  strokeColor: string;
  textAlign: CellAlign;
}

/**
 * Elements for `model`: the existing table's (`parts`) updated in place, keeping ids where a cell
 * still exists (model.ids, else the scene's) and arrows bound to cells. Looks: a cell's own look
 * (customData.mydrawCellLook) wins; else a fill / border / text style still at the old table
 * default follows the model (header toggle, zebra, style change), and one set by hand is kept.
 */
export function buildTable(model: TableModel, parts: TableParts<TEl> | null, opts: BuildOptions = {}): BuildResult {
  const old = parts?.container;
  const oldModel = parts?.model;
  const ids = model.ids ?? (parts ? idsOf(parts) : undefined);
  const oldById = new Map<string, TEl>();
  for (const e of parts?.members ?? []) oldById.set(e.id, e);
  const textOf = (cell: TEl | undefined): (TEl & Loose) | undefined => {
    const ref = cell?.boundElements?.find((b) => b.type === "text");
    return ref ? (oldById.get(ref.id) as TEl & Loose | undefined) : undefined;
  };
  // Tables made before cell texts were marked: every text counts as laid out.
  const legacy = !!parts && !parts.members.some((e) => e.type === "text" && (e.customData as Loose | undefined)?.[CELL_TEXT_KEY]);
  const marked = (t: (TEl & Loose) | undefined) => !!t && (legacy || !!t.customData?.[CELL_TEXT_KEY]);
  const anyText = parts?.members.find((e) => e.type === "text" && marked(e as TEl & Loose) && !normalizeCellLook(cellOfText(e)?.customData?.[CELL_LOOK_KEY]).fontFamily) as (TEl & Loose) | undefined;
  function cellOfText(t: TEl): TEl | undefined {
    return t.containerId ? oldById.get(t.containerId) : undefined;
  }
  const baseFamily = (anyText?.fontFamily as number | undefined) ?? opts.fontFamily ?? 6;
  const cellAt = (r: number, c: number) => {
    const id = ids?.[r]?.[c];
    return id ? oldById.get(id) : undefined;
  };
  const defaultText = (c: number): TextStyle => ({ fontSize: model.style.fontSize, fontFamily: baseFamily, strokeColor: model.style.textColor, textAlign: model.align?.[c] ?? "left" });
  /** A cell's id: the existing element's, else the one model.ids planned for a new cell (MCP cellStyle). */
  const idAt = (r: number, c: number): string | undefined => cellAt(r, c)?.id ?? (ids?.[r]?.[c] || undefined);
  const lookOf = (prev: TEl | undefined, id?: string): CellLook => {
    const own = normalizeCellLook(prev?.customData?.[CELL_LOOK_KEY]);
    const key = prev?.id ?? id;
    const patch = key ? opts.looks?.[key] : undefined;
    return patch ? patchLook(own, patch) : own;
  };
  const cleared = (prev: TEl | undefined, k: keyof CellLook) => !!prev && opts.looks?.[prev.id]?.[k] === null;
  const textStyleAt = (r: number, c: number): TextStyle => {
    const prev = cellAt(r, c);
    const t = textOf(prev);
    const def = defaultText(c);
    const oldDef = oldModel ? { fontSize: oldModel.style.fontSize, strokeColor: oldModel.style.textColor, textAlign: oldModel.align?.[c] ?? "left" } : null;
    let st: TextStyle = def;
    if (t && marked(t) && !opts.restyle) {
      // Each field set by hand stays; one still at the old default follows the new default.
      st = {
        fontSize: oldDef && t.fontSize === oldDef.fontSize ? def.fontSize : (t.fontSize as number),
        fontFamily: t.fontFamily as number,
        strokeColor: oldDef && t.strokeColor === oldDef.strokeColor ? def.strokeColor : (t.strokeColor as string),
        textAlign: oldDef && t.textAlign === oldDef.textAlign ? def.textAlign : (t.textAlign as CellAlign),
      };
    }
    if (cleared(prev, "fontSize")) st = { ...st, fontSize: def.fontSize };
    if (cleared(prev, "fontFamily")) st = { ...st, fontFamily: def.fontFamily };
    if (cleared(prev, "textColor")) st = { ...st, strokeColor: def.strokeColor };
    if (cleared(prev, "align")) st = { ...st, textAlign: def.textAlign };
    const look = lookOf(prev, idAt(r, c));
    return {
      fontSize: look.fontSize ?? st.fontSize,
      fontFamily: look.fontFamily ?? st.fontFamily,
      strokeColor: look.textColor ?? st.strokeColor,
      textAlign: look.align ?? st.textAlign,
    };
  };
  const styles = new Map<string, TextStyle>();
  const styleAt = (r: number, c: number) => {
    const k = `${r},${c}`;
    let v = styles.get(k);
    if (!v) styles.set(k, (v = textStyleAt(r, c)));
    return v;
  };
  const layout = tableLayout(model, (text, w, r, c) => measureCell(text, w, styleAt(r, c)));
  const origin = opts.at ?? (old ? { x: old.x, y: old.y } : { x: 0, y: 0 });
  const tableId = old?.id ?? opts.id ?? randomId();
  const groupIds = old?.groupIds.length ? [...old.groupIds] : [randomId()];
  const frameId = old?.frameId ?? null;
  const live = { locked: false, isDeleted: false };
  const changed: El[] = [];
  const added: El[] = [];

  const kData = { ...(old?.customData ?? {}), ...(opts.data ?? {}), [TABLE_KEY]: storedModel(model) };
  const borderFollows = (stroke: string) => opts.restyle || !oldModel || stroke === oldModel.style.border;
  let container: El;
  if (old) {
    container = newElementWith(old as El, { x: origin.x, y: origin.y, width: layout.width, height: layout.height, customData: kData, ...live, ...(borderFollows(old.strokeColor) ? { strokeColor: model.style.border } : {}) } as never);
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
    const prevText = textOf(prev);
    const text = model.cells[r][c];
    const cellId = prev?.id ?? idAt(r, c) ?? randomId();
    keep.add(cellId);
    const look = lookOf(prev, cellId);
    let fill: string;
    if (look.fill) fill = look.fill;
    else if (!prev || opts.restyle || cleared(prev, "fill")) fill = cellFill(model, r);
    else {
      const oldR = cellRefOf(prev.customData)?.r;
      const oldDefault = oldModel && oldR !== undefined && oldR < oldModel.rows ? cellFill(oldModel, oldR) : undefined;
      fill = prev.backgroundColor === oldDefault ? cellFill(model, r) : prev.backgroundColor;
    }
    const stroke = look.border ?? (!prev || cleared(prev, "border") || borderFollows(prev.strokeColor) ? model.style.border : prev.strokeColor);
    const shape: Loose = prev
      ? { strokeColor: stroke, backgroundColor: fill, fillStyle: prev.fillStyle, strokeWidth: prev.strokeWidth, strokeStyle: prev.strokeStyle, roughness: prev.roughness, opacity: prev.opacity }
      : { strokeColor: stroke, backgroundColor: fill, fillStyle: "solid", strokeWidth: 1, roughness: 0 };
    const ts = styleAt(r, c);
    const skeleton: Loose = {
      type: "rectangle",
      id: cellId,
      x: origin.x + b.x,
      y: origin.y + b.y,
      width: b.width,
      height: b.height,
      roundness: null,
      ...shape,
      ...(text ? { label: { text, ...ts, verticalAlign: "middle" } } : {}),
    };
    const made = convertToExcalidrawElements([skeleton as never], { regenerateIds: false });
    const madeCell = made.find((e) => e.id === cellId)!;
    const madeText = made.find((e) => e.type === "text") as (El & Loose) | undefined;
    const cellData: Loose = { ...((prev?.customData as Loose | undefined) ?? {}), [CELL_KEY]: { table: tableId, r, c } };
    if (Object.keys(look).length) cellData[CELL_LOOK_KEY] = look;
    else delete cellData[CELL_LOOK_KEY];
    // What was drawn, so a change by hand can be told apart later (syncTables → absorbLook).
    cellData[CELL_APPLIED_KEY] = { fill, border: stroke, ...(text ? { textColor: ts.strokeColor, fontSize: ts.fontSize, fontFamily: ts.fontFamily, align: ts.textAlign } : {}) };
    // Arrows bound to the cell stay bound; the text entry is set below.
    const otherBound = (prev?.boundElements ?? []).filter((x) => x.type !== "text");
    let textEl: El | undefined;
    if (madeText) {
      const { id: _id, version: _v, versionNonce: _n, customData: _cd, ...rest } = madeText;
      const textData = { ...((prevText?.customData as Loose | undefined) ?? {}), [CELL_TEXT_KEY]: true };
      textEl = prevText
        ? newElementWith(prevText as El, { ...rest, customData: textData, containerId: cellId, groupIds, frameId, ...live } as never)
        : ({ ...madeText, customData: textData, containerId: cellId, groupIds, frameId, ...live } as El);
      keep.add(textEl.id);
    }
    const bound = [...otherBound, ...(textEl ? [{ id: textEl.id, type: "text" as const }] : [])];
    const geo = { x: madeCell.x, y: madeCell.y, width: b.width, height: b.height, groupIds, frameId, customData: cellData, boundElements: bound, backgroundColor: fill, strokeColor: stroke, ...live };
    if (prev) changed.push(newElementWith(prev as El, geo as never));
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
export function updateTable(api: ExcalidrawImperativeAPI, id: string, fn: (m: TableModel) => TableModel, opts: { restyle?: boolean; capture?: "now" | "join"; appState?: Partial<AppState>; looks?: Record<string, CellLookPatch> } = {}): TableModel | null {
  const parts = partsOf(api.getSceneElements(), id);
  if (!parts) return null;
  const base = { ...(modelFromScene(parts) ?? parts.model), ids: idsOf(parts) };
  const next = fn(base);
  const r = buildTable(next, parts, { restyle: opts.restyle, looks: opts.looks });
  commitTable(api, r, opts.capture ?? "now", opts.appState);
  return storedModel(next);
}

/**
 * Before typing into an empty cell: give it an empty text in the table's style (the cell's own look
 * or the table's), so the editor opens in that font and colour instead of Excalidraw's defaults for
 * new text. No undo step; an editor closed with nothing typed removes it again.
 */
export function ensureCellText(api: ExcalidrawImperativeAPI, cellId: string): void {
  const els = api.getSceneElements() as El[];
  const cell = els.find((e) => e.id === cellId);
  const hit = cellOf(els, cell);
  if (!cell || !hit || cell.boundElements?.some((b) => b.type === "text")) return;
  const parts = partsOf(els, hit.table.id);
  if (!parts) return;
  const base = { ...(modelFromScene(parts) ?? parts.model), ids: idsOf(parts) };
  const r = buildTable(setCell(base, hit.r, hit.c, "x"), parts);
  const text = r.added.find((e) => e.type === "text" && (e as El & { containerId?: string | null }).containerId === cellId);
  const newCell = r.changed.find((e) => e.id === cellId);
  if (!text || !newCell) return;
  const empty = { ...text, text: "", originalText: "" } as El;
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted().map((e) => (e.id === cellId ? newCell : e)), empty],
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}

// ---------- reading hand edits back (App onChange) ----------

const pending = new WeakMap<ExcalidrawImperativeAPI, boolean>();

// Whether a pointer is really down. Excalidraw's appState.cursorButton can stay "down" after a
// press it never saw released (a right-click that opened the context menu, a press we took).
let pointerDown = false;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => (pointerDown = true), true);
  window.addEventListener("pointerup", () => (pointerDown = false), true);
  window.addEventListener("pointercancel", () => (pointerDown = false), true);
  window.addEventListener("blur", () => (pointerDown = false));
}

/**
 * After a change by hand: tables whose cell text was typed (or whose cells grew, were copied or
 * scaled) get their model updated and are laid out again, joined to that change (EVENTUALLY). Not
 * while a text is being edited, something is drawn or the pointer is down.
 */
export function syncTables(api: ExcalidrawImperativeAPI, elements: readonly El[], appState: AppState): void {
  if (appState.editingTextElement || appState.newElement || (appState.cursorButton === "down" && pointerDown) || appState.multiElement) return;
  if (!elements.some((e) => !e.isDeleted && isTableContainer(e))) return;
  if (pending.get(api)) return;
  if (!tablesIn(elements).some(needsSync)) return;
  pending.set(api, true);
  // After Excalidraw has committed the change that triggered this (a microtask could run before its
  // store records an IMMEDIATELY update, and the EVENTUALLY commit below would swallow that undo step).
  window.setTimeout(() => {
    pending.set(api, false);
    const st = api.getAppState();
    if (st.editingTextElement || (st.cursorButton === "down" && pointerDown)) return;
    const all = api.getSceneElements() as El[];
    const changed: El[] = [];
    const added: El[] = [];
    for (const p of tablesIn(all)) {
      if (!needsSync(p)) continue;
      let m = modelFromScene(p) ?? p.model;
      const looks = handLooks(p);
      const sum = p.model.colWidths.reduce((a, b) => a + b, 0);
      const ratio = p.container.width / sum;
      // A group resize scales the whole table (Excalidraw keeps the proportions of grouped elements).
      if (Math.abs(ratio - 1) > 0.01 && p.cells[0][0] && Math.abs(p.cells[0][0].width / p.model.colWidths[0] - ratio) < 0.02) m = scaledModel(m, ratio);
      const r = buildTable({ ...m, ids: idsOf(p) }, p, { looks });
      // The container frames the cells: a fill given to the whole table went to its cells.
      if (r.container.backgroundColor !== "transparent") {
        const k = newElementWith(r.container as never, { backgroundColor: "transparent" } as never) as El;
        r.changed[r.changed.indexOf(r.container)] = k;
      }
      changed.push(...r.changed);
      added.push(...r.added);
    }
    if (changed.length || added.length) commitTable(api, { container: changed[0], changed, added }, "join");
  }, 0);
}

function needsSync(p: TableParts<TEl>): boolean {
  return !!p.reshaped || !!modelFromScene(p) || tableDrift(p) || Object.keys(handLooks(p)).length > 0 || (p.container.backgroundColor !== "transparent" && !p.container.isDeleted);
}

/** Looks changed on cells by hand since the table drew them, per cell id (they become the cells' own). */
function handLooks(p: TableParts<TEl>): Record<string, CellLookPatch> {
  const out: Record<string, CellLookPatch> = {};
  const byId = new Map(p.members.map((e) => [e.id, e]));
  for (const row of p.cells) {
    for (const cell of row) {
      if (!cell) continue;
      const applied = cell.customData?.[CELL_APPLIED_KEY] as AppliedLook | undefined;
      if (!applied) continue;
      const tid = cell.boundElements?.find((b) => b.type === "text")?.id;
      const t = tid ? (byId.get(tid) as (TEl & Loose) | undefined) : undefined;
      const now: AppliedLook = { fill: cell.backgroundColor, border: cell.strokeColor };
      if (t && t.customData?.[CELL_TEXT_KEY]) Object.assign(now, { textColor: t.strokeColor, fontSize: t.fontSize, fontFamily: t.fontFamily, align: t.textAlign });
      const patch = absorbLook(applied, now);
      if (Object.keys(patch).length) out[cell.id] = patch;
    }
  }
  return out;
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

export type CellTarget = { table: El; r: number | null; c: number | null; range?: CellRange | null };

/** The cells selected inside one table (after entering it), with the rows / columns they span. */
export function selectedCells(api: ExcalidrawImperativeAPI): { table: El; cells: { id: string; r: number; c: number }[]; range: CellRange } | null {
  const st = api.getAppState();
  const els = api.getSceneElements() as El[];
  const byId = new Map(els.map((e) => [e.id, e]));
  let table: El | null = null;
  const cells: { id: string; r: number; c: number }[] = [];
  for (const id of Object.keys(st.selectedElementIds)) {
    if (!st.selectedElementIds[id]) continue;
    let el = byId.get(id);
    if (el?.type === "text" && (el as El & { containerId?: string | null }).containerId) el = byId.get((el as El & { containerId: string }).containerId);
    const hit = cellOf(els, el);
    if (!hit) continue;
    if (table && table.id !== hit.table.id) return null;
    table = hit.table;
    if (!cells.some((x) => x.id === el!.id)) cells.push({ id: el!.id, r: hit.r, c: hit.c });
  }
  const range = rangeOf(cells);
  return table && range ? { table, cells, range } : null;
}

/** The selection as a table op target: the highlighted cells' range, else the selected cell or table. */
export function selectionTarget(api: ExcalidrawImperativeAPI): CellTarget | null {
  const sel = selectedCells(api);
  if (sel && api.getAppState().editingGroupId) {
    const { r0, c0 } = sel.range;
    return { table: sel.table, r: r0, c: c0, range: sel.range };
  }
  return selectedTableCell(api);
}

/**
 * The cells a look applies to: the selected cells of a table, else every cell of the selected
 * table(s). Keyed by table id.
 */
export function lookTargets(api: ExcalidrawImperativeAPI): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const sel = selectedCells(api);
  if (sel && api.getAppState().editingGroupId) {
    out.set(sel.table.id, sel.cells.map((x) => x.id));
    return out;
  }
  const st = api.getAppState();
  const els = api.getSceneElements() as El[];
  const byId = new Map(els.map((e) => [e.id, e]));
  for (const id of Object.keys(st.selectedElementIds)) {
    if (!st.selectedElementIds[id]) continue;
    const t = tableOfElement(els, byId.get(id));
    if (!t || out.has(t.id)) continue;
    const p = partsOf(els, t.id);
    if (p) out.set(t.id, p.cells.flat().filter((x): x is TEl => !!x).map((x) => x.id));
  }
  return out;
}

/** The common look of cells (a field is set only when every cell has the same value). */
export function commonLook(api: ExcalidrawImperativeAPI, targets: Map<string, string[]>): { fill?: string; textColor?: string; fontSize?: number; fontFamily?: number; align?: CellAlign; custom: boolean } {
  const els = api.getSceneElements() as El[];
  const byId = new Map(els.map((e) => [e.id, e]));
  const vals: Record<string, Set<unknown>> = { fill: new Set(), textColor: new Set(), fontSize: new Set(), fontFamily: new Set(), align: new Set() };
  let custom = false;
  for (const ids of targets.values()) {
    for (const id of ids) {
      const cell = byId.get(id);
      if (!cell) continue;
      if (Object.keys(normalizeCellLook(cell.customData?.[CELL_LOOK_KEY])).length) custom = true;
      vals.fill.add(cell.backgroundColor);
      const tid = cell.boundElements?.find((b) => b.type === "text")?.id;
      const t = tid ? (byId.get(tid) as (El & Loose) | undefined) : undefined;
      if (t) {
        vals.textColor.add(t.strokeColor);
        vals.fontSize.add(t.fontSize);
        vals.fontFamily.add(t.fontFamily);
        vals.align.add(t.textAlign);
      }
    }
  }
  const one = <T,>(k: string): T | undefined => (vals[k].size === 1 ? ([...vals[k]][0] as T) : undefined);
  return { fill: one("fill"), textColor: one("textColor"), fontSize: one("fontSize"), fontFamily: one("fontFamily"), align: one("align"), custom };
}

/** Give cells a look of their own (null fields go back to the table's default). One undo step. */
export function styleCells(api: ExcalidrawImperativeAPI, targets: Map<string, string[]>, patch: CellLookPatch | ((cellId: string) => CellLookPatch | undefined), capture: "now" | "join" = "now"): number {
  let n = 0;
  const st = api.getAppState();
  const keep = { selectedElementIds: st.selectedElementIds, selectedGroupIds: st.selectedGroupIds, editingGroupId: st.editingGroupId } as Partial<AppState>;
  const changed: El[] = [];
  const added: El[] = [];
  for (const [tableId, ids] of targets) {
    const parts = partsOf(api.getSceneElements() as El[], tableId);
    if (!parts) continue;
    const looks: Record<string, CellLookPatch> = {};
    for (const id of ids) {
      const p = typeof patch === "function" ? patch(id) : patch;
      if (p) looks[id] = p;
    }
    const base = { ...(modelFromScene(parts) ?? parts.model), ids: idsOf(parts) };
    const r = buildTable(base, parts, { looks });
    changed.push(...r.changed);
    added.push(...r.added);
    n += ids.length;
  }
  if (changed.length || added.length) commitTable(api, { container: changed[0], changed, added }, capture, keep);
  return n;
}

/**
 * A row / column op on `target` (a right-clicked cell) or the selection's cell / table. With the
 * whole table selected, "above" / "left" go first and "below" / "right" last. One undo step.
 * Returns a message for a toast (warn when nothing happened).
 */
export function tableOp(api: ExcalidrawImperativeAPI, op: TableOpId, target?: CellTarget | null): { message: string; warn?: boolean } {
  const t: CellTarget | null = target ?? selectionTarget(api);
  if (!t) return { message: "Select a table or one of its cells first", warn: true };
  const m = modelOf(api.getSceneElements() as El[], t.table.id);
  if (!m) return { message: "Select a table or one of its cells first", warn: true };
  const r = t.r;
  const c = t.c;
  // Several cells highlighted: as many rows / columns as they span, next to them.
  const g = t.range ?? (r !== null && c !== null ? { r0: r, r1: r, c0: c, c1: c } : null);
  const nr = g ? g.r1 - g.r0 + 1 : 1;
  const nc = g ? g.c1 - g.c0 + 1 : 1;
  if ((op === "deleteRow" || op === "deleteCol") && !g) return { message: "Right-click the cell whose row or column to delete (or select it inside the table)", warn: true };
  if (op === "deleteRow" && nr >= m.rows) return { message: "A table keeps at least one row", warn: true };
  if (op === "deleteCol" && nc >= m.cols) return { message: "A table keeps at least one column", warn: true };
  const fn: Record<TableOpId, (x: TableModel) => TableModel> = {
    rowAbove: (x) => insertRows(x, g ? g.r0 : 0, nr),
    rowBelow: (x) => insertRows(x, g ? g.r1 + 1 : x.rows, nr),
    colLeft: (x) => insertCols(x, g ? g.c0 : 0, nc),
    colRight: (x) => insertCols(x, g ? g.c1 + 1 : x.cols, nc),
    deleteRow: (x) => deleteRows(x, g!.r0, g!.r1),
    deleteCol: (x) => deleteCols(x, g!.c0, g!.c1),
    toggleHeader: (x) => setHeader(x, !x.header),
  };
  const next = updateTable(api, t.table.id, fn[op], { restyle: op === "toggleHeader" });
  if (!next) return { message: "That table could not be changed", warn: true };
  const messages: Record<TableOpId, string> = {
    rowAbove: nr > 1 ? `${nr} rows inserted` : "Row inserted",
    rowBelow: nr > 1 ? `${nr} rows inserted` : "Row inserted",
    colLeft: nc > 1 ? `${nc} columns inserted` : "Column inserted",
    colRight: nc > 1 ? `${nc} columns inserted` : "Column inserted",
    deleteRow: nr > 1 ? `${nr} rows deleted` : "Row deleted",
    deleteCol: nc > 1 ? `${nc} columns deleted` : "Column deleted",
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
