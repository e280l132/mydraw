import { describe, expect, it } from "vitest";
import {
  borderAt,
  CELL_KEY,
  cellFill,
  deleteCol,
  deleteRow,
  fillFrom,
  fromDelimited,
  idsOf,
  insertCol,
  insertRow,
  MIN_COL_WIDTH,
  MIN_ROW_HEIGHT,
  modelFromScene,
  moveCol,
  moveRow,
  moveTarget,
  newTable,
  normalizeTable,
  resizeCol,
  resizeRow,
  scaledModel,
  setCell,
  setHeader,
  storedModel,
  TABLE_KEY,
  tableDrift,
  tableFromCells,
  tableLayout,
  tableParts,
  toCsv,
  toMarkdown,
  toTsv,
  type TableEl,
  type TableModel,
} from "../shared/table";

// 10 px per character on one line of 20 px; wraps at the cell width.
const measure = (text: string, width: number) => {
  const perLine = Math.max(1, Math.floor((width - 10) / 10));
  const lines = text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
  return lines * 20 + 10;
};

describe("table model", () => {
  it("makes an empty table", () => {
    const m = newTable(3, 3);
    expect(m.rows).toBe(3);
    expect(m.cols).toBe(3);
    expect(m.cells).toEqual([["", "", ""], ["", "", ""], ["", "", ""]]);
    expect(m.colWidths).toEqual([120, 120, 120]);
    expect(m.header).toBe(true);
  });

  it("pads ragged rows and sizes columns to their text", () => {
    const m = tableFromCells([["a", "b"], ["c"]]);
    expect(m.cells).toEqual([["a", "b"], ["c", ""]]);
    const wide = tableFromCells([["a very long column heading here"]]);
    expect(wide.colWidths[0]).toBeGreaterThan(200);
  });

  it("normalizes untrusted input", () => {
    expect(normalizeTable(null)).toBeNull();
    expect(normalizeTable({ cells: "x" })).toBeNull();
    const m = normalizeTable({ cells: [["a", 1], [null]], colWidths: [5, "x"], header: false, style: { border: "red", fontSize: 500 }, align: ["right", "bogus"] })!;
    expect(m.cells).toEqual([["a", "1"], ["", ""]]);
    expect(m.colWidths).toEqual([MIN_COL_WIDTH, 120]);
    expect(m.header).toBe(false);
    expect(m.style.border).toBe("red");
    expect(m.style.fontSize).toBe(120);
    expect(m.align).toEqual(["right", "left"]);
  });

  it("lays out rows by their tallest wrapped cell", () => {
    let m = newTable(2, 2);
    m = setCell(m, 1, 0, "a long text that wraps over lines");
    const l = tableLayout(m, measure);
    expect(l.rowHeights[0]).toBe(MIN_ROW_HEIGHT);
    expect(l.rowHeights[1]).toBeGreaterThan(MIN_ROW_HEIGHT);
    expect(l.width).toBe(240);
    expect(l.height).toBe(l.rowHeights[0] + l.rowHeights[1]);
    expect(l.cells[3]).toMatchObject({ r: 1, c: 1, x: 120, y: MIN_ROW_HEIGHT, width: 120 });
    // A dragged row height is a minimum.
    const tall = tableLayout(resizeRow(m, 0, 80), measure);
    expect(tall.rowHeights[0]).toBe(80);
  });

  it("inserts, deletes and moves rows and columns, carrying ids", () => {
    let m: TableModel = { ...tableFromCells([["a", "b"], ["c", "d"]]), ids: [["A", "B"], ["C", "D"]] };
    m = insertRow(m, 1);
    expect(m.cells).toEqual([["a", "b"], ["", ""], ["c", "d"]]);
    expect(m.ids).toEqual([["A", "B"], ["", ""], ["C", "D"]]);
    m = insertCol(m, 0);
    expect(m.cells[0]).toEqual(["", "a", "b"]);
    expect(m.ids![2]).toEqual(["", "C", "D"]);
    expect(m.colWidths.length).toBe(3);
    m = deleteCol(m, 0);
    m = deleteRow(m, 1);
    expect(m.cells).toEqual([["a", "b"], ["c", "d"]]);
    expect(m.ids).toEqual([["A", "B"], ["C", "D"]]);
    m = moveRow(m, 0, 1);
    expect(m.cells).toEqual([["c", "d"], ["a", "b"]]);
    m = moveCol(m, 1, 0);
    expect(m.cells).toEqual([["d", "c"], ["b", "a"]]);
    expect(m.ids).toEqual([["D", "C"], ["B", "A"]]);
  });

  it("keeps at least one row and one column", () => {
    const m = newTable(1, 1);
    expect(deleteRow(m, 0)).toBe(m);
    expect(deleteCol(m, 0)).toBe(m);
  });

  it("resizes columns with a minimum and toggles the header", () => {
    const m = newTable(2, 2);
    expect(resizeCol(m, 0, 5).colWidths[0]).toBe(MIN_COL_WIDTH);
    expect(resizeCol(m, 1, 200.4).colWidths[1]).toBe(200);
    expect(resizeRow(resizeRow(m, 0, 50), 0, null).rowHeights).toBeUndefined();
    const off = setHeader(m, false);
    expect(off.header).toBe(false);
    expect(cellFill(m, 0)).toBe(m.style.headerFill);
    expect(cellFill(off, 0)).toBe(m.style.fill);
    const zebra = { ...m, rows: 4, style: { ...m.style, stripe: "#eee" } };
    expect([0, 1, 2, 3].map((r) => cellFill(zebra, r))).toEqual([m.style.headerFill, m.style.fill, "#eee", m.style.fill]);
  });

  it("fills from a cell, growing the table", () => {
    const m = fillFrom(newTable(2, 2), 1, 1, [["x", "y"], ["z", "w"]]);
    expect(m.rows).toBe(3);
    expect(m.cols).toBe(3);
    expect(m.cells[1]).toEqual(["", "x", "y"]);
    expect(m.cells[2]).toEqual(["", "z", "w"]);
  });

  it("moves between cells", () => {
    const m = newTable(2, 2);
    expect(moveTarget(m, 0, 0, "next")).toEqual({ r: 0, c: 1 });
    expect(moveTarget(m, 0, 1, "next")).toEqual({ r: 1, c: 0 });
    expect(moveTarget(m, 1, 1, "next")).toBe("append");
    expect(moveTarget(m, 1, 0, "prev")).toEqual({ r: 0, c: 1 });
    expect(moveTarget(m, 0, 0, "prev")).toBeNull();
    expect(moveTarget(m, 0, 1, "down")).toEqual({ r: 1, c: 1 });
    expect(moveTarget(m, 1, 1, "down")).toBeNull();
    expect(moveTarget(m, 1, 1, "left")).toEqual({ r: 1, c: 0 });
  });

  it("reads pasted TSV and CSV", () => {
    expect(fromDelimited("a\tb\nc\td\n")).toEqual([["a", "b"], ["c", "d"]]);
    expect(fromDelimited("a,b\r\n\"c,1\",d")).toEqual([["a", "b"], ["c,1", "d"]]);
    expect(fromDelimited("a;b;c\n1;2;3")).toEqual([["a", "b", "c"], ["1", "2", "3"]]);
    // Not tables: one cell, a sentence with a comma, uneven CSV rows.
    expect(fromDelimited("hello")).toBeNull();
    expect(fromDelimited("Hello, world")).toBeNull();
    expect(fromDelimited("a,b\nc")).toBeNull();
    // A single tab-separated column still reads (spreadsheet copies of one column).
    expect(fromDelimited("a\tb")).toEqual([["a", "b"]]);
  });

  it("writes Markdown, CSV and TSV", () => {
    const m: TableModel = { ...tableFromCells([["Host", "IP"], ["web|1", "=1+1"]]), align: ["left", "right"] };
    expect(toMarkdown(m)).toBe("| Host | IP |\n| --- | ---: |\n| web\\|1 | =1+1 |\n");
    expect(toMarkdown(setHeader(m, false)).split("\n")[0]).toBe("|  |  |");
    expect(toCsv(m)).toBe("Host,IP\r\nweb|1,'=1+1\r\n");
    expect(toTsv(m)).toBe("Host\tIP\nweb|1\t=1+1\n");
  });

  it("scales with its container and drops ids when stored", () => {
    const m = { ...newTable(1, 2), ids: [["a", "b"]] };
    const s = scaledModel(m, 2);
    expect(s.colWidths).toEqual([240, 240]);
    expect(s.style.fontSize).toBe(32);
    expect(scaledModel(m, 1)).toBe(m);
    expect("ids" in storedModel(m)).toBe(false);
  });

  it("finds column and row borders", () => {
    const l = tableLayout(newTable(2, 2), measure);
    expect(borderAt(l, { x: 100, y: 100 }, { x: 221, y: 110 }, 4)).toEqual({ axis: "col", index: 0 });
    expect(borderAt(l, { x: 100, y: 100 }, { x: 150, y: 100 + MIN_ROW_HEIGHT + 2 }, 4)).toEqual({ axis: "row", index: 0 });
    expect(borderAt(l, { x: 100, y: 100 }, { x: 150, y: 110 }, 4)).toBeNull();
    expect(borderAt(l, { x: 100, y: 100 }, { x: 341, y: 110 }, 4)).toEqual({ axis: "col", index: 1 });
  });
});

