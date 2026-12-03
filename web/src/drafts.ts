// Drafts / future state (plan-upgrades item 31): the renderer side of shared/drafts.ts.
// A draft is edited in its own tab (App.tsx `Tab.draft`): its own Excalidraw, so its own undo
// history, and every tool works in it. The tab starts as the drawing with the draft applied; its
// changes are stored back into the drawing's meta (`drafts`) as a delta against the scene the tab
// started from (`DraftSession.base`) a moment after each edit and when the tab is left or closed.
// Apply = one undo step in the drawing (+ a named version, done by App); Discard drops the delta.
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { applyDraft, applyDraftMeta, draftConflicts, draftFileIds, draftFromScenes, draftMetaDelta, newDraftId, cleanDraftName, DRAFT_META_KEYS, type Draft, type DraftConflict, type DraftEl, type MetaLists, type Resolution } from "../../shared/drafts";
import { diffScenes, type DiffEl, type SceneDiff } from "../../shared/sceneDiff";
import { getDrafts, getMeta, setComponents, setDataSources, setDrafts, setFlows, setLayers, setRules } from "./drawingMeta";

/** An open draft tab: which drawing and draft, and the drawing's scene when the tab opened. */
export interface DraftSession {
  parent: string;
  draftId: string;
  base: readonly ExcalidrawElement[];
  /** JSON of the delta last stored (an unchanged delta is not stored again). */
  stored: string;
  /** The drawing's data lists (rules, flows, layers, ...) when the tab opened. */
  metaBase: MetaLists;
}

/** A drawing's data lists a draft can change (rules, flows, layers, components, data sources). */
export function metaLists(api: ExcalidrawImperativeAPI): MetaLists {
  const m = getMeta(api);
  const out: MetaLists = {};
  for (const k of DRAFT_META_KEYS) out[k] = [...((m[k] as readonly unknown[] | undefined) ?? [])];
  return out;
}

/** The drawing data a draft tab starts with: the drawing's, with the draft's own changes merged in. */
export function draftMetaFor(parent: ExcalidrawImperativeAPI, draft: Draft): MetaLists {
  return { ...metaLists(parent), ...applyDraftMeta(metaLists(parent), draft.meta) };
}

const sessions = new Map<string, DraftSession>();

export const draftSession = (tabId: string) => sessions.get(tabId);
export const draftSessions = () => sessions;
export const forgetDraftSession = (tabId: string) => sessions.delete(tabId);

/** The tab that edits draft `draftId` of `parent`, if one is open. */
export function draftTabOf(parent: string, draftId: string): string | null {
  for (const [tab, s] of sessions) if (s.parent === parent && s.draftId === draftId) return tab;
  return null;
}

export function findDraft(api: ExcalidrawImperativeAPI, ref: string): Draft | undefined {
  const list = getDrafts(api);
  return list.find((d) => d.id === ref) ?? list.find((d) => d.name.toLowerCase() === ref.trim().toLowerCase());
}

/** Add an empty draft to the drawing (marks it unsaved). */
export function addDraft(api: ExcalidrawImperativeAPI, name: unknown): Draft {
  const d: Draft = { id: newDraftId(), name: cleanDraftName(name), created: Date.now(), baseHash: "", base: {}, added: [], changed: [], removed: [] };
  setDrafts(api, [...getDrafts(api), d]);
  return d;
}

export function removeDraft(api: ExcalidrawImperativeAPI, id: string): void {
  setDrafts(
    api,
    getDrafts(api).filter((d) => d.id !== id),
  );
}

export function renameDraft(api: ExcalidrawImperativeAPI, id: string, name: string): void {
  setDrafts(
    api,
    getDrafts(api).map((d) => (d.id === id ? { ...d, name: cleanDraftName(name) } : d)),
  );
}

/** What the draft tab starts with: the drawing now, with the draft on top (the draft wins conflicts). */
export function draftScene(parent: ExcalidrawImperativeAPI, draft: Draft): { elements: ExcalidrawElement[]; files: BinaryFileData[] } {
  const r = applyDraft(parent.getSceneElements() as unknown as DraftEl[], draft, { prefer: "draft" });
  const files = { ...parent.getFiles(), ...((draft.files ?? {}) as BinaryFiles) };
  return { elements: r.elements.filter((e) => !e.isDeleted) as unknown as ExcalidrawElement[], files: Object.values(files) };
}

export function startSession(tabId: string, parentTab: string, parent: ExcalidrawImperativeAPI, draft: Draft): void {
  sessions.set(tabId, { parent: parentTab, draftId: draft.id, base: parent.getSceneElements().slice(), stored: JSON.stringify(draft), metaBase: metaLists(parent) });
}

