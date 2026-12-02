// "Table cells" section of the style panel (item 20 follow-up): fill, text colour, font size, font and
// alignment for the cells highlighted inside a table, or every cell of a selected table. The look is
// kept on each cell (customData.mydrawCellLook, shared/table.ts) so it survives re-layouts, header
// toggles and new rows; rows regrow for a bigger font. One undo step per change.
import { useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { CellAlign, CellLookPatch } from "../../shared/table";
import { FONTS } from "../../shared/styles";
import { customFonts } from "./fontRegistry";
import { commonLook, lookTargets, selectedCells, styleCells } from "./tableOps";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  /** App's tick: bumped when the selection or a selected element changes. */
  tick: number;
  palette: string[];
  onToast(msg: string, isError?: boolean): void;
}

const FILLS = ["#ffffff", "#f8f9fa", "#e9ecef", "#ffc9c9", "#ffd8a8", "#ffec99", "#b2f2bb", "#a5d8ff", "#d0bfff", "#eebefa"];
const TEXTS = ["#1e1e1e", "#495057", "#e03131", "#f08c00", "#2f9e44", "#1971c2", "#6741d9", "#ffffff"];
const SIZES: [string, number][] = [["S", 12], ["M", 16], ["L", 20], ["XL", 28]];
const BUILTIN_FONTS: [string, number][] = [
  ["Nunito", FONTS.nunito],
  ["Excalifont", FONTS.excalifont],
  ["Comic Shanns", FONTS["comic-shanns"]],
  ["Lilita One", FONTS["lilita-one"]],
  ["Liberation Sans", FONTS.liberation],
  ["Helvetica", FONTS.helvetica],
  ["Cascadia", FONTS.cascadia],
  ["Virgil", FONTS.virgil],
];
const ALIGNS: [CellAlign, string][] = [["left", "Left"], ["center", "Center"], ["right", "Right"]];

const isHex = (c: string | undefined): c is string => !!c && /^#[0-9a-f]{6}$/i.test(c);

export function TableCellSection({ api, tick, palette, onToast }: Props) {
  const [, force] = useState(0);
  if (!api) return null;
  void tick;
  const targets = lookTargets(api);
  if (!targets.size) return null;
  const count = [...targets.values()].reduce((n, ids) => n + ids.length, 0);
  const inside = !!api.getAppState().editingGroupId && !!selectedCells(api);
  const cur = commonLook(api, targets);

  const apply = (patch: CellLookPatch) => {
    try {
      const n = styleCells(api, lookTargets(api), patch);
      if (!n) onToast("Select a table or cells inside it", true);
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), true);
    }
    force((x) => x + 1);
  };

  const fills = [...new Set([...FILLS, ...palette.filter(isHex).map((c) => c.toLowerCase())])].slice(0, 16);
  const texts = [...new Set([...TEXTS, ...palette.filter(isHex).map((c) => c.toLowerCase())])].slice(0, 14);
  const fonts: [string, number][] = [...BUILTIN_FONTS, ...customFonts().map((f): [string, number] => [f.family, f.id])];
  const swatch = (kind: "fill" | "text", c: string, on: boolean) => (
    <button
      type="button"
      key={`${kind}-${c}`}
      className={`md-swatch md-tc-swatch${on ? " on" : ""}`}
      data-tc-color={c}
      style={{ background: c }}
      title={c}
      aria-label={`${kind === "fill" ? "Cell fill" : "Text colour"} ${c}`}
      aria-pressed={on}
      onClick={() => apply(kind === "fill" ? { fill: c } : { textColor: c })}
    />
  );

  return (
    <fieldset className="md-style md-tablecells" data-md-section="tablecells" data-tc-count={count} onMouseDown={(e) => e.stopPropagation()}>
      <legend>
        <span className="md-legend-text">Table cells</span>
        <span className="md-head-badge" title={inside ? "The highlighted cells" : "Every cell of the selected table (double-click a cell, then drag or ⇧-click to pick cells)"}>
          {inside ? `${count} cell${count === 1 ? "" : "s"}` : "Whole table"}
        </span>
      </legend>
      <div className="md-tc-label">Fill</div>
      <div className="md-tc-row md-tc-fills" role="group" aria-label="Cell fill">
        {fills.map((c) => swatch("fill", c, cur.fill?.toLowerCase() === c))}
        <input
          type="color"
          className="md-tc-custom md-tc-fill-custom"
          title="Custom fill…"
          aria-label="Custom cell fill"
          value={isHex(cur.fill) ? cur.fill : "#ffffff"}
          onChange={(e) => apply({ fill: e.target.value })}
        />
      </div>
      <div className="md-tc-label">Text</div>
      <div className="md-tc-row md-tc-texts" role="group" aria-label="Text colour">
        {texts.map((c) => swatch("text", c, cur.textColor?.toLowerCase() === c))}
        <input
          type="color"
          className="md-tc-custom md-tc-text-custom"
          title="Custom text colour…"
          aria-label="Custom text colour"
          value={isHex(cur.textColor) ? cur.textColor : "#1e1e1e"}
          onChange={(e) => apply({ textColor: e.target.value })}
        />
      </div>
      <div className="md-tc-row md-tc-sizes" role="group" aria-label="Font size">
        {SIZES.map(([label, size]) => (
          <button type="button" key={label} className={`md-chip md-tc-size${cur.fontSize === size ? " on" : ""}`} data-tc-size={size} title={`${size} px`} aria-pressed={cur.fontSize === size} onClick={() => apply({ fontSize: size })}>
            {label}
          </button>
        ))}
        <input
          key={`fs-${cur.fontSize ?? "mixed"}`}
          className="md-ft-num md-tc-size-num"
          type="number"
          min={6}
          max={120}
          step={1}
          defaultValue={cur.fontSize ?? ""}
          placeholder="–"
          aria-label="Font size (px)"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          onBlur={(e) => {
            const v = Number(e.target.value);
            if (e.target.value && Number.isFinite(v) && v !== cur.fontSize) apply({ fontSize: v });
          }}
        />
      </div>
      <div className="md-tc-row">
        <select
          className="md-tc-font"
          aria-label="Font"
          value={cur.fontFamily ?? ""}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => e.target.value && apply({ fontFamily: Number(e.target.value) })}
        >
          {cur.fontFamily === undefined && <option value="">Mixed fonts</option>}
          {fonts.map(([name, id]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="md-tc-row md-tc-aligns" role="group" aria-label="Alignment">
        {ALIGNS.map(([a, label]) => (
          <button type="button" key={a} className={`md-chip md-tc-align${cur.align === a ? " on" : ""}`} data-tc-align={a} aria-pressed={cur.align === a} onClick={() => apply({ align: a })}>
            {label}
          </button>
        ))}
      </div>
      <div className="md-tc-row">
        <button
          type="button"
          className="md-chip md-tc-reset"
          disabled={!cur.custom}
          title="Back to the table's own fill, text colour, font and alignment"
          onClick={() => apply({ fill: null, textColor: null, fontSize: null, fontFamily: null, align: null })}
        >
          Reset to table style
        </button>
      </div>
    </fieldset>
  );
}