describe("table elements", () => {
  const scene = (m: TableModel, opts: { shift?: number; text?: string; copy?: boolean } = {}): TableEl[] => {
    const l = tableLayout(m, measure);
    const k: TableEl = { id: "T", type: "rectangle", x: 0, y: 0, width: l.width, height: l.height, groupIds: ["g"], customData: { [TABLE_KEY]: m } };
    const out: TableEl[] = [k];
    for (const b of l.cells) {
      const id = `c${b.r}${b.c}`;
      out.push({ id, type: "rectangle", x: b.x, y: b.y + (opts.shift && b.r === 1 ? opts.shift : 0), width: b.width, height: b.height, groupIds: ["g"], customData: { [CELL_KEY]: { table: opts.copy ? "OTHER" : "T", r: b.r, c: b.c } } });
      const text = b.r === 0 && b.c === 0 && opts.text !== undefined ? opts.text : m.cells[b.r][b.c];
      if (text) out.push({ id: `t${b.r}${b.c}`, type: "text", x: b.x, y: b.y, width: 10, height: 10, groupIds: ["g"], containerId: id, text, originalText: text });
    }
    return out;
  };

  it("finds the parts and reads typed text back", () => {
    const m = tableFromCells([["a", "b"], ["c", ""]]);
    const els = scene(m, { text: "typed" });
    const p = tableParts(els[0], els)!;
    expect(p.cells[1][1]?.id).toBe("c11");
    expect(p.texts[0][1]?.id).toBe("t01");
    expect(p.members.length).toBe(1 + 4 + 3);
    expect(idsOf(p)).toEqual([["c00", "c01"], ["c10", "c11"]]);
    expect(modelFromScene(p)!.cells[0][0]).toBe("typed");
    expect(modelFromScene(tableParts(scene(m)[0], scene(m))!)).toBeNull();
  });

  it("notices drift: a grown cell, a copy, a resized container", () => {
    const m = tableFromCells([["a", "b"], ["c", "d"]]);
    const ok = scene(m);
    expect(tableDrift(tableParts(ok[0], ok)!)).toBe(false);
    const moved = scene(m, { shift: 5 });
    expect(tableDrift(tableParts(moved[0], moved)!)).toBe(true);
    const copied = scene(m, { copy: true });
    const cp = tableParts(copied[0], copied)!;
    expect(cp.cells[0][0]?.id).toBe("c00");
    expect(tableDrift(cp)).toBe(true);
    const wide = scene(m);
    wide[0] = { ...wide[0], width: wide[0].width + 20 };
    expect(tableDrift(tableParts(wide[0], wide)!)).toBe(true);
  });
});

