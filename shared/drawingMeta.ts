// Per-drawing data that travels inside the .excalidraw file, under a top-level "mydraw" key
// (Excalidraw and other readers ignore unknown top-level keys):
//   id       names the drawing's version history, so renaming or moving the file keeps it
//   palette  the custom colors picked in this drawing, so another person sees the same swatches
// Pure helpers (no Electron, no DOM) used by the renderer, main and tests.

import { normalizeScale, scaleToString, type DrawingScale } from "./scale";
import { jumpsFromString, jumpsToString, type Jump } from "./lineJumps";
import { normalizeGuides, type Guide } from "./canvasGuides";
import { FONTS_KEY, type EmbeddedFonts } from "./fonts";
import { normalizeRules, type Rule } from "./rules";
import { normalizeSources, type DataSource } from "./dataLink";
import { normalizeFlows, type Flow } from "./flows";
import { normalizeComponents, type ComponentDef } from "./components";
import { isPlainLayers, normalizeLayers, type Layer } from "./layers";
import { normalizeDrafts, type Draft } from "./drafts";

export const META_KEY = "mydraw";
/**
 * Bigger, nested per-drawing data (conditional formatting rules, data sources) in its own top-level
 * key just before the meta block: the meta block must stay free of nested braces (`withMeta`,
 * `historyIdFromContent` find it with a regex).
 */
export const DATA_KEY = "mydrawData";
export const PALETTE_MAX = 12;
/** What a history id may look like (it becomes a folder name, so keep it strict). */
export const HISTORY_ID = /^[0-9a-f-]{8,64}$/;

export interface DrawingMeta {
  id: string;
  palette: string[];
  /** Guide lines (shared/canvasGuides.ts), written as flat "x:120" / "y:300" strings. */
  guides?: Guide[];
  /** Drawing scale (shared/scale.ts), written as "100:m". */
  scale?: DrawingScale | null;
  /** Line jumps at every crossing (shared/lineJumps.ts), written as "arc:8"; absent = off. */
  jumps?: Jump | null;
  /** Conditional formatting rules (shared/rules.ts), in the file's "mydrawData" key. */
  rules?: Rule[];
  /** Live data sources (shared/dataLink.ts), in the file's "mydrawData" key. */
  dataSources?: DataSource[];
  /** Flows / story playback (shared/flows.ts), in the file's "mydrawData" key. */
  flows?: Flow[];
  /** Components (shared/components.ts), in the file's "mydrawData" key. */
  components?: ComponentDef[];
  /** Layers (shared/layers.ts), bottom to top, in the file's "mydrawData" key; absent = the default layer only. */
  layers?: Layer[];
  /** Drafts / future state (shared/drafts.ts), in the file's "mydrawData" key. */
  drafts?: Draft[];
}

/** The "mydrawData" part of a drawing's meta (absent when empty). */
export function dataBlockOf(meta: DrawingMeta): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (meta.rules?.length) out.rules = meta.rules;
  if (meta.dataSources?.length) out.dataSources = meta.dataSources;
  if (meta.flows?.length) out.flows = meta.flows;
  if (meta.components?.length) out.components = meta.components;
  if (meta.layers?.length && !isPlainLayers(meta.layers)) out.layers = meta.layers;
  if (meta.drafts?.length) out.drafts = meta.drafts;
  return Object.keys(out).length ? out : null;
}

/** Untrusted "mydrawData" value -> the meta fields it holds. */
export function dataFromFile(raw: unknown): Pick<DrawingMeta, "rules" | "dataSources" | "flows" | "components" | "layers" | "drafts"> {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rules = normalizeRules(r.rules);
  const dataSources = normalizeSources(r.dataSources);
  const flows = normalizeFlows(r.flows);
  const components = normalizeComponents(r.components);
  const layers = normalizeLayers(r.layers);
  const drafts = normalizeDrafts(r.drafts);
  return { ...(rules.length ? { rules } : {}), ...(dataSources.length ? { dataSources } : {}), ...(flows.length ? { flows } : {}), ...(components.length ? { components } : {}), ...(layers.length ? { layers } : {}), ...(drafts.length ? { drafts } : {}) };
}

const HEX = /^#[0-9a-f]{6}$/;

export function newHistoryId(): string {
  return globalThis.crypto.randomUUID();
}

export function emptyMeta(): DrawingMeta {
  return { id: newHistoryId(), palette: [] };
}

