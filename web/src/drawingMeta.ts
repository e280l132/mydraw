// The per-drawing meta (history id, custom colors) of each open drawing, kept beside its
// Excalidraw API object and written into the file by `serializeScene` (see shared/drawingMeta.ts).
import type { DrawingScale } from "../../shared/scale";
import type { Jump } from "../../shared/lineJumps";
import { normalizeGuides, type Guide } from "../../shared/canvasGuides";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { addToPalette, emptyMeta, newHistoryId, type DrawingMeta } from "../../shared/drawingMeta";
import { normalizeRules, type Rule } from "../../shared/rules";
import { normalizeSources, type DataSource } from "../../shared/dataLink";
import { normalizeFlows, type Flow } from "../../shared/flows";
import { normalizeComponents, type ComponentDef } from "../../shared/components";
import { layersOf, normalizeLayers, type Layer } from "../../shared/layers";
import { normalizeDrafts, type Draft } from "../../shared/drafts";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";

/** Fired when a drawing's data sources change (detail: its API): links are restarted. */
export const DATA_EVENT = "mydraw-data-sources";

export function getDataSources(api: ExcalidrawImperativeAPI): DataSource[] {
  return getMeta(api).dataSources ?? [];
}

/** Replace a drawing's data sources (normalized; saved with the next save). */
export function setDataSources(api: ExcalidrawImperativeAPI, sources: unknown): DataSource[] {
  const list = normalizeSources(sources);
  getMeta(api).dataSources = list;
  window.dispatchEvent(new CustomEvent(DATA_EVENT, { detail: api }));
  return list;
}

const metas = new WeakMap<ExcalidrawImperativeAPI, DrawingMeta>();

export function getMeta(api: ExcalidrawImperativeAPI): DrawingMeta {
  let m = metas.get(api);
  if (!m) {
    m = emptyMeta();
    metas.set(api, m);
  }
  return m;
}

export function setMeta(api: ExcalidrawImperativeAPI, meta: DrawingMeta): void {
  metas.set(api, { id: meta.id, palette: [...meta.palette], guides: [...(meta.guides ?? [])], scale: meta.scale ?? null, jumps: meta.jumps ?? null, rules: [...(meta.rules ?? [])], dataSources: [...(meta.dataSources ?? [])], flows: [...(meta.flows ?? [])], components: [...(meta.components ?? [])], layers: [...(meta.layers ?? [])], drafts: [...(meta.drafts ?? [])] });
  try {
    addComponentFiles(api);
  } catch {
    // The scene is not ready yet; files come with the next set.
  }
  window.dispatchEvent(new CustomEvent(COMPONENTS_EVENT, { detail: { api, edited: false } }));
  window.dispatchEvent(new CustomEvent(DATA_EVENT, { detail: api }));
  window.dispatchEvent(new CustomEvent(GUIDES_EVENT));
  window.dispatchEvent(new CustomEvent(RULES_EVENT));
  window.dispatchEvent(new CustomEvent(JUMPS_EVENT, { detail: api }));
  window.dispatchEvent(new CustomEvent(FLOWS_EVENT, { detail: { api, edited: false } }));
  window.dispatchEvent(new CustomEvent(LAYERS_EVENT, { detail: { api, edited: false } }));
}

/** Fired when a drawing's flows change (detail: {api, edited}: edited = by the user or Claude, so the tab is unsaved). */
export const FLOWS_EVENT = "mydraw-flows";

/** The drawing's flows (shared/flows.ts). */
export function getFlows(api: ExcalidrawImperativeAPI): Flow[] {
  return getMeta(api).flows ?? [];
}

/** Replace the drawing's flows (normalized; marks the drawing unsaved, saved with the next save). */
export function setFlows(api: ExcalidrawImperativeAPI, flows: unknown): Flow[] {
  const list = normalizeFlows(flows);
  getMeta(api).flows = list;
  window.dispatchEvent(new CustomEvent(FLOWS_EVENT, { detail: { api, edited: true } }));
  return list;
}

/** Fired when a drawing's components change (detail: {api, edited}: edited = the tab is unsaved). */
export const COMPONENTS_EVENT = "mydraw-components";

/** The drawing's components (shared/components.ts). */
export function getComponents(api: ExcalidrawImperativeAPI): ComponentDef[] {
  return getMeta(api).components ?? [];
}

/** Replace the drawing's components (normalized; marks the drawing unsaved). Not part of undo. */
export function setComponents(api: ExcalidrawImperativeAPI, components: unknown): ComponentDef[] {
  const list = normalizeComponents(components);
  getMeta(api).components = list;
  window.dispatchEvent(new CustomEvent(COMPONENTS_EVENT, { detail: { api, edited: true } }));
  return list;
}

/** Give Excalidraw the image files the definitions carry that the scene does not have yet. */
export function addComponentFiles(api: ExcalidrawImperativeAPI): void {
  const have = api.getFiles();
  const missing: BinaryFileData[] = [];
  for (const c of getMeta(api).components ?? []) for (const [id, f] of Object.entries(c.files ?? {})) if (!have[id] && f && typeof f === "object") missing.push(f as BinaryFileData);
  if (missing.length) api.addFiles(missing);
}

