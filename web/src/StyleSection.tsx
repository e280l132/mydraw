// Colors / Presets / Themes section rendered inside Excalidraw's properties panel (via portal, like
// the icon color section). Acts on the active drawing's API; each click is one undo step. Presets and
// themes come from the global style library (styleStore), so every drawing sees the same ones.
import { customFonts, fontById } from "./fontRegistry";
import { sc } from "../../shared/shortcuts";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { ColorPicker, EyedropperIcon } from "./library/IconColorSection";
import { paletteById, resolveColor, shadesOf } from "../../shared/palettes";
import { FONTS, fontIdOf, type StylePreset, type StyleSpec, type Theme } from "../../shared/styles";
import type { IconSelection } from "./library/iconColor";
import { applyThemeToScene, styleElements, type StyleResult } from "./agent/styles";
import { isIconNode, withGroupsAndLabels, type El } from "./agent/sceneOps";
import { commonLook, isTableCell, isTableContainer, lookTargets, styleCells } from "./tableOps";
import { commitOutlineWidth, outlineTargets, previewOutlineWidth, setTextOutline } from "./textOutline";
import { commonOutline, OUTLINE_DEFAULT_WIDTH, OUTLINE_MAX, OUTLINE_MIN, type TextOutline } from "../../shared/textOutline";
import {
  allPresets,
  allThemes,
  deletePreset,
  deleteTheme,
  presetCategories,
  savePreset,
  saveTheme,
  stylesReady,
  subscribeStyles,
  themeCategories,
} from "./styleStore";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  /** Bumped when the selection changes, so the section re-reads it. */
  tick: number;
  /** Bumped by App when the selection or a selected element changes (any edit). */
  changeTick: number;
  onToast(msg: string, isError?: boolean): void;
  /** The "last picked color" swatch (shared with the icon color section). */
  custom: string | null;
  /** Custom colors of the active drawing (newest first; saved inside its file). `custom` is the first. */
  palette: string[];
  onCustomChange(hex: string): void;
  /** Start / stop the canvas eyedropper (copies an item's color into the custom swatch). */
  onPick(): void;
  picking: boolean;
  /** SVG icons in the selection: the Icon target recolors them (they have no stroke or fill). */
  icons: IconSelection;
  /** Recolor the selected icons; null restores their original colors. `preview` = live drag update. */
  onIconColor(color: string | null, preview?: boolean): void;
  /** Pin: keep this panel on screen with nothing selected (View > Pin style panel). */
  pinned: boolean;
  onTogglePin(): void;
  /** Style brush: pick up the selection's look and paint it onto other shapes (⌥⌘C). */
  brushing: boolean;
  onBrush(): void;
}

type Tab = "colors" | "presets" | "themes";
type Target = "stroke" | "fill" | "icon" | "outline" | "text";