describe("tables in draw.io", () => {
  it("writes shape=table and reads it back as a table", async () => {
    const { toDrawio } = await import("../shared/drawioWriter");
    const { readDrawio } = await import("../shared/drawioReader");
    const m = tableFromCells([["Host", "IP"], ["web", "10.0.0.5"]]);
    const l = tableLayout(m, measure);
    const els: Record<string, unknown>[] = [{ id: "T", type: "rectangle", x: 100, y: 50, width: l.width, height: l.height, groupIds: ["g"], strokeColor: "#495057", backgroundColor: "transparent", customData: { [TABLE_KEY]: m } }];
    for (const b of l.cells) {
      els.push({ id: `c${b.r}${b.c}`, type: "rectangle", x: 100 + b.x, y: 50 + b.y, width: b.width, height: b.height, groupIds: ["g"], strokeColor: "#495057", backgroundColor: cellFill(m, b.r), boundElements: [{ id: `t${b.r}${b.c}`, type: "text" }], customData: { [CELL_KEY]: { table: "T", r: b.r, c: b.c } } });
      els.push({ id: `t${b.r}${b.c}`, type: "text", x: 100 + b.x, y: 50 + b.y, width: 10, height: 10, groupIds: ["g"], containerId: `c${b.r}${b.c}`, text: m.cells[b.r][b.c], originalText: m.cells[b.r][b.c], fontSize: 16, fontFamily: 6 });
    }
    const { xml } = toDrawio([{ name: "Page", elements: els as never }], {});
    expect(xml).toContain("shape=table");
    expect(xml).toContain("shape=tableRow");
    expect(xml).toContain("partialRectangle");
    const back = await readDrawio(xml);
    const shapes = back.pages[0].shapes;
    expect(shapes.length).toBe(1);
    expect(shapes[0]).toMatchObject({ id: "T", kind: "table", x: 100, y: 50 });
    expect(shapes[0].table!.cells).toEqual([["Host", "IP"], ["web", "10.0.0.5"]]);
    expect(shapes[0].table!.header).toBe(true);
    expect(shapes[0].table!.colWidths).toEqual(m.colWidths);
    expect(shapes[0].table!.fills[0][0]).toBe(m.style.headerFill);
  });
});