/** Fired when a drawing's "line jumps everywhere" setting changes (detail: its API). */
export const JUMPS_EVENT = "mydraw-jumps";

/** The drawing's "line jumps everywhere" setting (shared/lineJumps.ts), or null (off). */
export function getJumps(api: ExcalidrawImperativeAPI): Jump | null {
  return getMeta(api).jumps ?? null;
}

/** Set it (saved with the next save; the arrows are stamped by web/src/autoJumps.ts). */
export function setJumpsMeta(api: ExcalidrawImperativeAPI, jumps: Jump | null): void {
  getMeta(api).jumps = jumps;
  window.dispatchEvent(new CustomEvent(JUMPS_EVENT, { detail: api }));
}

/** Fired when a drawing's rules change (App re-applies them; the rules dialog re-reads them). */
export const RULES_EVENT = "mydraw-rules";

/** The drawing's conditional formatting rules (shared/rules.ts). */
export function getRules(api: ExcalidrawImperativeAPI): Rule[] {
  return getMeta(api).rules ?? [];
}

/** Replace the drawing's rules (normalized; saved with the next save) and re-apply them. */
export function setRules(api: ExcalidrawImperativeAPI, rules: unknown): Rule[] {
  const list = normalizeRules(rules);
  getMeta(api).rules = list;
  window.dispatchEvent(new CustomEvent(RULES_EVENT, { detail: api }));
  return list;
}

/** Fired when a drawing's guides change (the canvas hook repaints, the rulers re-read them). */
export const GUIDES_EVENT = "mydraw-guides";

export function getGuides(api: ExcalidrawImperativeAPI): Guide[] {
  return getMeta(api).guides ?? [];
}

/** The drawing's scale (shared/scale.ts), or null. */
export function getScale(api: ExcalidrawImperativeAPI): DrawingScale | null {
  return getMeta(api).scale ?? null;
}

/** Set or clear the drawing's scale (saved with the next save); rulers and dimension lines follow. */
export function setScale(api: ExcalidrawImperativeAPI, scale: DrawingScale | null): void {
  getMeta(api).scale = scale;
  window.dispatchEvent(new CustomEvent(GUIDES_EVENT));
}

/** Replace a drawing's guide lines (saved with the next save, like its custom colors). */
export function setGuides(api: ExcalidrawImperativeAPI, guides: Guide[]): void {
  getMeta(api).guides = normalizeGuides(guides);
  window.dispatchEvent(new CustomEvent(GUIDES_EVENT));
}

/** Remember a custom color in this drawing (newest first). Saved with the next save. */
export function addDrawingColor(api: ExcalidrawImperativeAPI, hex: string): string[] {
  const m = getMeta(api);
  m.palette = addToPalette(m.palette, hex);
  return m.palette;
}

/** Give a drawing a new history id: used by Save As, so the copy starts its own history. */
export function forkHistory(api: ExcalidrawImperativeAPI): string | undefined {
  const meta = getMeta(api);
  const old = meta.id;
  meta.id = newHistoryId();
  return old;
}

/** Undo forkHistory (a Save As the user cancelled): the drawing keeps the history it had. */
export function restoreHistory(api: ExcalidrawImperativeAPI, id: string | undefined): void {
  if (id) getMeta(api).id = id;
}

/** Fired when a drawing's layers change (detail: {api, edited}: edited = the tab becomes unsaved). Not part of undo. */
export const LAYERS_EVENT = "mydraw-layers";

/** The drawing's layers, bottom to top (the default layer alone when none are stored). */
export function getLayers(api: ExcalidrawImperativeAPI): Layer[] {
  return layersOf(getMeta(api).layers);
}

/** Replace the drawing's layers (normalized). Not part of undo. */
export function setLayers(api: ExcalidrawImperativeAPI, layers: unknown): Layer[] {
  const list = normalizeLayers(layers);
  getMeta(api).layers = list;
  window.dispatchEvent(new CustomEvent(LAYERS_EVENT, { detail: { api, edited: true } }));
  return layersOf(list);
}

/** Fired when a drawing's drafts change (detail: {api, edited}: edited = the tab is unsaved). */
export const DRAFTS_EVENT = "mydraw-drafts";

/** The drawing's drafts (shared/drafts.ts). */
export function getDrafts(api: ExcalidrawImperativeAPI): Draft[] {
  return getMeta(api).drafts ?? [];
}

/** Replace the drawing's drafts (normalized; marks the drawing unsaved). Not part of undo. */
export function setDrafts(api: ExcalidrawImperativeAPI, drafts: unknown): Draft[] {
  const list = normalizeDrafts(drafts);
  getMeta(api).drafts = list;
  window.dispatchEvent(new CustomEvent(DRAFTS_EVENT, { detail: { api, edited: true } }));
  return list;
}