function commit(api: ExcalidrawImperativeAPI, r: StyleResult, appState?: Partial<AppState>) {
  const byId = new Map(r.changed.map((e) => [e.id, e]));
  const current = api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e);
  api.updateScene({
    elements: [...current, ...r.added],
    ...(appState ? { appState: appState as AppState } : {}),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

const OPEN_KEY = "mydraw.styleOpen";
const loadOpen = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
};

/** Re-render when the style library changes (saved in another tab, edited here, loaded at startup). */
function useStyleLibrary() {
  const [, setN] = useState(0);
  useEffect(() => {
    void stylesReady.then(() => setN((n) => n + 1));
    return subscribeStyles(() => setN((n) => n + 1));
  }, []);
}

/** Native color well + text box that accepts hex or a palette name. */
function ColorField({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  const hex = resolveColor(value);
  return (
    <label className="md-field">
      <span>{label}</span>
      <span className="md-field-color">
        <input
          type="color"
          value={hex && hex !== "transparent" ? hex : "#ffffff"}
          aria-label={`${label} color picker`}
          onChange={(e) => onChange(e.target.value)}
        />
        <input
          value={value}
          spellCheck={false}
          placeholder="#hex or name"
          aria-label={label}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </span>
    </label>
  );
}

function Group({ title, count, open, onToggle, children }: { title: string; count: number; open: boolean; onToggle(): void; children: ReactNode }) {
  return (
    <div className="md-group">
      <button className="md-group-head" onClick={onToggle} aria-expanded={open}>
        <span className="md-caret">{open ? "▾" : "▸"}</span>
        {title}
        <span className="md-badge">{count}</span>
      </button>
      {open && <div className="md-style-list">{children}</div>}
    </div>
  );
}

// ---------- editors ----------

interface PresetDraft {
  id?: string;
  title: string;
  category: string;
  description: string;
  strokeColor: string;
  backgroundColor: string;
  strokeStyle: string;
  strokeWidth: string;
  opacity: string;
  fontSize: string;
}

const blankPreset = (category: string): PresetDraft => ({
  title: "",
  category,
  description: "",
  strokeColor: "",
  backgroundColor: "",
  strokeStyle: "",
  strokeWidth: "",
  opacity: "",
  fontSize: "",
});

function draftFromStyle(style: StyleSpec, base: Partial<PresetDraft>): PresetDraft {
  return {
    ...blankPreset(base.category ?? "My presets"),
    ...base,
    strokeColor: style.strokeColor ?? "",
    backgroundColor: style.backgroundColor ?? "",
    strokeStyle: style.strokeStyle ?? "",
    strokeWidth: style.strokeWidth !== undefined ? String(style.strokeWidth) : "",
    opacity: style.opacity !== undefined ? String(style.opacity) : "",
    fontSize: style.fontSize !== undefined ? String(style.fontSize) : "",
  };
}

interface StyledEl {
  type: string;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: string;
  strokeWidth: number;
  strokeStyle: string;
  opacity: number;
}

function styleOf(el: StyledEl): StyleSpec {
  const shape = el.type !== "text" && el.type !== "arrow" && el.type !== "line";
  return {
    strokeColor: el.strokeColor,
    ...(shape ? { backgroundColor: el.backgroundColor, fillStyle: el.fillStyle as StyleSpec["fillStyle"] } : {}),
    strokeWidth: el.strokeWidth,
    strokeStyle: el.strokeStyle as StyleSpec["strokeStyle"],
    opacity: el.opacity,
  };
}

function draftToStyle(d: PresetDraft): StyleSpec {
  const s: Record<string, unknown> = {};
  if (d.strokeColor.trim()) s.strokeColor = d.strokeColor.trim();
  if (d.backgroundColor.trim()) s.backgroundColor = d.backgroundColor.trim();
  if (d.strokeStyle) s.strokeStyle = d.strokeStyle;
  if (d.strokeWidth.trim()) s.strokeWidth = Number(d.strokeWidth);
  if (d.opacity.trim()) s.opacity = Number(d.opacity);
  if (d.fontSize.trim()) s.fontSize = Number(d.fontSize);
  return s as StyleSpec;
}

function PresetEditor({
  draft,
  setDraft,
  onUseSelection,
  onSave,
  onCancel,
}: {
  draft: PresetDraft;
  setDraft(d: PresetDraft): void;
  onUseSelection: (() => void) | null;
  onSave(): void;
  onCancel(): void;
}) {
  const set = (k: keyof PresetDraft) => (v: string) => setDraft({ ...draft, [k]: v });
  const text = (k: keyof PresetDraft, label: string, ph = "") => (
    <label className="md-field">
      <span>{label}</span>
      <input value={draft[k] ?? ""} placeholder={ph} onChange={(e) => set(k)(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
    </label>
  );
  return (
    <div className="md-editor">
      {text("title", "Name")}
      <label className="md-field">
        <span>Group</span>
        <input list="md-preset-cats" value={draft.category} onChange={(e) => set("category")(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        <datalist id="md-preset-cats">
          {presetCategories().map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </label>
      <ColorField label="Stroke" value={draft.strokeColor} onChange={set("strokeColor")} />
      <ColorField label="Fill" value={draft.backgroundColor} onChange={set("backgroundColor")} />
      <label className="md-field">
        <span>Line</span>
        <select value={draft.strokeStyle} onChange={(e) => set("strokeStyle")(e.target.value)}>
          <option value="">(unchanged)</option>
          <option value="solid">Solid</option>
          <option value="dashed">Dashed</option>
          <option value="dotted">Dotted</option>
        </select>
      </label>
      {text("strokeWidth", "Width", "1–12")}
      {text("opacity", "Opacity", "0–100")}
      {text("fontSize", "Font size", "text only")}
      {text("description", "Note")}
      <div className="md-iconcolor-actions">
        {onUseSelection && (
          <button className="md-chip" onClick={onUseSelection} title="Copy the look of the selected element into these fields">
            From selection
          </button>
        )}
        <button className="md-chip on" onClick={onSave} disabled={!draft.title.trim()}>
          Save
        </button>
        <button className="md-chip" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

interface ThemeDraft {
  id?: string;
  title: string;
  category: string;
  description: string;
  background: string;
  ink: string;
  fontFamily: string;
  roughness: string;
  roundness: string;
  strokeWidth: string;
}

const blankTheme = (): ThemeDraft => ({
  title: "",
  category: "My themes",
  description: "",
  background: "#ffffff",
  ink: "#1e1e1e",
  fontFamily: "nunito",
  roughness: "0",
  roundness: "sharp",
  strokeWidth: "2",
});

const themeDraftOf = (t: Theme): ThemeDraft => ({
  id: t.id,
  title: t.title,
  category: t.category,
  description: t.description,
  background: t.background,
  ink: t.ink,
  fontFamily: t.fontFamily,
  roughness: String(t.roughness),
  roundness: t.roundness,
  strokeWidth: String(t.strokeWidth),
});

/** Canvas color and tool defaults of a drawing, as theme fields. */
function currentLook(st: AppState, fallbackFont: string): Partial<ThemeDraft> {
  return {
    background: st.viewBackgroundColor,
    ink: st.currentItemStrokeColor,
    roughness: String(st.currentItemRoughness),
    roundness: st.currentItemRoundness === "round" ? "round" : "sharp",
    strokeWidth: String(st.currentItemStrokeWidth),
    fontFamily:
      Object.entries(FONTS).find(([, v]) => v === st.currentItemFontFamily)?.[0] ??
      fontById(st.currentItemFontFamily)?.family ??
      fallbackFont,
  };
}

const FONT_GROUPS = [
  ["fun", "Fun"],
  ["professional", "Professional"],
  ["mono", "Mono"],
] as const;

function ThemeEditor({
  draft,
  setDraft,
  onUseCurrent,
  onSave,
  onCancel,
}: {
  draft: ThemeDraft;
  setDraft(d: ThemeDraft): void;
  onUseCurrent(): void;
  onSave(): void;
  onCancel(): void;
}) {
  const set = (k: keyof ThemeDraft) => (v: string) => setDraft({ ...draft, [k]: v });
  return (
    <div className="md-editor">
      <label className="md-field">
        <span>Name</span>
        <input value={draft.title} onChange={(e) => set("title")(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      </label>
      <label className="md-field">
        <span>Group</span>
        <input list="md-theme-cats" value={draft.category} onChange={(e) => set("category")(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        <datalist id="md-theme-cats">
          {themeCategories().map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </label>
      <ColorField label="Canvas" value={draft.background} onChange={set("background")} />
      <ColorField label="Ink" value={draft.ink} onChange={set("ink")} />
      <label className="md-field">
        <span>Font</span>
        <select value={draft.fontFamily} onChange={(e) => set("fontFamily")(e.target.value)}>
          <optgroup label="Excalidraw">
            {Object.keys(FONTS).map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </optgroup>
          {FONT_GROUPS.map(([cat, title]) => (
            <optgroup key={cat} label={title}>
              {customFonts()
                .filter((f) => f.category === cat && f.source !== "embedded")
                .map((f) => (
                  <option key={f.id} value={f.family}>
                    {f.family}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label className="md-field">
        <span>Corners</span>
        <select value={draft.roundness} onChange={(e) => set("roundness")(e.target.value)}>
          <option value="sharp">Sharp</option>
          <option value="round">Round</option>
        </select>
      </label>
      <label className="md-field">
        <span>Sketchy</span>
        <select value={draft.roughness} onChange={(e) => set("roughness")(e.target.value)}>
          <option value="0">None</option>
          <option value="1">Some</option>
          <option value="2">Lots</option>
        </select>
      </label>
      <label className="md-field">
        <span>Line width</span>
        <input value={draft.strokeWidth} onChange={(e) => set("strokeWidth")(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      </label>
      <div className="md-iconcolor-actions">
        <button className="md-chip" onClick={onUseCurrent} title="Copy the canvas color and drawing defaults of this drawing">
          From drawing
        </button>
        <button className="md-chip on" onClick={onSave} disabled={!draft.title.trim()}>
          Save
        </button>
        <button className="md-chip" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---------- section ----------

const TARGET_KEY = "mydraw.colorTarget";
const FILL_TYPES = new Set(["rectangle", "ellipse", "diamond", "freedraw"]);

/** One color for a set of elements: the shared value, "mixed", or null (none). */
function wellColor(colors: string[]): string | null {
  if (!colors.length) return null;
  return colors.every((c) => c === colors[0]) ? colors[0] : "mixed";
}

/** Small color chip inside a Stroke / Fill / Icon button. */
function Well({ color }: { color: string | null }) {
  const kind = color === "mixed" ? "mixed" : !color || color === "transparent" ? "none" : "color";
  return (
    <span
      className={`md-well md-well-${kind}`}
      style={kind === "color" ? { background: color! } : undefined}
      title={kind === "mixed" ? "Mixed" : kind === "none" ? "None" : color!}
      aria-hidden="true"
    />
  );
}

/**
 * Outline thickness: slider (live preview, one undo step on release) + number box + None.
 * The slider tops out at what the biggest selected text can draw (fontSize / 4, see drawnOutlineWidth).
 */
function OutlineWidth({ api, texts, outline, onError }: { api: ExcalidrawImperativeAPI | undefined; texts: El[]; outline: TextOutline | null | "mixed"; onError(e: unknown): void }) {
  const current = outline && outline !== "mixed" ? outline.width : null;
  const [drag, setDrag] = useState<number | null>(null);
  const session = useRef<{ originals: El[]; width: number } | null>(null);
  const biggest = Math.max(0, ...texts.map((t) => ((t as El & { fontSize?: number }).fontSize ?? 20) / 4));
  const max = Math.min(OUTLINE_MAX, Math.max(1, Math.floor(biggest * 2) / 2));
  const value = drag ?? current ?? OUTLINE_DEFAULT_WIDTH;
  const enabled = !!outline && !!api;
  const clamp = (w: number) => Math.min(OUTLINE_MAX, Math.max(OUTLINE_MIN, Math.round(w * 2) / 2));
  const guard = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      onError(e);
    }
  };
  const preview = (w: number) => {
    if (!api) return;
    session.current ??= { originals: texts, width: w };
    session.current.width = w;
    setDrag(w);
    guard(() => previewOutlineWidth(api, session.current!.originals, w));
  };
  const finish = () => {
    const s = session.current;
    session.current = null;
    setDrag(null);
    if (api && s) guard(() => commitOutlineWidth(api, s.originals, s.width));
  };
  const typed = (raw: string) => {
    const w = Number(raw);
    if (!api || !raw.trim() || !Number.isFinite(w)) return;
    guard(() => setTextOutline(api, texts, { width: clamp(w) }));
  };
  return (
    <div className="md-outline-width" role="group" aria-label="Outline width">
      <div className="md-outline-width-row">
        <span className="md-outline-width-label">Width</span>
        <input
          key={`${drag ?? current ?? "none"}`}
          className="md-ft-num md-outline-num"
          type="number"
          min={OUTLINE_MIN}
          max={OUTLINE_MAX}
          step={0.5}
          defaultValue={drag ?? current ?? ""}
          disabled={!enabled}
          aria-label="Outline width in pixels"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") typed((e.target as HTMLInputElement).value);
          }}
          onBlur={(e) => typed(e.target.value)}
        />
        <span className="md-outline-width-unit">px</span>
        <button
          className={`md-chip md-outline-none${outline === null ? " on" : ""}`}
          title="Remove the outline"
          disabled={!api}
          onClick={() => api && guard(() => setTextOutline(api, texts, null))}
        >
          None
        </button>
      </div>
      <input
        type="range"
        className="md-ft-range md-outline-range"
        min={OUTLINE_MIN}
        max={Math.max(max, value)}
        step={0.5}
        value={value}
        disabled={!enabled}
        aria-label="Outline width"
        title={enabled ? `Outline width (up to ${max}px for this text size)` : "Pick an outline color first"}
        onChange={(e) => preview(Number(e.target.value))}
        onPointerUp={finish}
        onKeyUp={finish}
        onBlur={() => session.current && finish()}
      />
    </div>
  );
}

/** New + Manage as two small icon buttons at the end of a tab's toolbar row. */
function ToolButtons({ what, manage, onNew, onManage }: { what: string; manage: boolean; onNew(): void; onManage(): void }) {
  return (
    <>
      <button type="button" className="md-icon-btn md-tool-new" title={`New ${what}…`} aria-label={`New ${what}`} onClick={onNew}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        className={`md-icon-btn md-tool-manage${manage ? " on" : ""}`}
        title={manage ? "Done editing" : `Edit or delete ${what}s`}
        aria-label={manage ? "Done editing" : `Manage ${what}s`}
        aria-pressed={manage}
        onClick={onManage}
      >
        {manage ? (
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M10.5 2.5 13.5 5.5 6 13H3v-3Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          </svg>
        )}
      </button>
    </>
  );
}

export function StyleSection({ api, tick, changeTick, onToast, custom: customColor, palette, onCustomChange, onPick, picking, icons, onIconColor, pinned, onTogglePin, brushing, onBrush }: Props) {
  useStyleLibrary();
  const [tab, setTab] = useState<Tab>("colors");
  // Stroke/Fill: one app-wide choice that sticks from item to item and across restarts.
  const [sticky, setSticky] = useState<"stroke" | "fill">(() => (localStorage.getItem(TARGET_KEY) === "fill" ? "fill" : "stroke"));
  // A pick made for the current selection (Icon is only ever this); cleared when the selection changes.
  const [pick, setPick] = useState<Target | null>(null);
  const setTarget = (t: Target) => {
    if (t === "stroke" || t === "fill") {
      setSticky(t);
      localStorage.setItem(TARGET_KEY, t);
    }
    setPick(t);
  };
  const [base, setBase] = useState<string | null>(null); // the basic color the shades ramp from
  const [custom, setCustom] = useState(false);
  const [wholeDrawing, setWholeDrawing] = useState(true);
  const [manage, setManage] = useState(false);
  const [open, setOpen] = useState<Set<string>>(loadOpen);
  const [presetDraft, setPresetDraft] = useState<PresetDraft | null>(null);
  const [themeDraft, setThemeDraft] = useState<ThemeDraft | null>(null);
  const [filter, setFilter] = useState("");
  const [, rerender] = useState(0); // tool defaults (no selection) live in app state: re-read after a change

  // eslint-disable-next-line react-hooks/exhaustive-deps
  // The text being edited counts as selected: while typing, Excalidraw can have an empty selection
  // (the same rule as its own color and font pickers).
  const selected = useMemo(() => {
    if (!api) return [];
    const st = api.getAppState();
    const editing = st.editingTextElement?.id;
    return api.getSceneElements().filter((e) => st.selectedElementIds[e.id] || e.id === editing);
  }, [api, tick, changeTick]);
  const styleable = selected.filter((e) => e.type !== "image");
  // Text the Outline target reaches (selected text, labels of selected shapes/arrows, text being edited).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const outlineTexts = useMemo(() => (api ? outlineTargets(api) : []), [api, tick, changeTick]);
  const hasText = outlineTexts.length > 0;
  const outline = commonOutline(outlineTexts);
  const first = styleable[0];
  // Tables: colours go to the cells as their own look (Fill = cell fill, Stroke = cell borders, Text =
  // cell text), so they survive re-layouts; Excalidraw's font controls are picked up by syncTables.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tableCells = useMemo(() => (api && selected.some((e) => isTableCell(e) || isTableContainer(e) || (e.type === "text" && selected.length > 0 && isTableCellText(api, e))) ? lookTargets(api) : new Map<string, string[]>()), [api, tick, changeTick, selected]);
  const hasTable = tableCells.size > 0;
  const tableLook = hasTable && api ? commonLook(api, tableCells) : null;
  // Icons are recolored, not stroked: with only icons selected the Icon target is the only one that
  // does anything; with none selected it can't be used.
  const hasIcons = icons.count > 0;
  // Fill only exists on shapes: not on text, arrows, lines, or icon nodes (their container is a
  // borderless frame; stroke colors their caption). With nothing selected the tool defaults apply.
  const iconOnly = hasIcons && styleable.every((e) => isIconNode(e) || (e.type === "text" && !!(e as { containerId?: string | null }).containerId));
  const noSelection = !styleable.length && !hasIcons;
  const canFill = noSelection || styleable.some((e) => !isIconNode(e) && (e.type === "rectangle" || e.type === "ellipse" || e.type === "diamond" || e.type === "freedraw"));
  const canStroke = noSelection || styleable.length > 0;
  // Which property the swatches (palette, shades, custom swatch, Any color…) set. Only icons selected ->
  // Icon unless picked otherwise for this selection; else the sticky Stroke/Fill choice. Where that
  // can't apply (Fill on arrows, lines, text) the other one is used without changing the choice.
  const auto: Target = iconOnly || (hasIcons && !canStroke) ? "icon" : sticky;
  const asked = pick ?? auto;
  const target: Target = (() => {
    let t = asked;
    if (t === "icon" && !hasIcons) t = sticky;
    if (t === "outline" && !hasText) t = sticky;
    if (t === "text" && !hasTable) t = sticky;
    if (t === "fill" && !canFill) t = canStroke ? "stroke" : "icon";
    if (t === "stroke" && !canStroke) t = hasIcons ? "icon" : "stroke";
    return t;
  })();

  useEffect(() => setPick(null), [tick]);

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
      return next;
    });
  const openGroup = (key: string) => setOpen((o) => new Set(o).add(key));

  const fail = (e: unknown) => onToast(e instanceof Error ? e.message : String(e), true);
  const run = (fn: (a: ExcalidrawImperativeAPI) => void) => {
    if (!api) return;
    try {
      fn(api);
    } catch (e) {
      fail(e);
    }
  };

  const applyStyle = (style: StyleSpec) =>
    run((a) => {
      if (!styleable.length) {
        // Nothing selected: set the defaults for the next shapes.
        const st: Record<string, unknown> = {};
        if (style.strokeColor) st.currentItemStrokeColor = resolveColor(style.strokeColor);
        if (style.backgroundColor) st.currentItemBackgroundColor = resolveColor(style.backgroundColor);
        a.updateScene({ appState: st as Partial<AppState> as AppState, captureUpdate: CaptureUpdateAction.NEVER });
        rerender((n) => n + 1);
        return;
      }
      const scene = a.getSceneElements();
      // Table members get the colour as a cell look; the rest of the selection as usual.
      const inTable = (e: { id: string; customData?: Record<string, unknown>; containerId?: string | null }) => isTableCell(e) || isTableContainer(e) || isTableCellText(a, e);
      if (hasTable && (style.backgroundColor || style.strokeColor)) {
        // Stroke = borders and text, like any shape with a label; while a cell's text is being typed, only that text.
        const stroke = style.strokeColor ? resolveColor(style.strokeColor) ?? style.strokeColor : null;
        const typing = !!a.getAppState().editingTextElement;
        styleCells(a, lookTargets(a), style.backgroundColor ? { fill: resolveColor(style.backgroundColor) ?? style.backgroundColor } : typing ? { textColor: stroke! } : { border: stroke!, textColor: stroke! });
      }
      const rest = hasTable ? styleable.filter((e) => !inTable(e as never)) : styleable;
      if (!rest.length) return;
      const r = styleElements(withGroupsAndLabels(rest.map((e) => e.id), a.getSceneElements(), { contents: false }).filter((x) => !inTable(x as never)), style, a.getSceneElements(), a.getAppState(), { inks: allThemes() });
      void scene;
      // Like Excalidraw's own picker, a color picked for the selection is also the default for the
      // next shapes and stencil labels; otherwise the next drop keeps using an older color.
      const defaults: Record<string, unknown> = {};
      if (style.strokeColor) defaults.currentItemStrokeColor = resolveColor(style.strokeColor);
      if (style.backgroundColor) defaults.currentItemBackgroundColor = resolveColor(style.backgroundColor);
      commit(a, r, Object.keys(defaults).length ? (defaults as Partial<AppState>) : undefined);
    });

  /** The other of Stroke/Fill, for ⌥-click on a swatch (null when it can't apply). */
  const other: Target | null = target === "stroke" ? (canFill ? "fill" : null) : target === "fill" ? (canStroke ? "stroke" : null) : null;
  const applyColor = (color: string, preview = false, toOther = false) => {
    const c = resolveColor(color);
    if (!c) return onToast(`"${color}" isn't a color`, true);
    const to = toOther && other ? other : target;
    if (to === "icon") return onIconColor(c, preview);
    if (to === "text") {
      if (preview || !api) return;
      return run((a) => void styleCells(a, lookTargets(a), { textColor: c }));
    }
    if (to === "outline") {
      if (preview) return;
      if (c === "transparent") return run((a) => setTextOutline(a, outlineTexts, null));
      return run((a) => setTextOutline(a, outlineTexts, { color: c }));
    }
    applyStyle(to === "stroke" ? { strokeColor: c } : { backgroundColor: c });
  };
  /** Swatch click: ⌥-click sets the other of Stroke/Fill without switching. */
  const swatchClick = (color: string, e: React.MouseEvent) => applyColor(color, false, e.altKey);

  const applyTheme = (t: Theme) =>
    run((a) => {
      const scene = a.getSceneElements();
      const only = !wholeDrawing && styleable.length ? withGroupsAndLabels(styleable.map((e) => e.id), scene, { contents: false }) : undefined;
      const r = applyThemeToScene(t, scene, a.getAppState(), only, allThemes());
      commit(a, r, {
        ...(only ? {} : { viewBackgroundColor: t.background }),
        currentItemRoughness: t.roughness,
        currentItemRoundness: t.roundness,
        currentItemFontFamily: fontIdOf(t.fontFamily),
        currentItemStrokeWidth: t.strokeWidth,
      } as Partial<AppState>);
    });

  // ----- colors tab -----
  const basics = useMemo(() => Object.entries(paletteById("basic")!.colors).map(([name, color]) => ({ name, color })), []);
  // Colors saved in this drawing that the grid doesn't already offer (the last one has its own slot).
  // A picked color that equals a basic swatch is not "a color of this drawing": it is already there.
  const extraColors = useMemo(() => {
    const builtin = new Set(basics.map((b) => b.color.toLowerCase()));
    return palette.slice(1).filter((c) => !builtin.has(c.toLowerCase()));
  }, [palette, basics]);
  const current =
    target === "outline"
      ? outline && outline !== "mixed"
        ? outline.color
        : null
      : target === "text"
      ? tableLook?.textColor ?? null
      : target === "icon"
      ? icons.color && icons.color !== "original"
        ? icons.color
        : null
      : first
        ? target === "stroke"
          ? first.strokeColor
          : first.backgroundColor
        : null;
  // Color previews in the Stroke / Fill / Icon buttons (selection, or the defaults for new shapes).
  const appState = api?.getAppState();
  const fillable = styleable.filter((e) => !isIconNode(e) && FILL_TYPES.has(e.type));
  const strokeWell = noSelection ? appState?.currentItemStrokeColor ?? null : wellColor(styleable.map((e) => e.strokeColor));
  const fillWell = noSelection ? appState?.currentItemBackgroundColor ?? null : wellColor(fillable.map((e) => e.backgroundColor));
  const iconWell = icons.color && icons.color !== "original" ? icons.color : null;
  const outlineWell = outline && outline !== "mixed" ? outline.color : null;
  const pickerValue = current && current !== "transparent" && resolveColor(current) ? current : "#1971c2";
  // Shades ramp off the chosen basic color; before one is chosen, off the selection's current color.
  const shadeBase = base ?? (current && current !== "transparent" ? resolveColor(current) : null) ?? customColor;
  const shades = shadeBase ? shadesOf(shadeBase) : [];
  const baseName = shadeBase ? basics.find((b) => b.color === shadeBase)?.name ?? shadeBase : null;

  const colorsTab = (
    <>
      <div className={`md-iconcolor-actions md-seg md-targets${[hasIcons, hasText, hasTable].filter(Boolean).length >= 2 ? " md-targets-4" : ""}`}>
        <button
          className={`md-chip md-target${target === "stroke" ? " on" : ""}`}
          data-target="stroke"
          disabled={!canStroke}
          title={canFill ? "Swatches set the stroke (borders, lines and text). ⌥-click a swatch to set the fill instead." : "Swatches set the stroke (borders, lines and text)."}
          onClick={() => setTarget("stroke")}
        >
          <Well color={strokeWell} /> Stroke
        </button>
        <button
          className={`md-chip md-target${target === "fill" ? " on" : ""}`}
          data-target="fill"
          disabled={!canFill}
          title={canFill ? "Swatches set the fill. ⌥-click a swatch to set the stroke instead." : "The selection has no fill (text, lines, arrows and icons don't)"}
          onClick={() => setTarget("fill")}
        >
          <Well color={canFill ? fillWell : null} /> Fill
        </button>
        {hasTable && (
          <button
            className={`md-chip md-target${target === "text" ? " on" : ""}`}
            data-target="text"
            onClick={() => setTarget("text")}
            title="Swatches set only the text colour of the selected table cells (Stroke sets borders and text)"
          >
            <Well color={tableLook?.textColor ?? null} /> Text
          </button>
        )}
        {hasIcons && (
          <button className={`md-chip md-target${target === "icon" ? " on" : ""}`} data-target="icon" onClick={() => setTarget("icon")} title="Recolor the selected SVG icons">
            <Well color={iconWell} /> Icon
          </button>
        )}
        {hasText && (
          <button
            className={`md-chip md-target${target === "outline" ? " on" : ""}`}
            data-target="outline"
            onClick={() => setTarget("outline")}
            title="Swatches set a colored outline around the letters of the selected text and labels"
          >
            <Well color={outlineWell} /> Outline
          </button>
        )}
      </div>
      <div className="md-iconcolor-grid">
        {basics.map((s) => (
          <button
            key={s.name}
            className={`md-swatch${current === s.color ? " on" : ""}${shadeBase === s.color ? " base" : ""}`}
            style={{ background: s.color }}
            title={s.name}
            aria-label={s.name}
            onClick={(e) => {
              setBase(s.color);
              swatchClick(s.color, e);
            }}
          />
        ))}
        {(target === "fill" || target === "outline") && (
          <button className={`md-swatch md-swatch-none${current === "transparent" ? " on" : ""}`} title={target === "outline" ? "No outline" : "Transparent"} aria-label={target === "outline" ? "No outline" : "Transparent"} onClick={(e) => swatchClick("transparent", e)} />
        )}
        <button
          className={`md-swatch md-swatch-slot${customColor ? "" : " empty"}${customColor && current === customColor ? " on" : ""}`}
          style={customColor ? { background: customColor } : undefined}
          title={customColor ? `Last custom color ${customColor}` : "Last custom color: use Any color… or the eyedropper"}
          aria-label="Last custom color"
          disabled={!customColor}
          onClick={(e) => {
            if (!customColor) return;
            setBase(customColor);
            swatchClick(customColor, e);
          }}
        />
      </div>
      {extraColors.length > 0 && (
        <>
          <div className="md-iconcolor-note md-shades-label" title="Custom colors picked in this drawing; saved with the file">In this drawing</div>
          <div className="md-drawing-palette" role="group" aria-label="Colors in this drawing">
            {extraColors.map((c) => (
              <button
                key={c}
                className={`md-swatch md-palette-swatch${current === c ? " on" : ""}`}
                style={{ background: c }}
                title={c}
                aria-label={c}
                onClick={(e) => {
                  setBase(c);
                  swatchClick(c, e);
                }}
              />
            ))}
          </div>
        </>
      )}
      {shades.length > 0 && (
        <>
          <div className="md-iconcolor-note md-shades-label">Shades of {baseName}</div>
          <div className="md-shades" role="group" aria-label={`Shades of ${baseName}`}>
            {shades.map((sh) => (
              <button
                key={sh.shade}
                className={`md-swatch md-shade${current === sh.color ? " on" : ""}`}
                style={{ background: sh.color }}
                title={`${baseName} ${sh.shade}`}
                aria-label={`${baseName} ${sh.shade}`}
                onClick={(e) => swatchClick(sh.color, e)}
              />
            ))}
          </div>
        </>
      )}
      <div className="md-iconcolor-actions md-seg">
        <button className={`md-chip md-chip-custom${custom ? " on" : ""}`} onClick={() => setCustom((v) => !v)}>
          <span className="md-rainbow" /> Any color…
        </button>
        <button
          type="button"
          className={`md-chip md-brush-btn${brushing ? " on" : ""}`}
          style={{ flex: "0 0 2.2rem" }}
          aria-pressed={brushing}
          aria-label="Copy look"
          disabled={!selected.length && !brushing}
          title={selected.length || brushing ? `Copy look (${sc("copyLook")}): pick up this shape's fill and paint it onto other shapes` : "Copy look: select a shape first, then paint its fill onto others"}
          onClick={onBrush}
        >
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
            <path d="M2.5 2.5h9v3.5h-9z" fill={brushing ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
            <path d="M11.5 4.2h1.7v3.3H7.8v2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
            <path d="M6.6 9.5h2.4v4.5H6.6z" fill="currentColor" />
          </svg>
        </button>
        <button
          className={`md-chip md-chip-pick${picking ? " on" : ""}`}
          style={{ flex: "0 0 2.2rem" }}
          title="Pick a color from an icon or shape on the canvas; it goes into the last-color swatch"
          aria-label="Pick color from canvas"
          onClick={onPick}
        >
          <EyedropperIcon />
        </button>
      </div>
      {target === "outline" && (
        <OutlineWidth api={api} texts={outlineTexts} outline={outline} onError={fail} />
      )}
      {target === "icon" && (
        <div className="md-iconcolor-actions md-seg">
          <button className={`md-chip${icons.color === "original" ? " on" : ""}`} onClick={() => onIconColor(null)} title="Put the icons back to their real colors">
            Original colors
          </button>
        </div>
      )}
      {!styleable.length && !hasIcons && (
        <div className="md-iconcolor-note">
          {icons.raster > 0 ? "PNG/JPG images can't be recolored. Use SVG icons." : "Select shapes or SVG icons to color them."}
        </div>
      )}
      {target === "icon" && icons.raster > 0 && (
        <div className="md-iconcolor-note">
          {icons.raster} PNG/JPG image{icons.raster > 1 ? "s" : ""} in the selection can't be recolored.
        </div>
      )}
      {picking && <div className="md-iconcolor-note">Click an icon, shape or text to copy its color · Esc to cancel</div>}
      {custom && (
        <ColorPicker
          value={customColor ?? pickerValue}
          onPreview={(hex) => target === "icon" && applyColor(hex, true)}
          onCommit={(hex) => {
            onCustomChange(hex);
            setBase(hex);
            applyColor(hex);
          }}
          onPick={onPick}
          picking={picking}
        />
      )}
    </>
  );

  // ----- presets tab -----
  const presets = allPresets();
  const q = filter.trim().toLowerCase();
  const presetMatch = (p: StylePreset) => !q || `${p.title} ${p.category} ${p.description}`.toLowerCase().includes(q);

  const savePresetDraft = async () => {
    if (!presetDraft) return;
    try {
      const p = await savePreset({
        id: presetDraft.id,
        title: presetDraft.title,
        category: presetDraft.category,
        description: presetDraft.description,
        style: draftToStyle(presetDraft),
      });
      onToast(`Saved preset "${p.title}"`);
      openGroup(`p:${p.category}`);
      setPresetDraft(null);
    } catch (e) {
      fail(e);
    }
  };

  const presetsTab = (
    <>
      <div className="md-tools">
        <input className="md-style-select" value={filter} placeholder="Search presets…" aria-label="Search presets" onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        <ToolButtons
          what="preset"
          manage={manage}
          onNew={() => setPresetDraft(first ? draftFromStyle(styleOf(first as unknown as StyledEl), { category: "My presets" }) : blankPreset("My presets"))}
          onManage={() => setManage((v) => !v)}
        />
      </div>
      {presetDraft && (
        <PresetEditor
          draft={presetDraft}
          setDraft={setPresetDraft}
          onUseSelection={first ? () => setPresetDraft({ ...presetDraft, ...draftFromStyle(styleOf(first as unknown as StyledEl), presetDraft) }) : null}
          onSave={() => void savePresetDraft()}
          onCancel={() => setPresetDraft(null)}
        />
      )}
      {presetCategories().map((cat) => {
        const items = presets.filter((p) => p.category === cat && presetMatch(p));
        if (!items.length) return null;
        const key = `p:${cat}`;
        return (
          <Group key={cat} title={cat} count={items.length} open={open.has(key) || !!q} onToggle={() => toggle(key)}>
            {items.map((p) => (
              <span key={p.id} className="md-style-item">
                <button className="md-chip" title={p.description || p.title} onClick={() => applyStyle(p.style)}>
                  <i
                    className="md-style-dot"
                    style={{
                      background: p.style.backgroundColor ? resolveColor(p.style.backgroundColor) ?? "transparent" : "transparent",
                      borderColor: p.style.strokeColor ? resolveColor(p.style.strokeColor) ?? "#888" : "#888",
                      borderStyle: p.style.strokeStyle === "dashed" ? "dashed" : p.style.strokeStyle === "dotted" ? "dotted" : "solid",
                    }}
                  />
                  {p.title}
                </button>
                {manage && (
                  <>
                    <button
                      className="md-chip md-chip-x"
                      title={p.builtin ? "Edit (saves your own version)" : "Edit"}
                      aria-label={`Edit ${p.title}`}
                      onClick={() => setPresetDraft(draftFromStyle(p.style, { id: p.id, title: p.title, category: p.category, description: p.description }))}
                    >
                      ✎
                    </button>
                    {!p.builtin && (
                      <button
                        className="md-chip md-chip-x"
                        title={(p as { overridden?: boolean }).overridden ? "Reset to the built-in" : "Delete"}
                        aria-label={`Delete ${p.title}`}
                        onClick={() => void deletePreset(p.id)}
                      >
                        ×
                      </button>
                    )}
                  </>
                )}
              </span>
            ))}
          </Group>
        );
      })}
      {!styleable.length && <div className="md-iconcolor-note">Select shapes to apply a preset.</div>}
    </>
  );

  // ----- themes tab -----
  const themes = allThemes();
  const saveThemeDraft = async () => {
    if (!themeDraft) return;
    try {
      const t = await saveTheme({ ...themeDraft, name: themeDraft.title });
      onToast(`Saved theme "${t.title}"`);
      openGroup(`t:${t.category}`);
      setThemeDraft(null);
    } catch (e) {
      fail(e);
    }
  };

  const themesTab = (
    <>
      <div className="md-tools">
        <div className="md-iconcolor-actions md-seg">
          <button className={`md-chip${wholeDrawing ? " on" : ""}`} title="Apply themes to the whole drawing" onClick={() => setWholeDrawing(true)}>
            Drawing
          </button>
          <button className={`md-chip${!wholeDrawing ? " on" : ""}`} disabled={!styleable.length} onClick={() => setWholeDrawing(false)}>
            Selection
          </button>
        </div>
        <ToolButtons
          what="theme"
          manage={manage}
          onNew={() => setThemeDraft({ ...blankTheme(), ...(api ? currentLook(api.getAppState(), "nunito") : {}) })}
          onManage={() => setManage((v) => !v)}
        />
      </div>
      {themeDraft && (
        <ThemeEditor
          draft={themeDraft}
          setDraft={setThemeDraft}
          onUseCurrent={() => api && setThemeDraft({ ...themeDraft, ...currentLook(api.getAppState(), themeDraft.fontFamily) })}
          onSave={() => void saveThemeDraft()}
          onCancel={() => setThemeDraft(null)}
        />
      )}
      {themeCategories().map((cat) => {
        const items = themes.filter((t) => t.category === cat);
        const key = `t:${cat}`;
        return (
          <Group key={cat} title={cat} count={items.length} open={open.has(key)} onToggle={() => toggle(key)}>
            {items.map((t) => (
              <span key={t.id} className="md-style-item">
                <button className="md-chip" title={`${t.description} Restyles ${wholeDrawing || !styleable.length ? "the whole drawing" : "the selection"}.`} onClick={() => applyTheme(t)}>
                  <i className="md-style-dot" style={{ background: t.background, borderColor: t.ink }} />
                  {t.title}
                </button>
                {manage && (
                  <>
                    <button className="md-chip md-chip-x" title={t.builtin ? "Edit (saves your own version)" : "Edit"} aria-label={`Edit ${t.title}`} onClick={() => setThemeDraft(themeDraftOf(t))}>
                      ✎
                    </button>
                    {!t.builtin && (
                      <button
                        className="md-chip md-chip-x"
                        title={(t as { overridden?: boolean }).overridden ? "Reset to the built-in" : "Delete"}
                        aria-label={`Delete ${t.title}`}
                        onClick={() => void deleteTheme(t.id)}
                      >
                        ×
                      </button>
                    )}
                  </>
                )}
              </span>
            ))}
          </Group>
        );
      })}
    </>
  );

  return (
    <fieldset className="md-style" data-md-section="colors" onMouseDown={(e) => e.stopPropagation()}>
      <legend>
        <span className="md-legend-text">Colors &amp; styles</span>
        {!selected.length && (
          <span className="md-head-badge" title="Nothing selected: colors and styles set what you draw next">
            New shapes
          </span>
        )}
        <button
          type="button"
          className={`md-pin-btn${pinned ? " on" : ""}`}
          aria-pressed={pinned}
          aria-label={pinned ? "Unpin style panel" : "Pin style panel"}
          title={pinned ? "Pinned: this panel stays open with nothing selected. Click to unpin." : "Pin: keep this panel open with nothing selected"}
          onClick={onTogglePin}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M9.5 1.5 14.5 6.5 12.6 7.1 10.4 9.3 10.9 12.1 9.8 13.2 6.9 10.3 3.3 13.9 2.1 12.7 5.7 9.1 2.8 6.2 3.9 5.1 6.7 5.6 8.9 3.4Z" fill={pinned ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          </svg>
        </button>
      </legend>
      <div className="md-iconcolor-actions md-seg md-tabs" role="tablist">
        {(["colors", "presets", "themes"] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`md-chip${tab === t ? " on" : ""}`} onClick={() => setTab(t)}>
            {t === "colors" ? "Colors" : t === "presets" ? "Presets" : "Themes"}
          </button>
        ))}
      </div>
      {tab === "colors" ? colorsTab : tab === "presets" ? presetsTab : themesTab}
    </fieldset>
  );
}

/** A text bound to a table cell. */
function isTableCellText(api: ExcalidrawImperativeAPI, e: { containerId?: string | null; type?: string }): boolean {
  const cid = e.containerId;
  if (!cid) return false;
  const c = api.getSceneElements().find((x) => x.id === cid);
  return !!c && isTableCell(c);
}