describe("tables in lint and exports", () => {
  it("is one node: no overlap or unlabeled issues from its cells, not a Mermaid node", async () => {
    const { lintScene } = await import("../shared/lint");
    const { extractGraph } = await import("../shared/sceneGraph");
    const m = newTable(2, 2);
    const l = tableLayout(m, measure);
    const els: Record<string, unknown>[] = [{ id: "T", type: "rectangle", x: 0, y: 0, width: l.width, height: l.height, groupIds: ["g"], strokeColor: "#495057", backgroundColor: "transparent", customData: { [TABLE_KEY]: m } }];
    for (const b of l.cells) els.push({ id: `c${b.r}${b.c}`, type: "rectangle", x: b.x, y: b.y, width: b.width, height: b.height, groupIds: ["g"], strokeColor: "#495057", backgroundColor: cellFill(m, b.r), customData: { [CELL_KEY]: { table: "T", r: b.r, c: b.c } } });
    const issues = lintScene(els as never).issues;
    expect(issues.filter((i) => i.rule === "overlap" || i.rule === "unlabeled-node" || i.rule === "off-palette-color")).toEqual([]);
    expect(extractGraph(els as never).nodes).toEqual([]);
  });
});

describe("ranges and cell looks", () => {
  it("inserts and deletes several rows and columns at once", async () => {
    const t = await import("../shared/table");
    const m = t.tableFromCells([["a", "b"], ["c", "d"], ["e", "f"]]);
    expect(t.insertRows(m, 1, 2).cells).toEqual([["a", "b"], ["", ""], ["", ""], ["c", "d"], ["e", "f"]]);
    expect(t.insertCols(m, 2, 3).cols).toBe(5);
    expect(t.deleteRows(m, 0, 1).cells).toEqual([["e", "f"]]);
    expect(t.deleteRows(m, 0, 2).rows).toBe(1);
    expect(t.deleteCols(m, 0, 1).cols).toBe(1);
  });

  it("spans a range of cells", async () => {
    const t = await import("../shared/table");
    const r = t.rangeOf([{ r: 2, c: 1 }, { r: 0, c: 3 }])!;
    expect(r).toEqual({ r0: 0, r1: 2, c0: 1, c1: 3 });
    expect(t.cellsIn({ r0: 0, r1: 1, c0: 0, c1: 0 })).toEqual([{ r: 0, c: 0 }, { r: 1, c: 0 }]);
    expect(t.rangeOf([])).toBeNull();
  });

  it("patches cell looks (null = back to default)", async () => {
    const t = await import("../shared/table");
    expect(t.normalizeCellLook({ fill: "#ffc9c9", fontSize: 300, align: "x", fontFamily: 5 })).toEqual({ fill: "#ffc9c9", fontSize: 120, fontFamily: 5 });
    const p = t.normalizeLookPatch({ fill: null, textColor: "#e03131" });
    expect(p).toEqual({ fill: null, textColor: "#e03131" });
    expect(t.patchLook({ fill: "#fff", align: "right" }, p)).toEqual({ align: "right", textColor: "#e03131" });
  });
});

describe("tables after undo", () => {
  it("fits the stored model to the cells really in the scene", async () => {
    const t = await import("../shared/table");
    const m = t.tableFromCells([["a", "b", "x"], ["c", "d", "y"]], { header: true });
    const k = { id: "k", type: "rectangle", x: 0, y: 0, width: 300, height: 72, groupIds: ["g"], isDeleted: false, customData: { [t.TABLE_KEY]: t.storedModel(m) } };
    const cell = (r: number, c: number) => ({ id: `c${r}${c}`, type: "rectangle", x: c * 100, y: r * 36, width: 100, height: 36, groupIds: ["g"], isDeleted: false, customData: { [t.CELL_KEY]: { table: "k", r, c } } });
    // The third column's cells were taken away by an undo; the container still says 3 columns.
    const els = [k, cell(0, 0), cell(0, 1), cell(1, 0), cell(1, 1)];
    const p = t.tableParts(k as never, els as never)!;
    expect(p.reshaped).toBe(true);
    expect(p.model.cols).toBe(2);
    expect(p.model.cells).toEqual([["a", "b"], ["c", "d"]]);
    // Not a full grid: left alone.
    const q = t.tableParts(k as never, [k, cell(0, 0), cell(1, 1)] as never)!;
    expect(q.reshaped).toBeUndefined();
    expect(q.model.cols).toBe(3);
  });
});