/** Guides in the file: "x:120.5" strings (keeps the meta block free of nested objects), or {axis, at}. */
export function guidesFromFile(raw: unknown): Guide[] {
  if (!Array.isArray(raw)) return [];
  return normalizeGuides(
    raw.map((g) => {
      if (typeof g !== "string") return g;
      const m = /^([xy]):(-?\d+(?:\.\d+)?)$/.exec(g);
      return m ? { axis: m[1], at: Number(m[2]) } : null;
    }),
  );
}

/** Colors as lower-case #rrggbb, valid ones only, no duplicates, at most PALETTE_MAX. */
export function normalizePalette(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const c of raw) {
    if (typeof c !== "string") continue;
    const hex = c.trim().toLowerCase();
    if (HEX.test(hex) && !out.includes(hex)) out.push(hex);
    if (out.length >= PALETTE_MAX) break;
  }
  return out;
}

/** Put `hex` first (most recent), dropping an older copy and anything past the limit. */
export function addToPalette(palette: readonly string[], hex: string): string[] {
  const h = hex.trim().toLowerCase();
  if (!HEX.test(h)) return [...palette];
  return [h, ...palette.filter((c) => c !== h)].slice(0, PALETTE_MAX);
}

/** Untrusted `mydraw` value from a parsed file -> meta (a fresh id when the file has none). */
export function normalizeMeta(raw: unknown): DrawingMeta {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const id = typeof r.id === "string" && HISTORY_ID.test(r.id) ? r.id : newHistoryId();
  const guides = guidesFromFile(r.guides);
  const scale = normalizeScale(r.scale);
  const jumps = jumpsFromString(r.jumps);
  return { id, palette: normalizePalette(r.palette), ...(guides.length ? { guides } : {}), ...(scale ? { scale } : {}), ...(jumps ? { jumps } : {}) };
}

/** Read the meta of a file's text. Missing or unreadable -> a fresh one. */
export function readMeta(content: string): DrawingMeta {
  try {
    const data = JSON.parse(content) as Record<string, unknown>;
    return { ...normalizeMeta(data?.[META_KEY]), ...dataFromFile(data?.[DATA_KEY]) };
  } catch {
    return emptyMeta();
  }
}

/**
 * The history id from the END of a file's text, without parsing it (files can be megabytes and
 * main calls this on every save). `withMeta` writes the block last, so it is found in the tail.
 */
export function historyIdFromContent(content: string): string | null {
  const tail = content.length > 4096 ? content.slice(-4096) : content;
  const m = /"mydraw"\s*:\s*\{[^}]*?"id"\s*:\s*"([^"]+)"/.exec(tail);
  return m && HISTORY_ID.test(m[1]) ? m[1] : null;
}

/**
 * `content` (Excalidraw's JSON) with the meta block as its last key. Replaces an existing block.
 * `fonts` (the drawing's embedded fonts, shared/fonts.ts) goes in its own "mydrawFonts" key just
 * BEFORE the meta block: it can be large, and `historyIdFromContent` only reads the last 4 KB.
 * `content` must not already have a "mydrawFonts" key (serializeScene passes Excalidraw's fresh JSON).
 */
export function withMeta(content: string, meta: DrawingMeta, fonts?: EmbeddedFonts | null): string {
  const guides = meta.guides?.length ? { guides: meta.guides.map((g) => `${g.axis}:${g.at}`) } : {};
  const scale = meta.scale ? { scale: scaleToString(meta.scale) } : {};
  const jumps = meta.jumps ? { jumps: jumpsToString(meta.jumps) } : {};
  const block = JSON.stringify({ version: 1, id: meta.id, palette: meta.palette, ...guides, ...scale, ...jumps });
  const end = content.lastIndexOf("}");
  if (end < 0) return content;
  const head = content.slice(0, end).replace(/\s+$/, "");
  const existing = /,\s*"mydraw"\s*:\s*\{[^}]*\}$/.exec(head);
  const base = existing ? head.slice(0, existing.index) : head;
  const fontsBlock = fonts?.faces.length ? `,\n  "${FONTS_KEY}": ${JSON.stringify(fonts)}` : "";
  const data = dataBlockOf(meta);
  const dataBlock = data ? `,\n  "${DATA_KEY}": ${JSON.stringify(data)}` : "";
  return `${base}${fontsBlock}${dataBlock},\n  "${META_KEY}": ${block}\n}\n`;
}
