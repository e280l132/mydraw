// Table element (item 20), editing by hand: a double-click on a cell types into it, Tab / ⇧Tab /
// Enter / arrows (at the edge of the text) move the editing to the next cell, a column or row
// border drags to resize, pasted TSV / CSV fills the selected cell's table or makes a new one.
// App installs these as capture listeners (like web/src/zoneEdit.ts) so Excalidraw never sees the
// events we take.
import { CaptureUpdateAction, sceneCoordsToViewportCoords, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { borderAt, fillFrom, fromDelimited, insertRow, moveTarget, resizeCol, resizeRow, type CellMove, type TableParts } from "../../shared/table";
import type { El } from "./agent/sceneOps";
import { visibleElements } from "./elementPipeline";
import { cellOf, insertTable, partsOf, selectedTableCell, tablesIn, updateTable, type TEl } from "./tableOps";


const visible = (api: ExcalidrawImperativeAPI) => visibleElements(api.getSceneElements()) as El[];

/** The table cell under a scene point (topmost table). */
export function cellAtPoint(api: ExcalidrawImperativeAPI, x: number, y: number): { parts: TableParts<TEl>; r: number; c: number; cell: El } | null {
  const tables = tablesIn(visible(api));
  for (let i = tables.length - 1; i >= 0; i--) {
    const p = tables[i];
    const k = p.container;
    if (x < k.x || y < k.y || x > k.x + k.width || y > k.y + k.height) continue;
    for (let r = 0; r < p.model.rows; r++) {
      for (let c = 0; c < p.model.cols; c++) {
        const cell = p.cells[r][c];
        if (cell && x >= cell.x && x <= cell.x + cell.width && y >= cell.y && y <= cell.y + cell.height) return { parts: p, r, c, cell };
      }
    }
  }
  return null;
}

// ---------- typing into a cell ----------

let synthetic = false;

/**
 * Start typing into a cell: select it inside the table's group, then send Excalidraw the
 * double-click it would get on the cell itself (it has no API to start text editing).
 */
export function editCell(api: ExcalidrawImperativeAPI, cellId: string): void {
  const cell = api.getSceneElements().find((e) => e.id === cellId);
  if (!cell) return;
  api.updateScene({
    appState: { editingGroupId: cell.groupIds[0] ?? null, selectedElementIds: { [cell.id]: true }, selectedGroupIds: {} } as Partial<AppState> as AppState,
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  requestAnimationFrame(() => {
    const el = api.getSceneElements().find((e) => e.id === cellId);
    if (!el) return;
    const p = sceneCoordsToViewportCoords({ sceneX: el.x + el.width / 2, sceneY: el.y + el.height / 2 }, api.getAppState());
    const canvas = document.elementsFromPoint(p.x, p.y).find((e) => e instanceof HTMLCanvasElement);
    if (!canvas) return;
    synthetic = true;
    try {
      canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, view: window }));
    } finally {
      synthetic = false;
    }
  });
}

/** A double-click on a table cell (capture): straight into typing, even when the table was not entered yet. */
export function tableDoubleClick(api: ExcalidrawImperativeAPI, e: MouseEvent): boolean {
  if (synthetic || e.metaKey || e.ctrlKey || e.altKey) return false;
  const st = api.getAppState();
  if (st.activeTool.type !== "selection" || st.viewModeEnabled || st.editingTextElement) return false;
  const { x, y } = viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, st);
  const hit = cellAtPoint(api, x, y);
  if (!hit || hit.parts.container.locked) return false;
  editCell(api, hit.cell.id);
  return true;
}

/** Which key moves to another cell (null = the key types as usual). */
function keyMove(e: KeyboardEvent, ta: HTMLTextAreaElement): CellMove | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const { selectionStart: s, selectionEnd: t, value } = ta;
  switch (e.key) {
    case "Tab":
      return e.shiftKey ? "prev" : "next";
    case "Enter":
      return e.shiftKey ? null : "down";
    case "ArrowUp":
      return !e.shiftKey && s === t && value.lastIndexOf("\n", s - 1) === -1 ? "up" : null;
    case "ArrowDown":
      return !e.shiftKey && s === t && value.indexOf("\n", t) === -1 ? "down" : null;
    case "ArrowLeft":
      return !e.shiftKey && s === 0 && t === 0 ? "left" : null;
    case "ArrowRight":
      return !e.shiftKey && s === value.length && t === value.length ? "right" : null;
    default:
      return null;
  }
}

/**
 * Keys while a cell's text is being edited (window capture keydown): Tab / ⇧Tab / Enter / arrows at
 * the edge of the text finish this cell and start the next (Tab past the last cell adds a row;
 * ⇧Enter types a line break). Returns true when it took the key.
 */
export function tableEditKey(api: ExcalidrawImperativeAPI, e: KeyboardEvent): boolean {
  const ta = e.target;
  if (!(ta instanceof HTMLTextAreaElement) || !ta.classList.contains("excalidraw-wysiwyg")) return false;
  const st = api.getAppState();
  const editing = st.editingTextElement;
  if (!editing) return false;
  const els = api.getSceneElements() as El[];
  const here = cellOf(els, els.find((x) => x.id === editing.id) ?? (editing as El));
  if (!here) return false;
  const move = keyMove(e, ta);
  if (!move) return false;
  const p = partsOf(els, here.table.id);
  if (!p) return false;
  const target = moveTarget(p.model, here.r, here.c, move);
  // Enter on the last row just finishes the cell; other keys with nowhere to go type as usual.
  if (!target && e.key !== "Enter") return false;
  e.preventDefault();
  e.stopPropagation();
  const tableId = here.table.id;
  // Blur = Excalidraw submits the text; App's onChange reads it into the model (syncTables).
  ta.blur();
  window.setTimeout(() => {
    let to = target;
    if (to === "append") {
      const m = updateTable(api, tableId, (m) => insertRow(m, m.rows));
      if (!m) return;
      to = { r: m.rows - 1, c: 0 };
    }
    if (!to) return;
    const q = partsOf(api.getSceneElements() as El[], tableId);
    const cell = q?.cells[to.r]?.[to.c];
    if (cell) editCell(api, cell.id);
  }, 30);
  return true;
}