/**
 * Store the draft tab's changes in the drawing's meta. False when the draft is gone (discarded
 * elsewhere); unchanged deltas are not stored again (so the drawing is not marked unsaved for nothing).
 */
export function storeDraft(tabId: string, parent: ExcalidrawImperativeAPI, draftApi: ExcalidrawImperativeAPI): boolean {
  const s = sessions.get(tabId);
  if (!s) return false;
  const list = getDrafts(parent);
  const prev = list.find((d) => d.id === s.draftId);
  if (!prev) return false;
  const edited = draftApi.getSceneElements() as unknown as DraftEl[];
  const shell = draftFromScenes(s.base as unknown as DraftEl[], edited, { prev });
  // Image files the draft uses that the drawing does not have.
  const have = parent.getFiles();
  const mine = draftApi.getFiles();
  const files: Record<string, unknown> = {};
  for (const id of draftFileIds(shell)) if (!have[id] && mine[id]) files[id] = mine[id];
  // Rules, flows, layers ... changed in the draft tab travel with the draft too.
  const meta = draftMetaDelta(s.metaBase, metaLists(draftApi), prev.meta);
  const next: Draft = { ...shell, ...(Object.keys(files).length ? { files } : {}), ...(meta ? { meta } : {}) };
  if (!Object.keys(files).length) delete next.files;
  if (!meta) delete next.meta;
  const json = JSON.stringify(next);
  if (json === s.stored) return true;
  s.stored = json;
  setDrafts(
    parent,
    list.map((d) => (d.id === s.draftId ? next : d)),
  );
  return true;
}

/** The changes between the drawing and the draft tab, labels folded into their shapes. */
export function sessionDiff(parent: ExcalidrawImperativeAPI, draftApi: ExcalidrawImperativeAPI): SceneDiff {
  return diffScenes(parent.getSceneElements() as unknown as DiffEl[], draftApi.getSceneElements() as unknown as DiffEl[]);
}

/** What applying the draft to the drawing now would do (labels folded), and its conflicts. */
export function previewDraft(parent: ExcalidrawImperativeAPI, draft: Draft): { diff: SceneDiff; conflicts: DraftConflict[] } {
  const scene = parent.getSceneElements() as unknown as DraftEl[];
  const r = applyDraft(scene, draft, { prefer: "draft" });
  return { diff: diffScenes(scene as unknown as DiffEl[], r.elements.filter((e) => !e.isDeleted) as unknown as DiffEl[]), conflicts: draftConflicts(scene, draft) };
}

/**
 * Apply the draft to the drawing as ONE undo step and drop it from the drawing's drafts. Conflicts
 * not in `resolve` follow `prefer`. Returns what changed.
 */
export function applyDraftTo(parent: ExcalidrawImperativeAPI, draft: Draft, resolve: Record<string, Resolution> = {}, prefer: Resolution = "draft"): { touched: string[]; removed: string[]; conflicts: DraftConflict[] } {
  const all = parent.getSceneElementsIncludingDeleted() as unknown as DraftEl[];
  const r = applyDraft(all, draft, { resolve, prefer });
  const files = Object.values((draft.files ?? {}) as BinaryFiles);
  parent.updateScene({ elements: r.elements as unknown as ExcalidrawElement[], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  // Excalidraw loads images only for files added while an element uses them.
  if (files.length) parent.addFiles(files);
  // The draft's rules, flows, layers ... merged into the drawing's (by item id).
  const merged = applyDraftMeta(metaLists(parent), draft.meta);
  if (merged.rules) setRules(parent, merged.rules);
  if (merged.flows) setFlows(parent, merged.flows);
  if (merged.layers) setLayers(parent, merged.layers);
  if (merged.components) setComponents(parent, merged.components);
  if (merged.dataSources) setDataSources(parent, merged.dataSources);
  removeDraft(parent, draft.id);
  return { touched: r.touched, removed: r.removed, conflicts: r.conflicts };
}

/** A short name for an element in conflict lists: its label or text, else its type. */
export function elementLabel(api: ExcalidrawImperativeAPI, id: string, fallback?: readonly ExcalidrawElement[]): string {
  const els = [...api.getSceneElementsIncludingDeleted(), ...(fallback ?? [])];
  const el = els.find((e) => e.id === id);
  if (!el) return id;
  const label = el.type === "text" ? el : els.find((e) => e.type === "text" && (e as { containerId?: string | null }).containerId === id && !e.isDeleted);
  const text = label && "text" in label ? String((label as { text: string }).text).replace(/\s+/g, " ").trim() : "";
  return text ? text.slice(0, 40) : el.type;
}