// ---------- dragging a border ----------

/** Column left edges and row top edges as they are in the scene (no measuring). */
function edgesOf(p: TableParts<TEl>) {
  const k = p.container;
  const colX = [0];
  for (const w of p.model.colWidths) colX.push(colX[colX.length - 1] + w);
  const rowY = [0];
  for (let r = 0; r < p.model.rows; r++) {
    const cell = p.cells[r][0];
    rowY.push(cell ? cell.y + cell.height - k.y : rowY[rowY.length - 1]);
  }
  return { colX, rowY, width: k.width, height: k.height };
}

function borderHit(api: ExcalidrawImperativeAPI, clientX: number, clientY: number) {
  const st = api.getAppState();
  const pt = viewportCoordsToSceneCoords({ clientX, clientY }, st);
  const tol = 5 / st.zoom.value;
  const tables = tablesIn(visible(api));
  for (let i = tables.length - 1; i >= 0; i--) {
    const p = tables[i];
    if (p.container.locked) continue;
    const b = borderAt(edgesOf(p), p.container, pt, tol);
    if (b) return { parts: p, ...b, pt };
  }
  return null;
}

/** Hover cursor over a border (col-resize / row-resize), or "". */
export function tableBorderCursor(api: ExcalidrawImperativeAPI, e: PointerEvent): "col" | "row" | "" {
  const st = api.getAppState();
  if (st.activeTool.type !== "selection" || st.viewModeEnabled || st.editingTextElement || e.buttons) return "";
  return borderHit(api, e.clientX, e.clientY)?.axis ?? "";
}

/**
 * A press on a column / row border (capture pointerdown): drag it to resize that column / row
 * (a guide line follows; released = one undo step; Esc cancels). True when it took the press.
 */
export function tableBorderDown(api: ExcalidrawImperativeAPI, e: PointerEvent, root: HTMLElement): boolean {
  if (e.button !== 0 || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return false;
  const st = api.getAppState();
  if (st.activeTool.type !== "selection" || st.viewModeEnabled || st.editingTextElement) return false;
  const hit = borderHit(api, e.clientX, e.clientY);
  if (!hit) return false;
  const { parts, axis, index } = hit;
  const k = parts.container;
  const tableId = k.id;
  const zoom = st.zoom.value;
  const startSize = axis === "col" ? parts.model.colWidths[index] : (parts.cells[index][0]?.height ?? 36);
  const start = axis === "col" ? e.clientX : e.clientY;
  const guide = document.createElement("div");
  guide.className = `md-table-guide md-table-guide-${axis}`;
  const a = sceneCoordsToViewportCoords({ sceneX: k.x, sceneY: k.y }, st);
  const b = sceneCoordsToViewportCoords({ sceneX: k.x + k.width, sceneY: k.y + k.height }, st);
  const place = (client: number) => {
    if (axis === "col") Object.assign(guide.style, { left: `${client}px`, top: `${a.y}px`, height: `${b.y - a.y}px` });
    else Object.assign(guide.style, { top: `${client}px`, left: `${a.x}px`, width: `${b.x - a.x}px` });
  };
  place(start);
  document.body.appendChild(guide);
  root.classList.add(`md-table-resizing-${axis}`);
  let last = start;
  const end = (apply: boolean) => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("keydown", onKey, true);
    guide.remove();
    root.classList.remove(`md-table-resizing-${axis}`);
    if (!apply || Math.abs(last - start) < 1) return;
    const size = startSize + (last - start) / zoom;
    updateTable(api, tableId, (m) => (axis === "col" ? resizeCol(m, index, size) : resizeRow(m, index, size)));
  };
  const onMove = (ev: PointerEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    last = axis === "col" ? ev.clientX : ev.clientY;
    // Not narrower / lower than the minimum.
    const min = (axis === "col" ? 24 : 18) * zoom;
    last = Math.max(start - (startSize * zoom - min), last);
    place(last);
  };
  const onUp = (ev: PointerEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    end(true);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    end(false);
  };
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("keydown", onKey, true);
  return true;
}

// ---------- paste ----------

/**
 * Pasted TSV / CSV (window capture paste, not while typing in a field): fills the selected cell's
 * table from that cell (growing it), the selected table from its top-left, or makes a new table at
 * `at` (the pointer) or the middle of the view. Returns what it did, or null when the text is not a table.
 */
export function pasteTable(api: ExcalidrawImperativeAPI, text: string, at?: { x: number; y: number }): { filled?: string; created?: string } | null {
  if (/^\s*[{[<]/.test(text)) return null; // Excalidraw's own clipboard JSON, SVG, HTML
  const block = fromDelimited(text);
  if (!block) return null;
  const sel = selectedTableCell(api);
  if (sel) {
    updateTable(api, sel.table.id, (m) => fillFrom(m, sel.r ?? 0, sel.c ?? 0, block));
    return { filled: sel.table.id };
  }
  const header = block.length > 1;
  const made = insertTable(api, block, { header, ...(at ? { center: at } : {}) });
  return { created: made.id };
}
