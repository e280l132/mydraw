// Runs agent (MCP) commands against the open drawings. Commands run one at a time, each against
// the latest scene, and each scene-changing command is applied as a single updateScene call, so it
// is one undo step and never overwrites edits the user made in the meantime (elements are merged
// by id).
import { badgeStencilsSettled } from "../badgeRender";
import { cleanUpSketch } from "../sketchCleanup";
import { elementPicture } from "../imageToDiagram";
import { resolveActionRefs } from "../actionOps";
import { draftSession, draftTabOf, elementLabel, findDraft, previewDraft, sessionDiff, storeDraft } from "../drafts";
import { draftSummary, sceneFingerprint, type Resolution } from "../../../shared/drafts";
import { addLayer, deleteLayer, layersSummary, layerView, moveToLayer, patchLayer, reorderLayer, resolveLayer, resolveLayerRefs, setActiveLayer, setTagFilter, stampDiagramLayers } from "../layerOps";
import { allTags, DEFAULT_LAYER_ID, findLayer, isPlainLayers, layerCounts, normalizeTags } from "../../../shared/layers";
import { foldZone, isFoldHidden, unfoldEverything, withFoldsOpen } from "../zoneFoldOps";
import { showSequence } from "../sequenceOps";
import { applyPoolLayout, createSwimlanes, isPool, laneOf, laneOp, poolLayout, resizePool, tileBuiltPools } from "../swimlaneOps";
import { isOrientation, moveLane } from "../../../shared/swimlanes";
import { foldPlan, applyPatches as applyFoldPatches, type FoldEl } from "../../../shared/zoneFold";
import { fitTexts } from "../componentOps";
import { masterSummary, removeMaster, setFrameMaster, setMaster } from "../masterSync";
import { CORNERS, MASTER_OF_KEY, MASTER_TEMPLATES } from "../../../shared/master";
import { JUMP_SIZE_DEFAULT, normalizeJump } from "../../../shared/lineJumps";
import { setJumpsEverywhere } from "../autoJumps";
import { specFromScene } from "../../../shared/specFromScene";
import { diffScene, versionsOf, type ActivityEl } from "../../../shared/agentActivity";
import { emitActivity, userTouchedSince } from "../activityBus";
import { specToMermaid, specToYaml } from "../../../shared/specWriter";
import { normalizeRules } from "../../../shared/rules";
import { matchCount } from "../rulesSync";
import { getComponents, getDataSources, getDrafts, getFlows, getRules, setDataSources, setFlows, setRules } from "../drawingMeta";
import { componentSummary, elementBounds, findComponent, instanceRef, labelKey, mainKey, type CompEl } from "../../../shared/components";
import { addComponentFilesFor, createComponent, instanceElements, updateComponentFrom } from "../componentOps";
import { createZone } from "../zoneOps";
import { modelOf, partsOf, sizeTableNodes, swapTableNodes, tableElements, updateTable } from "../tableOps";
import { normalizeStyle as normalizeTableStyle, rectangular, resizeCol, setCell, tableFromCells, toMarkdown, type CellAlign, type TableModel, insertRows, insertCols, deleteRows, deleteCols, normalizeLookPatch, type CellLookPatch } from "../../../shared/table";
import { findFlow, flowFromStepBadges, flowSummary, normalizeFlows, upsertFlow, type Flow, type FlowStep } from "../../../shared/flows";
import { endFlow, flowGo, getFlowPlay, playFlow, withFlowExport } from "../flowPlay";
import { stepView } from "../../../shared/flows";
import { visibleElements } from "../elementPipeline";
import { normalizeSources } from "../../../shared/dataLink";
import { refreshAll, refreshSource, sourceStatus } from "../dataLinkSync";
import { formatLength, isScaleUnit, SCALE_UNITS, scaleFrom } from "../../../shared/scale";
import { getJumps, getLayers, getScale, setScale } from "../drawingMeta";
import { dimensionFields, syncDimensions } from "../dimensionOps";
import { REPLACE_SHAPES, replaceUnits, type ReplaceWith } from "../replaceShape";
import { isSelectType, SELECT_TYPES, selectWhere, type SelectType } from "../../../shared/selectWhere";
import { SIZE_DIMENSIONS, type SizeDimension } from "../../../shared/arrange";
import { sameSizeUpdates, selectInApp } from "../selectOps";
import { detachedLabels, type GuardEl } from "../../../shared/labelGuard";
import { customFonts, ensureFontNamesLoaded, ensureFontsLoaded, fontIdByName, fontStatus } from "../fontRegistry";
import { lookFontNames } from "../../../shared/diagramLook";
import { badgeFixes } from "../../../shared/stepBadges";
import { CaptureUpdateAction, convertToExcalidrawElements, newElementWith, restoreElements } from "@excalidraw/excalidraw";
import { ALGORITHMS, normalizeSpec, uniquifySpec, type DiagramSpec } from "../../../shared/diagram";
import { isFlowchart, parseMermaidFlowchart } from "../../../shared/mermaid";
import { PALETTES, requireColor, resolveColor } from "../../../shared/palettes";
import { applyProperties } from "../../../shared/properties";
import { isLookPart, normalizeLookParts } from "../../../shared/styleCopy";
import { paintLook, pickUpLook } from "../styleBrushOps";
import { INVENTORY_COLUMNS, inventoryEntries } from "../../../shared/inventory";
import { extractGraph, type SceneEl } from "../../../shared/sceneGraph";
import { fontIdOf, normalizeStyle, type StyleSpec } from "../../../shared/styles";
import { allPresets, allThemes, deletePreset, deleteTheme, findPreset, findTheme, savePreset, saveTheme, stylesReady } from "../styleStore";
import { applyThemeToScene, styleElements } from "./styles";
import { isLintRule, LINT_RULES } from "../../../shared/lint";
import { applyLintFixes, lintDrawing } from "../lintOps";
import type { ExcalidrawElement, ExcalidrawImageElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFileData, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { isPagedFormat, type AgentCommand } from "../../../shared/agent";
import { PDF_PAGE_SIZES } from "../../../shared/pdfLayout";
import { center, placeBeside, type Box, type Side } from "../../../shared/geometry";
import type { LibraryItem } from "../../../shared/library";
import type { OpenedFile } from "../../../shared/types";
import {
  DEFAULT_EXPORT_OPTIONS,
  EXPORT_FORMATS,
  exportElements,
  findFrame,
  renderExport,
  renderFrameExports,
  type ExportFormat,
  type ExportOptions,
} from "../exportImage";
import { isRecolorableIcon, isSketchableIcon, recoloredIcon, restyledIcon } from "../library/iconColor";
import { type IconSketch, normalizeIconSketch } from "../../../shared/iconSketch";
import { colorOfElement } from "../library/pickColor";
import { cloneForInsert, loadStencil } from "../library/stencilContent";
import { ALIGN_EDGES, alignMoves, distributeMoves, isAlignEdge, type UnitMove } from "../../../shared/arrange";
import { isPinned, withPin } from "../../../shared/pin";
import { titleRuleWidths } from "../../../shared/titleRule";
import { heldInScene, pinChanges, pinUnits } from "../pinOps";
import { autoLayout, tidyDrawing, buildDiagram, buildLegend, defaultRouting, diagramsIn, loadIconImage, makeIconNode } from "./diagram";
import { DIAGRAM_TYPES, isDiagramType, TYPE_PRESETS } from "../../../shared/diagramTypes";
import { trueColorFile } from "../library/trueColor";
import { parseDrawing, prepareSerialize, serializeScene } from "../scene";
import { describeSnapshotTime } from "../../../shared/snapshots";
import { endLabelFixes } from "../../../shared/endLabels";
import { computeTrace, endTrace, getTrace, startTrace, traceSummary, withTraceInExport, type TraceRequest } from "../traceOps";
import { diffSummary } from "../../../shared/sceneDiff";
import { currentVersion, diffVersions, elementName, type Version } from "../historyRender";
import {
  applyUpdates,
  bindTarget,
  boundsOf,
  boundTextOf,
  boxOf,
  iconImageOf,
  isIconNode,
  isZone,
  zoneOf,
  buildElements,
  deleteElements,
  describe,
  listable,
  parseRouting,
  randomId,
  withGroupsAndLabels,
  rerouteAround,
  reroute,
  type El,
  type ElMap,
  isLinear,
} from "./sceneOps";

type Params = Record<string, unknown>;

export interface AgentTabInfo {
  id: string;
  title: string;
  filePath: string | null;
  dirty: boolean;
}

/** What the executor needs from the app (App.tsx). */
export interface AgentHost {
  tabs(): AgentTabInfo[];
  activeId(): string;
  api(tabId: string): ExcalidrawImperativeAPI | undefined;
  activate(tabId: string): void;
  newDrawing(title?: string): string;
  openFiles(files: OpenedFile[]): Promise<void>;
  /** Save a tab, to `path` if given (else its current file). Resolves to the saved path. */
  save(tabId: string, path?: string): Promise<string>;
  markStencilUsed(id: string): void;
  /** What a stencil inserted now looks like by default (Settings.iconStyle); null = original. */
  insertSketch(): IconSketch | null;
  /** Caption font for an inserted icon (Settings.captionFont): `current` = the drawing's font. */
  captionFont(sketched: boolean, current: number): number;
  /** Drafts (item 31): the drawing tab and draft a draft tab edits, or null for a drawing tab. */
  draftOf(tabId: string): { parent: string; id: string } | null;
  /** Open draft `ref` of the drawing (or a new one named `name`) in its own tab. */
  openDraft(parentTab: string, ref?: string, name?: string): { tabId: string; draftId: string };
  applyDraft(parentTab: string, draftId: string, resolve: Record<string, Resolution>, prefer: Resolution): Promise<{ touched: string[]; removed: string[]; name: string; version: string | null }>;
  discardDraft(parentTab: string, draftId: string): void;
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const PLACE_GAP = 80;

function fail(message: string): never {
  throw new Error(message);
}

function strArray(v: unknown, name: string): string[] {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new Error(`${name} must be an array of ids`);
  return v as string[];
}

function objArray(v: unknown, name: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`${name} must be an array`);
  return v;
}

function liveMap(api: ExcalidrawImperativeAPI): ElMap {
  return new Map(api.getSceneElements().map((e) => [e.id, e]));
}

/**
 * Apply changed + added elements as one undoable scene update. Added elements go on top, or just
 * below `beforeId` (zones go behind their contents).
 */
function commit(api: ExcalidrawImperativeAPI, changed: readonly El[], added: readonly El[] = [], beforeId?: string): void {
  if (!changed.length && !added.length) return;
  const byId = new Map(changed.map((e) => [e.id, e]));
  const current = api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e);
  const at = beforeId ? current.findIndex((e) => e.id === beforeId) : -1;
  // Excalidraw orders by fractional index; dropping the index of moved/new elements makes it
  // re-derive them from the array order.
  const placed = at >= 0 ? [...current.slice(0, at), ...added.map((e) => ({ ...e, index: null }) as El), ...current.slice(at)] : [...current, ...added];
  api.updateScene({ elements: fitTitleRules(keepBadgesOnArrows(keepLabelsOnArrows(placed, [...changed, ...added]), [...changed, ...added])), captureUpdate: CaptureUpdateAction.IMMEDIATELY });
}

/** A built diagram's title hairline spans the diagram again after nodes moved (shared/titleRule.ts). */
function fitTitleRules(elements: El[]): El[] {
  const widths = titleRuleWidths(elements as never);
  if (!widths.size) return elements;
  return elements.map((e) => {
    const w = widths.get(e.id);
    return w === undefined ? e : (newElementWith(e, { width: w, points: [[0, 0], [w, 0]] } as never) as El);
  });
}

/** get_scene / get_selection: `instanceOf` on component instance members (item 19). */
function withInstanceOf(api: ExcalidrawImperativeAPI, el: El, o: Record<string, unknown>): Record<string, unknown> {
  const ref = instanceRef(el as unknown as CompEl);
  if (!ref) return o;
  const def = findComponent(getComponents(api), ref.component);
  const page = el.customData?.[MASTER_OF_KEY];
  if (typeof page === "string") o = { ...o, masterOf: page };
  return { ...o, instanceOf: { component: def?.name ?? ref.component, id: ref.component, version: def?.version ?? ref.version, ...(ref.overrides ? { overrides: Object.keys(ref.overrides) } : {}) } };
}

/**
 * build_diagram nodes with `component` (item 19): the node built as a plain box is swapped for a
 * linked instance whose main member takes the node's id (arrows stay bound), with the node's label
 * and data as the instance's own; arrows to it are routed again.
 */
function swapComponentNodes(api: ExcalidrawImperativeAPI, added: El[], spec: DiagramSpec): El[] {
  const want = spec.nodes.filter((n) => n.component);
  if (!want.length) return added;
  const defs = getComponents(api);
  let out = [...added];
  const swapped = new Set<string>();
  for (const n of want) {
    const def = findComponent(defs, n.component!);
    const node = out.find((e) => e.id === n.id);
    if (!def || !node) continue;
    const label = out.find((e) => e.type === "text" && (e as El & { containerId?: string | null }).containerId === n.id);
    const b = elementBounds(def.elements);
    const scale = Math.min(node.width / (b.width || 1), node.height / (b.height || 1)) || 1;
    const at = { x: node.x + (node.width - b.width * scale) / 2, y: node.y + (node.height - b.height * scale) / 2 };
    const props = n.data ? Object.fromEntries(Object.entries(n.data).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])) : undefined;
    const main = mainKey(def);
    const keep = Object.fromEntries(Object.entries(node.customData ?? {}).filter(([k]) => k === "mydrawDiagram" || k === "mydrawZoneId" || k === "mydrawDiagramSpec"));
    const els = instanceElements(def, at, { scale, label: n.label, properties: props, ids: { [main]: n.id } }).map((e) => {
      const base = { ...e, frameId: node.frameId, customData: { ...e.customData, ...(e.id === n.id ? keep : Object.fromEntries(Object.entries(keep).filter(([k]) => k !== "mydrawDiagramSpec"))) } } as El;
      if (e.id !== n.id) return base;
      const arrows = (node.boundElements ?? []).filter((x) => x.type === "arrow");
      return { ...base, boundElements: [...(e.boundElements ?? []), ...arrows] } as El;
    });
    out = [...out.filter((e) => e.id !== n.id && e.id !== label?.id), ...els];
    swapped.add(n.id);
  }
  if (!swapped.size) return out;
  const map: ElMap = new Map(out.map((e) => [e.id, e]));
  for (const a of out) {
    const x = a as El & { startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null };
    if (a.type !== "arrow" || !(swapped.has(x.startBinding?.elementId ?? "") || swapped.has(x.endBinding?.elementId ?? ""))) continue;
    for (const r of reroute(map.get(a.id)!, map)) map.set(r.id, r);
  }
  return out.map((e) => map.get(e.id) ?? e);
}

/** Numbered step badges follow the arrows this change touched (shared/stepBadges.ts). */
function keepBadgesOnArrows(elements: El[], touched: readonly El[]): El[] {
  const arrowIds = new Set(touched.filter((e) => e.type === "arrow" || e.type === "line").map((e) => e.id));
  if (!arrowIds.size) return elements;
  // Step badges and end labels (item 25, shared/endLabels.ts) are separate elements that sit on / beside their arrow.
  const fixes = new Map([...badgeFixes(elements as never, arrowIds), ...endLabelFixes(elements as never, arrowIds)]);
  if (!fixes.size) return elements;
  return elements.map((e) => (fixes.has(e.id) ? newElementWith(e, fixes.get(e.id)! as never) : e));
}

/**
 * A rebuild keeps pinned nodes and zones where they were: each is moved (with its group, label and,
 * for a zone, its contents) so its top-left is where the old one's was; arrows follow. Outer zones
 * first, so a pinned node inside a pinned zone ends where it was too.
 */
function keepPinnedPlaces(built: El[], oldPinned: ReadonlyMap<string, El>, st: AppState): El[] {
  let els = built;
  const depth = (id: string) => {
    let d = 0;
    const seen = new Set<string>();
    const byId = new Map(els.map((e) => [e.id, e]));
    for (let z = zoneOf(byId.get(id)!); z && !seen.has(z); z = byId.get(z) ? zoneOf(byId.get(z)!) : null) {
      seen.add(z);
      d++;
    }
    return d;
  };
  const order = [...oldPinned.keys()].filter((id) => els.some((e) => e.id === id)).sort((a, b) => Number(isZone(els.find((e) => e.id === b))) - Number(isZone(els.find((e) => e.id === a))) || depth(a) - depth(b));
  for (const id of order) {
    const now = els.find((e) => e.id === id)!;
    const was = oldPinned.get(id)!;
    const dx = was.x - now.x;
    const dy = was.y - now.y;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    const members = withGroupsAndLabels([id], els).filter((e) => !(e.type === "text" && (e as El & { containerId?: string | null }).containerId));
    const r = applyUpdates(members.map((e) => ({ id: e.id, dx, dy })), els, st);
    const byId = new Map([...r.changed, ...r.added].map((e) => [e.id, e]));
    els = els.map((e) => byId.get(e.id) ?? e);
  }
  return els;
}

/** Grow each zone (and move its title) so every member fits inside with some room. */
function fitZonesToContents(els: El[]): El[] {
  const PAD = 24;
  let out = els;
  // Inner zones first, so outer ones fit the grown inner ones.
  const zones = out.filter(isZone);
  const byId = new Map(zones.map((z) => [z.id, z]));
  const depth = (z: El) => {
    let d = 0;
    for (let p = zoneOf(z); p && byId.has(p) && d < 20; p = zoneOf(byId.get(p)!)) d++;
    return d;
  };
  for (const z0 of [...zones].sort((a, b) => depth(b) - depth(a))) {
    const z = out.find((e) => e.id === z0.id)!;
    const members = out.filter((e) => !e.isDeleted && e.id !== z.id && zoneOf(e) === z.id);
    if (!members.length) continue;
    const box = boundsOf(withGroupsAndLabels(members.map((m) => m.id), out).filter((e) => e.id !== z.id && !e.customData?.mydrawZoneTitle));
    const title = out.find((e) => e.customData?.mydrawZoneTitle === z.id);
    const top = (title ? title.height + 16 : 0) + PAD;
    const x1 = Math.min(z.x, box.x - PAD);
    const y1 = Math.min(z.y, box.y - top);
    const x2 = Math.max(z.x + z.width, box.x + box.width + PAD);
    const y2 = Math.max(z.y + z.height, box.y + box.height + PAD);
    if (x1 === z.x && y1 === z.y && x2 === z.x + z.width && y2 === z.y + z.height) continue;
    const dx = x1 - z.x;
    const dy = y1 - z.y;
    out = out.map((e) => (e.id === z.id ? newElementWith(e, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }) : title && e.id === title.id ? newElementWith(e, { x: e.x + dx, y: e.y + dy }) : e));
  }
  return out;
}

/**
 * Swap a diagram for its rebuild in one undo step, at the old diagram's place in the stacking order:
 * elements whose id the rebuild uses again are replaced (version bumped), the rest are deleted.
 */
function commitReplace(api: ExcalidrawImperativeAPI, old: readonly El[], built: readonly El[]): void {
  const oldById = new Map(old.map((e) => [e.id, e]));
  const builtIds = new Set(built.map((e) => e.id));
  const current = api.getSceneElementsIncludingDeleted();
  const at = current.findIndex((e) => oldById.has(e.id));
  const before = current.slice(0, Math.max(0, at)).filter((e) => !oldById.has(e.id) && !builtIds.has(e.id));
  const after = current.slice(Math.max(0, at)).filter((e) => !oldById.has(e.id) && !builtIds.has(e.id));
  const removed = old.filter((e) => !builtIds.has(e.id)).map((e) => newElementWith(e, { isDeleted: true }));
  const fresh = built.map((e) => {
    const was = oldById.get(e.id) ?? current.find((c) => c.id === e.id);
    return { ...e, index: null, ...(was ? { version: was.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) } : {}) } as El;
  });
  const elements = [...before, ...removed.map((e) => ({ ...e, index: null }) as El), ...fresh, ...after];
  api.updateScene({ elements: keepBadgesOnArrows(keepLabelsOnArrows(elements, fresh), fresh), captureUpdate: CaptureUpdateAction.IMMEDIATELY });
}

/**
 * Safety net: an arrow label that ends up far from its arrow (whatever put it there) is put back at
 * the arrow's label point (shared/labelGuard.ts). Only the arrows this change touched are checked.
 */
function keepLabelsOnArrows(elements: El[], touched: readonly El[]): El[] {
  const arrowIds = new Set(touched.filter((e) => e.type === "arrow").map((e) => e.id));
  if (!arrowIds.size) return elements;
  const fixes = detachedLabels(elements as unknown as GuardEl[], arrowIds);
  if (!fixes.size) return elements;
  console.warn(`[mydraw] put ${fixes.size} detached arrow label(s) back on their arrows`);
  return elements.map((e) => (fixes.has(e.id) ? newElementWith(e, fixes.get(e.id)! as never) : e));
}

/** Elements whose box crosses the border of a zone or frame (rather than sitting inside or outside it). */
function crossesBorder(box: Box, scene: readonly El[]): boolean {
  return scene.some((z) => {
    if (z.isDeleted || !(isZone(z) || z.type === "frame" || z.type === "magicframe")) return false;
    const inX = box.x < z.x + z.width && box.x + box.width > z.x;
    const inY = box.y < z.y + z.height && box.y + box.height > z.y;
    if (!inX || !inY) return false;
    const inside = box.x >= z.x && box.y >= z.y && box.x + box.width <= z.x + z.width && box.y + box.height <= z.y + z.height;
    return !inside;
  });
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export function createAgentExecutor(host: AgentHost, reply: (r: { id: number; ok: boolean; result?: unknown; error?: string }) => void) {
  let chain: Promise<void> = Promise.resolve();

  function resolveTab(d: unknown): string {
    if (d === undefined || d === null || d === "") {
      const id = host.activeId();
      if (!id) throw new Error("no drawing is open");
      return id;
    }
    const s = String(d);
    const tabs = host.tabs();
    const t =
      tabs.find((x) => x.id === s) ??
      tabs.find((x) => x.filePath === s) ??
      tabs.find((x) => x.title.toLowerCase() === s.toLowerCase());
    if (!t) throw new Error(`no open drawing "${s}" (see list_drawings)`);
    return t.id;
  }

  /** The tab's Excalidraw API once its scene has loaded. */
  async function apiFor(tabId: string): Promise<ExcalidrawImperativeAPI> {
    const start = Date.now();
    for (;;) {
      const api = host.api(tabId);
      if (api && !api.getAppState().isLoading) return api;
      if (Date.now() - start > 15000) throw new Error("drawing did not finish loading");
      await sleep(50);
    }
  }

  async function target(p: Params): Promise<{ tabId: string; api: ExcalidrawImperativeAPI }> {
    const tabId = resolveTab(p.drawing);
    return { tabId, api: await apiFor(tabId) };
  }

  /** The draft a call is about: `drawing` = a draft tab, or the drawing + `draft` (id or name; the only one when omitted). */
  async function draftRef(p: Params) {
    const tabId = resolveTab(p.drawing);
    const own = host.draftOf(tabId);
    const parentTab = own?.parent ?? tabId;
    const parent = await apiFor(parentTab);
    let draft = own ? findDraft(parent, own.id) : undefined;
    if (!own) {
      const list = getDrafts(parent);
      if (typeof p.draft === "string" && p.draft) draft = findDraft(parent, p.draft);
      else if (list.length === 1) draft = list[0];
      else if (!list.length) throw new Error("this drawing has no drafts (create_draft makes one)");
      else throw new Error(`name the draft: ${list.map((d) => `"${d.name}" (${d.id})`).join(", ")}`);
    }
    if (!draft) throw new Error(`no draft "${String(p.draft ?? "")}" in this drawing`);
    // The draft tab's latest edits first.
    const tab = draftTabOf(parentTab, draft.id);
    const tabApi = tab ? host.api(tab) : undefined;
    if (tab && tabApi) storeDraft(tab, parent, tabApi);
    return { parentTab, parent, draft: findDraft(parent, draft.id) ?? draft, tabId: tab, tabApi };
  }

  /** get_scene: a draft tab says which drawing and draft it is; a drawing lists its drafts. */
  function draftSceneInfo(tabId: string, api: ExcalidrawImperativeAPI): Record<string, unknown> {
    const own = host.draftOf(tabId);
    if (own) {
      const parent = host.api(own.parent);
      const d = parent ? findDraft(parent, own.id) : undefined;
      const s = draftSession(tabId);
      return { draft: { id: own.id, name: d?.name ?? null, of: own.parent, base: s ? sceneFingerprint(s.base as never) : null, ...(parent ? { changes: diffSummary(sessionDiff(parent, api)) } : {}) } };
    }
    const list = getDrafts(api);
    return list.length ? { drafts: list.map((d) => ({ id: d.id, name: d.name, changes: draftSummary(d), ...(draftTabOf(tabId, d.id) ? { tab: draftTabOf(tabId, d.id) } : {}) })) } : {};
  }

  function tabSummary(tabId: string) {
    const t = host.tabs().find((x) => x.id === tabId)!;
    const api = host.api(tabId);
    const draft = host.draftOf(tabId);
    return {
      ...(draft ? { draftOf: draft.parent } : {}),
      id: t.id,
      title: t.title,
      path: t.filePath,
      dirty: t.dirty,
      active: t.id === host.activeId(),
      elements: api ? listable(api.getSceneElements()).length : null,
    };
  }

  async function clickHistory(tabId: string, which: "undo" | "redo", steps: number): Promise<number> {
    let done = 0;
    for (let i = 0; i < steps; i++) {
      const btn = document.querySelector<HTMLButtonElement>(`[data-md-tab="${tabId}"] [data-testid="button-${which}"]`);
      if (!btn || btn.disabled || btn.getAttribute("aria-disabled") === "true") break;
      btn.click();
      done++;
      await sleep(0);
    }
    return done;
  }

  // ---------- stencils ----------

  /** Where to put content (`box`, anchored on `anchor`) for place_stencil's position options. */
  function placement(api: ExcalidrawImperativeAPI, p: Params, box: Box, anchor: Box): { dx: number; dy: number; frameId: string | null; zone: string | null } {
    const scene = api.getSceneElements();
    const map = liveMap(api);
    const side = (["right_of", "left_of", "above", "below"] as Side[]).find((s) => typeof p[s] === "string");
    if (side) {
      const refId = p[side] as string;
      const ref = map.get(refId);
      if (!ref) throw new Error(`no element with id "${refId}"`);
      const node = bindTarget(ref, map);
      const refBox = boundsOf(withGroupsAndLabels([refId], scene).filter((e) => !isZone(e) || e.id === refId));
      const refAnchor = isIconNode(node) ? boxOf(iconImageOf(node, map) ?? node) : boxOf(ref);
      const gap = typeof p.gap === "number" ? p.gap : PLACE_GAP;
      return { ...placeBeside(box, anchor, refBox, refAnchor, side, gap), frameId: ref.frameId, zone: zoneOf(node) };
    }
    if (typeof p.inside === "string") {
      const z = map.get(p.inside);
      if (!z || !(z.type === "frame" || z.type === "magicframe" || isZone(z))) throw new Error(`"${p.inside}" is not a frame or zone`);
      const c = center(boxOf(z));
      const a = center(anchor);
      return {
        dx: (typeof p.x === "number" ? p.x : c.x) - a.x,
        dy: (typeof p.y === "number" ? p.y : c.y) - a.y,
        frameId: isZone(z) ? z.frameId : z.id,
        zone: isZone(z) ? z.id : null,
      };
    }
    if (typeof p.x === "number" && typeof p.y === "number") {
      const a = center(anchor);
      return { dx: p.x - a.x, dy: p.y - a.y, frameId: null, zone: null };
    }
    if (scene.length) {
      // Default: to the right of everything, top-aligned.
      const all = boundsOf(scene);
      return { dx: all.x + all.width + PLACE_GAP - box.x, dy: all.y - box.y, frameId: null, zone: null };
    }
    return { dx: -box.x, dy: -box.y, frameId: null, zone: null };
  }

  async function placeStencil(api: ExcalidrawImperativeAPI, p: Params) {
    const item = p.item as LibraryItem;
    const st = api.getAppState();
    const opts = { fontFamily: st.currentItemFontFamily as number, strokeColor: st.currentItemStrokeColor };
    const isIcon = item.kind === "svg" || item.kind === "png";

    if (isIcon) {
      // Icon + caption as one icon node (arrows bind to the node, clear of the caption).
      const sketch = p.iconStyle !== undefined ? normalizeIconSketch(p.iconStyle) : host.insertSketch();
      const { image, files } = await loadIconImage(item, {
        ...opts,
        size: typeof p.size === "number" && p.size > 0 ? p.size : undefined,
        color: typeof p.color === "string" ? p.color : undefined,
        sketch,
      });
      // The caption's font follows the icon (hand font under a hand-drawn icon), unless given.
      opts.fontFamily = host.captionFont(!!sketch, opts.fontFamily);
      const caption = p.label === false || p.label === "" ? null : typeof p.label === "string" ? p.label : item.name;
      const build = (x: number, y: number, mask: string | null, zone: string | null) =>
        makeIconNode({
          image,
          caption,
          fontSize: typeof p.fontSize === "number" ? p.fontSize : undefined,
          ...opts,
          x,
          y,
          mask,
          customData: zone ? { mydrawZoneId: zone } : undefined,
          stencil: { id: item.id, name: item.name },
        });
      let els = build(0, 0, null, null);
      const at = placement(api, p, boundsOf(els), boxOf(els[1]));
      const box = { ...boundsOf(els), x: els[0].x + at.dx, y: els[0].y + at.dy };
      // On a zone border, a fill in the canvas color keeps the border line out of icon and caption.
      const mask = p.mask === false ? null : p.mask === true || crossesBorder(box, api.getSceneElements()) ? st.viewBackgroundColor : null;
      els = build(box.x, box.y, mask, at.zone).map((e) => ({ ...e, frameId: at.frameId }) as El);
      commit(api, [], els);
      api.addFiles(files);
      host.markStencilUsed(item.id);
      return {
        node: els[0].id,
        icon: els[1].id,
        label: els[2]?.id ?? null,
        ids: els.map((e) => e.id),
        groupId: els[0].groupIds[0],
        bounds: boundsOf(els),
        masked: !!mask,
        hint: `connect arrows to the node id "${els[0].id}"`,
      };
    }

    // Saved shape groups and Excalidraw library items: their elements, as saved.
    const content = await loadStencil(item, { ...opts, label: false });
    const elements = cloneForInsert(content.elements);
    if (!elements.length) throw new Error(`stencil "${item.name}" is empty`);
    if (typeof p.color === "string" || typeof p.size === "number") throw new Error("color and size apply to icons (SVG/PNG stencils) only");
    const files = new Map<string, BinaryFileData>(content.files.map((f) => [f.id, trueColorFile(f)]));
    const box = boundsOf(elements);
    const at = placement(api, p, box, box);
    const placed = elements.map((e) => ({ ...e, x: e.x + at.dx, y: e.y + at.dy, frameId: at.frameId ?? e.frameId }) as El);
    commit(api, [], placed);
    if (files.size) api.addFiles([...files.values()]);
    host.markStencilUsed(item.id);
    return {
      ids: placed.map((e) => e.id),
      node: null,
      icon: null,
      label: null,
      groupId: placed[0].groupIds.at(-1) ?? null,
      bounds: boundsOf(placed),
    };
  }

  function stencilContent(api: ExcalidrawImperativeAPI, p: Params) {
    let elements: El[];
    if (Array.isArray(p.ids)) {
      elements = withGroupsAndLabels(strArray(p.ids, "ids"), api.getSceneElements());
    } else {
      const sel = api.getAppState().selectedElementIds;
      const map = liveMap(api);
      const ids = api.getSceneElements().filter((e) => sel[e.id]).map((e) => e.id);
      elements = ids.length ? withGroupsAndLabels(ids, [...map.values()]) : [];
    }
    const files = api.getFiles();
    const used: Record<string, unknown> = {};
    for (const el of elements) if (el.type === "image" && el.fileId && files[el.fileId]) used[el.fileId] = files[el.fileId];
    return { elements: JSON.parse(JSON.stringify(elements)), files: used };
  }

  async function recolor(api: ExcalidrawImperativeAPI, p: Params) {
    const ids = strArray(p.ids, "ids");
    const color = p.color === null ? null : resolveColor(String(p.color ?? "")) ?? "";
    if (color !== null && !HEX.test(color)) {
      throw new Error("color must be a hex color like #ff9900 or a palette name (blue-600, aws.orange), or null for the original icon colors");
    }
    const map = liveMap(api);
    const files = api.getFiles();
    const changed: El[] = [];
    const newFiles: BinaryFileData[] = [];
    let icons = 0;
    let shapes = 0;
    for (const id of ids) {
      let el = map.get(id);
      if (!el) throw new Error(`no element with id "${id}"`);
      // An icon node is recolored through its image.
      if (isIconNode(el)) el = iconImageOf(el, map) ?? el;
      if (el.type === "image" && !isRecolorableIcon(el, files)) {
        throw new Error(`"${id}" is a raster image; only SVG icons can be recolored`);
      }
      if (isRecolorableIcon(el, files)) {
        const r = await recoloredIcon(el, files[el.fileId!], color);
        changed.push(r.element);
        if (r.file) newFiles.push(r.file);
        icons++;
      } else {
        if (color === null) throw new Error(`"${id}" is a ${el.type}; color null only restores icons`);
        const patch: Record<string, string> = { strokeColor: color };
        if (p.fill === true && el.type !== "text" && el.type !== "arrow" && el.type !== "line") patch.backgroundColor = color;
        changed.push(newElementWith(el, patch));
        const text = boundTextOf(el, map);
        if (text && p.text !== false && el.type !== "text") changed.push(newElementWith(text, { strokeColor: color }));
        shapes++;
      }
    }
    commit(api, changed);
    if (newFiles.length) api.addFiles(newFiles);
    return { icons, shapes };
  }

  // ---------- dispatch ----------

  /**
   * Font names and ids a command may measure text in: every look's fonts, any `fontFamily` in the
   * parameters, and the active drawing's current font. Text is measured when it is built, and a font
   * that has not loaded yet is measured with a fallback (the text box ends up too narrow).
   */
  function commandFonts(p: unknown): { names: string[]; ids: number[] } {
    const names = lookFontNames();
    const ids: number[] = [];
    const walk = (v: unknown, depth: number): void => {
      if (depth > 6 || !v || typeof v !== "object") return;
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (k === "fontFamily" && typeof x === "string") names.push(x);
        else if (k === "typography" && x && typeof x === "object") names.push(...Object.values(x as Record<string, unknown>).filter((f): f is string => typeof f === "string"));
        else if (k === "fontFamily" && typeof x === "number") ids.push(x);
        else walk(x, depth + 1);
      }
    };
    walk(p, 0);
    const current = host.api(host.activeId())?.getAppState().currentItemFontFamily;
    if (typeof current === "number") ids.push(current);
    return { names, ids };
  }

  async function exec(method: string, p: Params): Promise<unknown> {
    const fonts = commandFonts(p);
    await Promise.all([ensureFontNamesLoaded(fonts.names), ensureFontsLoaded(fonts.ids)]);
    switch (method) {
      case "list_drawings":
        return host.tabs().map((t) => tabSummary(t.id));

      case "new_drawing": {
        const id = host.newDrawing(typeof p.title === "string" && p.title.trim() ? p.title.trim() : undefined);
        await apiFor(id);
        return tabSummary(id);
      }

      case "open_files": {
        const files = p.files as OpenedFile[];
        const tabsBefore = host.tabs().length;
        await host.openFiles(files);
        // A draw.io file becomes a new unsaved tab (no file path): it is the active one.
        const imported = /\.drawio$/i.test(files[0]?.path ?? "");
        const t = host.tabs().find((x) => (imported ? x.id === host.activeId() : x.filePath === files[0]?.path));
        if (!t || (imported && host.tabs().length === tabsBefore)) throw new Error(imported ? "could not import the draw.io file (the app shows the reason)" : "could not open the drawing");
        await apiFor(t.id);
        return tabSummary(t.id);
      }

      case "activate_drawing": {
        const id = resolveTab(p.drawing);
        host.activate(id);
        return tabSummary(id);
      }

      case "save": {
        const { tabId } = await target(p);
        const path = await host.save(tabId, typeof p.path === "string" ? p.path : undefined);
        return { path };
      }

      case "render_export": {
        const { api, tabId } = await target(p);
        const format = String(p.format);
        // Stencil badges drawn just now (a build) may still be loading.
        await badgeStencilsSettled();
        if (format === "excalidraw") {
          if (p.ids !== undefined || (p.scope !== undefined && p.scope !== "all")) {
            throw new Error("excalidraw export always writes the whole drawing; use save_as_stencil for a part of it");
          }
          await prepareSerialize(api);
          return { data: serializeScene(api) };
        }
        if (!EXPORT_FORMATS.includes(format as ExportFormat)) throw new Error(`unknown export format "${format}"`);
        const ids = Array.isArray(p.ids)
          ? new Set(withGroupsAndLabels(strArray(p.ids, "ids"), api.getSceneElements()).map((e) => e.id))
          : undefined;
        const scope = (["all", "selection", "frame", "frames"] as const).find((s) => s === p.scope) ?? "all";
        if (p.scope !== undefined && scope !== p.scope) throw new Error("scope must be all, selection, frame or frames");
        if (ids && (scope === "frame" || scope === "frames")) throw new Error("ids cannot be combined with scope frame/frames");
        let frameId: string | undefined;
        if (scope === "frame") {
          if (typeof p.frame !== "string" || !p.frame.trim()) throw new Error('scope "frame" needs `frame` (a frame name or id)');
          frameId = findFrame(api, p.frame).id;
        }
        const opts: ExportOptions = {
          ...DEFAULT_EXPORT_OPTIONS,
          format: format as ExportFormat,
          scope,
          frameId,
          scale: Math.min(Math.max(Math.round(Number(p.scale) || 2), 1), 4) as 1 | 2 | 3 | 4,
          padding: typeof p.padding === "number" ? Math.min(Math.max(p.padding, 0), 500) : DEFAULT_EXPORT_OPTIONS.padding,
          background: p.background !== false,
          darkMode: p.darkMode === true,
          quality: typeof p.quality === "number" ? Math.min(Math.max(p.quality, 0.1), 1) : DEFAULT_EXPORT_OPTIONS.quality,
          embedScene: p.embedScene === true,
          pageSize: p.pageSize === undefined ? "fit" : (PDF_PAGE_SIZES.find((x) => x === p.pageSize) ?? fail("pageSize must be fit, a4 or letter")),
          actualSize: p.actualSize === true,
          slideSize: p.slideSize === undefined ? "16:9" : p.slideSize === "4:3" || p.slideSize === "16:9" ? p.slideSize : fail('slideSize must be "16:9" or "4:3"'),
          title: typeof p.title === "string" && p.title.trim() ? p.title : host.tabs().find((t) => t.id === tabId)?.title,
          master: p.master !== false,
          // Layers (item 22): visible (default), all, or layer names / ids.
          ...(p.layers === undefined || p.layers === "visible" ? {} : { layers: p.layers === "all" ? ("all" as const) : strArray(p.layers, "layers").map((r) => resolveLayer(api, r, false)) }),
        };
        if (format === "pdf" && opts.actualSize && opts.pageSize === "fit") throw new Error("actualSize needs pageSize a4 or letter");
        if (scope === "frames" && !isPagedFormat(format)) {
          const files = await renderFrameExports(api, opts);
          return { files };
        }
        if (!exportElements(api, scope, ids, frameId, opts.master).length) {
          throw new Error(scope === "selection" && !ids ? "nothing to export: nothing is selected" : "nothing to export: the drawing is empty");
        }
        if (p.trace === true && getTrace()?.tabId !== tabId) throw new Error("trace: no trace is shown on this drawing (call trace with show: true first)");
        const run = () => renderExport(api, opts, typeof p.maxSize === "number" ? p.maxSize : undefined, ids);
        const out = p.trace === true ? await withTraceInExport(run) : await run();
        return { data: out.data, pages: out.pages, warnings: out.warnings, ...(out.image !== undefined ? { image: out.image } : {}) };
      }

      case "get_inventory": {
        const { api } = await target(p);
        const graph = extractGraph(api.getSceneElements() as unknown as SceneEl[]);
        return { nodes: inventoryEntries(graph), columns: INVENTORY_COLUMNS };
      }

      case "set_properties": {
        const { api } = await target(p);
        const map = liveMap(api);
        const ids = Array.isArray(p.ids) ? strArray(p.ids, "ids") : [String(p.id ?? "")];
        if (!p.properties || typeof p.properties !== "object" || Array.isArray(p.properties)) throw new Error("properties must be an object like {ip: \"10.0.0.5\", role: \"core\"}; null or \"\" removes a property");
        const patch: Record<string, string | null> = {};
        for (const [k, v] of Object.entries(p.properties as Params)) {
          if (v !== null && typeof v !== "string" && typeof v !== "number") throw new Error(`property "${k}" must be text (or null to remove it)`);
          patch[k] = v === null ? null : String(v);
        }
        const owners = new Map<string, El>();
        for (const id of ids) {
          const el = map.get(id);
          if (!el) throw new Error(`no element with id "${id}"`);
          const owner = bindTarget(el, map);
          owners.set(owner.id, owner);
        }
        commit(api, [...owners.values()].map((el) => newElementWith(el, { customData: applyProperties(el.customData, patch) } as never)));
        return { updated: [...owners.keys()] };
      }

      case "get_scene": {
        const { tabId, api } = await target(p);
        const all = api.getSceneElements();
        const map = liveMap(api);
        const st = api.getAppState();
        let els = listable(all);
        if (Array.isArray(p.ids)) {
          const want = new Set(strArray(p.ids, "ids"));
          els = els.filter((e) => want.has(e.id));
        }
        if (typeof p.type === "string") els = els.filter((e) => e.type === p.type);
        return {
          drawing: tabSummary(tabId),
          background: st.viewBackgroundColor,
          ...(getScale(api) ? { scale: `${getScale(api)!.pxPerUnit} px = 1 ${getScale(api)!.unit}` } : {}),
          ...(getJumps(api) ? { jumps: getJumps(api) } : {}),
          ...(getFlows(api).length ? { flows: getFlows(api).map((f) => ({ id: f.id, name: f.name, steps: f.steps.length })) } : {}),
          ...(getComponents(api).length ? { components: getComponents(api).map((c) => ({ id: c.id, name: c.name, version: c.version })) } : {}),
          ...draftSceneInfo(tabId, api),
          ...(masterSummary(api) ? { master: masterSummary(api) } : {}),
          ...(getLayers(api).length > 1 || !isPlainLayers(getLayers(api)) ? { layers: layersSummary(api).map((l) => ({ id: l.id, name: l.name, ...(l.visible ? {} : { visible: false }), ...(l.locked ? { locked: true } : {}) })) } : {}),
          selected: Object.keys(st.selectedElementIds).filter((id) => st.selectedElementIds[id] && map.has(id)),
          bounds: all.length ? boundsOf(all) : null,
          elements: p.full === true ? JSON.parse(JSON.stringify(els)) : els.map((e) => withInstanceOf(api, e, isFoldHidden(api, e.id) ? { ...describe(e, map), hidden: "folded zone" } : describe(e, map))),
        };
      }

      // ---------- master page (item 21) ----------
      case "set_master": {
        const { api } = await target(p);
        if (p.frame !== undefined || p.show !== undefined) {
          if (typeof p.frame !== "string" || typeof p.show !== "boolean") throw new Error("frame and show go together: {frame: \"Page 2\", show: false}");
          setFrameMaster(api, findFrame(api, p.frame).id, p.show);
          if (p.ids === undefined && p.template === undefined && p.component === undefined && p.anchor === undefined && p.fields === undefined && p.enabled === undefined) return { master: masterSummary(api) };
        }
        const template = p.template === undefined ? undefined : (MASTER_TEMPLATES.find((t) => t === p.template) ?? fail("template must be simple, engineering or network"));
        const anchor = p.anchor && typeof p.anchor === "object" ? (p.anchor as Record<string, unknown>) : undefined;
        if (anchor?.corner !== undefined && !CORNERS.includes(anchor.corner as never)) throw new Error("anchor.corner must be tl, tr, bl or br");
        const fields = p.fields && typeof p.fields === "object" ? (p.fields as { title?: string; author?: string }) : undefined;
        setMaster(api, {
          ids: p.ids === undefined ? undefined : strArray(p.ids, "ids"),
          template,
          component: typeof p.component === "string" ? p.component : undefined,
          anchor: anchor as never,
          fields,
          enabled: typeof p.enabled === "boolean" ? p.enabled : undefined,
        });
        return { master: masterSummary(api), hint: "every frame shows it; change its look by editing one copy and calling update_component with its name" };
      }

      case "remove_master": {
        const { api } = await target(p);
        if (!masterSummary(api)) return { removed: 0, message: "there was no master page" };
        return { removed: removeMaster(api) };
      }

      // ---------- layers and tags (item 22) ----------
      case "list_layers": {
        const { api } = await target(p);
        const view = layerView(api);
        const scene = api.getSceneElements() as never;
        const counts = layerCounts(scene, view.layers);
        return {
          layers: [...view.layers].reverse().map((l) => ({ id: l.id, name: l.name, visible: l.visible, locked: l.locked, elements: counts[l.id] ?? 0, ...(l.id === view.active ? { active: true } : {}) })),
          order: "top first (later layers are drawn over earlier ones)",
          tags: allTags(scene),
          ...(view.tagFilter.length ? { tagFilter: view.tagFilter } : {}),
        };
      }
      case "set_layer": {
        const { api } = await target(p);
        if (p.tagFilter !== undefined) {
          setTagFilter(api, p.tagFilter === null ? [] : normalizeTags(p.tagFilter));
          if (p.layer === undefined) return { tagFilter: layerView(api).tagFilter };
        }
        if (typeof p.layer !== "string" || !p.layer.trim()) throw new Error("layer (a name or id) is required");
        const exists = !!findLayer(getLayers(api), p.layer);
        if (p.delete === true) {
          if (!exists) throw new Error(`no layer "${p.layer}" (see list_layers)`);
          return { deleted: p.layer, moved: deleteLayer(api, p.layer) };
        }
        const id = exists ? resolveLayer(api, p.layer, false) : addLayer(api, p.layer.trim()).id;
        if (!exists && p.active !== true) setActiveLayer(api, layerView(api).active === id ? DEFAULT_LAYER_ID : layerView(api).active);
        const patch: { name?: string; visible?: boolean; locked?: boolean } = {};
        if (typeof p.name === "string") patch.name = p.name;
        if (typeof p.visible === "boolean") patch.visible = p.visible;
        if (typeof p.locked === "boolean") patch.locked = p.locked;
        if (Object.keys(patch).length) patchLayer(api, id, patch);
        if (typeof p.index === "number") reorderLayer(api, id, Math.max(0, getLayers(api).length - 1 - Math.round(p.index)));
        let moved: number | undefined;
        if (Array.isArray(p.ids)) moved = moveToLayer(api, id, strArray(p.ids, "ids"));
        if (p.active === true) setActiveLayer(api, id);
        const l = findLayer(getLayers(api), id)!;
        return { layer: { id: l.id, name: l.name, visible: l.visible, locked: l.locked }, ...(exists ? {} : { created: true }), ...(moved !== undefined ? { moved } : {}), active: layerView(api).active === id, note: "layer changes are saved with the drawing but are not undo steps" };
      }

      // ---------- components (item 19) ----------
      case "list_components": {
        const { api } = await target(p);
        const scene = api.getSceneElements() as unknown as CompEl[];
        return { components: getComponents(api).map((c) => componentSummary(c, scene)) };
      }

      case "create_component": {
        const { api } = await target(p);
        const name = String(p.name ?? "").trim();
        if (!name) throw new Error("name is required");
        const { def, members } = createComponent(api, strArray(p.ids, "ids"), name);
        const main = members.find((m) => instanceRef(m as unknown as CompEl)?.key === mainKey(def));
        return { component: componentSummary(def, api.getSceneElements() as unknown as CompEl[]), ids: members.map((m) => m.id), node: main?.id ?? null, hint: `place copies with place_component {name: "${def.name}"}; edit one and call update_component to change them all` };
      }

      case "place_component": {
        const { api } = await target(p);
        const def = findComponent(getComponents(api), String(p.name ?? ""));
        if (!def) throw new Error(`no component "${String(p.name ?? "")}" (see list_components; create_component makes one)`);
        if (p.properties !== undefined && (!p.properties || typeof p.properties !== "object" || Array.isArray(p.properties))) throw new Error("properties must be an object like {ip: \"10.0.0.5\"}");
        const scale = typeof p.scale === "number" && p.scale > 0 ? p.scale : 1;
        const opts = { scale, label: typeof p.label === "string" ? p.label : undefined, properties: p.properties as Record<string, unknown> | undefined };
        const probe = instanceElements(def, { x: 0, y: 0 }, opts);
        const main = probe.find((e) => instanceRef(e as unknown as CompEl)?.key === mainKey(def)) ?? probe[0];
        const at = placement(api, p, boundsOf(probe), boxOf(main));
        const els = probe.map((e) => ({ ...e, x: e.x + at.dx, y: e.y + at.dy, frameId: at.frameId ?? e.frameId, ...(at.zone ? { customData: { ...e.customData, mydrawZoneId: at.zone } } : {}) }) as El);
        commit(api, [], els);
        addComponentFilesFor(api, def);
        const lk = labelKey(def);
        return {
          ids: els.map((e) => e.id),
          node: main.id,
          label: els.find((e) => instanceRef(e as unknown as CompEl)?.key === lk)?.id ?? null,
          component: { id: def.id, name: def.name, version: def.version },
          bounds: boundsOf(els),
          hint: `connect arrows to the node id "${main.id}"`,
        };
      }

      // ---------- tables (item 20) ----------
      case "add_table": {
        const { api } = await target(p);
        if (!Array.isArray(p.rows) || !p.rows.length || !p.rows.every(Array.isArray)) throw new Error("rows must be a non-empty array of rows, each an array of cell texts");
        const cells = rectangular(p.rows as unknown[][]);
        const widths = Array.isArray(p.columnWidths) ? (p.columnWidths as unknown[]).map((w) => (typeof w === "number" ? w : NaN)) : undefined;
        const align = Array.isArray(p.align) ? (p.align as CellAlign[]) : undefined;
        const made = tableElements(cells, { header: p.header !== false, colWidths: widths, align, style: p.style, fontFamily: api.getAppState().currentItemFontFamily });
        const box = boundsOf(made.elements);
        const topLeft = typeof p.x === "number" || typeof p.y === "number";
        const at = placement(api, { ...p, ...(topLeft ? { x: p.x ?? 0, y: p.y ?? 0 } : {}) }, box, topLeft ? { x: 0, y: 0, width: 0, height: 0 } : box);
        const els = made.elements.map((e) => ({ ...e, x: e.x + at.dx, y: e.y + at.dy, frameId: at.frameId ?? e.frameId, ...(at.zone ? { customData: { ...e.customData, mydrawZoneId: at.zone } } : {}) }) as El);
        commit(api, [], els);
        return {
          id: made.container.id,
          rows: made.model.rows,
          cols: made.model.cols,
          bounds: boundsOf(els),
          hint: `change it with update_table {id: "${made.container.id}"}; connect arrows to that id`,
        };
      }

      case "update_table": {
        const { api } = await target(p);
        const id = String(p.id ?? "");
        if (!partsOf(api.getSceneElements() as El[], id)) throw new Error(`"${id}" is not a table or one of its cells (get_scene lists tables as type "table")`);
        const idx = (v: unknown, what: string): number => {
          if (typeof v !== "number" || !Number.isInteger(v)) throw new Error(`${what} must be a row / column index (0 = first)`);
          return v;
        };
        const ops: ((m: TableModel) => TableModel)[] = [];
        if (Array.isArray(p.rows)) {
          const rows = rectangular(p.rows as unknown[][]);
          ops.push((m) => {
            const fresh = tableFromCells(rows, { header: m.header, style: m.style });
            const keepW = fresh.colWidths.map((w, c) => m.colWidths[c] ?? w);
            const ids = rows.map((r, i) => r.map((_, c) => m.ids?.[i]?.[c] ?? ""));
            return { ...fresh, colWidths: keepW, ids, ...(m.align ? { align: rows[0].map((_, c) => m.align![c] ?? "left") } : {}) };
          });
        }
        const count = typeof p.count === "number" && p.count >= 1 ? Math.floor(p.count) : 1;
        if (p.insertRow !== undefined) ops.push((m) => insertRows(m, p.insertRow === -1 ? m.rows : idx(p.insertRow, "insertRow"), count));
        if (p.deleteRow !== undefined) ops.push((m) => { const r = idx(p.deleteRow, "deleteRow"); if (count >= m.rows) throw new Error("a table keeps at least one row"); return deleteRows(m, r, r + count - 1); });
        if (p.insertCol !== undefined) ops.push((m) => insertCols(m, p.insertCol === -1 ? m.cols : idx(p.insertCol, "insertCol"), count));
        if (p.deleteCol !== undefined) ops.push((m) => { const c = idx(p.deleteCol, "deleteCol"); if (count >= m.cols) throw new Error("a table keeps at least one column"); return deleteCols(m, c, c + count - 1); });
        if (Array.isArray(p.set)) {
          for (const raw of p.set as Record<string, unknown>[]) {
            const r = idx(raw?.r, "set[].r");
            const c = idx(raw?.c, "set[].c");
            ops.push((m) => {
              if (r >= m.rows || c >= m.cols) throw new Error(`set: no cell (${r}, ${c}) in a ${m.rows} x ${m.cols} table`);
              return setCell(m, r, c, String(raw.text ?? ""));
            });
          }
        }
        if (Array.isArray(p.columnWidths)) ops.push((m) => (p.columnWidths as unknown[]).reduce<TableModel>((acc, w, c) => (typeof w === "number" ? resizeCol(acc, c, w) : acc), m));
        if (typeof p.header === "boolean") ops.push((m) => ({ ...m, header: p.header as boolean }));
        if (Array.isArray(p.align)) ops.push((m) => ({ ...m, align: Array.from({ length: m.cols }, (_, c) => ((p.align as string[])[c] === "center" || (p.align as string[])[c] === "right" ? (p.align as CellAlign[])[c] : "left")) }));
        if (p.style !== undefined) ops.push((m) => ({ ...m, style: normalizeTableStyle(p.style, m.style) }));
        // Cell looks: [{r, c, toR?, toC?, fill, textColor, fontSize, font, align}] (null = back to the table's).
        const cellStyles: { r0: number; r1: number; c0: number; c1: number; patch: CellLookPatch }[] = [];
        if (Array.isArray(p.cellStyle)) {
          for (const raw of p.cellStyle as Record<string, unknown>[]) {
            const r = idx(raw?.r, "cellStyle[].r");
            const c = idx(raw?.c, "cellStyle[].c");
            const toR = raw.toR === undefined ? r : idx(raw.toR, "cellStyle[].toR");
            const toC = raw.toC === undefined ? c : idx(raw.toC, "cellStyle[].toC");
            const look: Record<string, unknown> = { ...raw };
            if (typeof raw.font === "string") {
              const f = fontIdOf(raw.font);
              if (f === undefined) throw new Error(`cellStyle: unknown font "${raw.font}" (list_fonts lists them)`);
              look.fontFamily = f;
            } else if (raw.font === null) look.fontFamily = null;
            const patch = normalizeLookPatch(look);
            if (!Object.keys(patch).length) throw new Error("cellStyle: give fill, textColor, fontSize, font or align (null = back to the table's)");
            cellStyles.push({ r0: Math.min(r, toR), r1: Math.max(r, toR), c0: Math.min(c, toC), c1: Math.max(c, toC), patch });
          }
        }
        if (!ops.length && !cellStyles.length) throw new Error("nothing to change: give rows, set, insertRow, deleteRow, insertCol, deleteCol, columnWidths, header, align, style or cellStyle");
        const restyle = p.style !== undefined || typeof p.header === "boolean";
        // Cell looks go into the same build (one undo step): new cells get their ids up front.
        const looks: Record<string, CellLookPatch> = {};
        const next = updateTable(
          api,
          id,
          (m0) => {
            const m = ops.reduce((acc, f) => f(acc), m0);
            const planned = Array.from({ length: m.rows }, (_, r) => Array.from({ length: m.cols }, (_, c) => m.ids?.[r]?.[c] || randomId()));
            for (const s of cellStyles) {
              for (let r = s.r0; r <= s.r1; r++) {
                for (let c = s.c0; c <= s.c1; c++) {
                  if (r >= m.rows || c >= m.cols) throw new Error(`cellStyle: no cell (${r}, ${c}) in a ${m.rows} x ${m.cols} table`);
                  const cid = planned[r][c];
                  looks[cid] = { ...(looks[cid] ?? {}), ...s.patch };
                }
              }
            }
            return { ...m, ids: planned };
          },
          { restyle, looks },
        );
        if (!next) throw new Error(`"${id}" is not a table`);
        const tableId = partsOf(api.getSceneElements() as El[], id)!.container.id;
        return { id: tableId, rows: next.rows, cols: next.cols, cells: next.cells, markdown: toMarkdown(modelOf(api.getSceneElements() as El[], tableId) ?? next) };
      }

      case "update_component": {
        const { api } = await target(p);
        const r = updateComponentFrom(api, String(p.name ?? ""), strArray(p.ids, "ids"));
        return { component: componentSummary(r.component, api.getSceneElements() as unknown as CompEl[]), instancesUpdated: r.instances };
      }

      case "get_selection": {
        const { api } = await target(p);
        const sel = api.getAppState().selectedElementIds;
        const map = liveMap(api);
        return listable(api.getSceneElements())
          .filter((e) => sel[e.id])
          .map((e) => withInstanceOf(api, e, describe(e, map)));
      }

      case "get_element": {
        const { api } = await target(p);
        const map = liveMap(api);
        const ids = Array.isArray(p.ids) ? strArray(p.ids, "ids") : [String(p.id ?? "")];
        return ids.map((id) => {
          const el = map.get(id);
          if (!el) throw new Error(`no element with id "${id}"`);
          const text = boundTextOf(el, map);
          return { element: JSON.parse(JSON.stringify(el)), label: text ? JSON.parse(JSON.stringify(text)) : undefined };
        });
      }

      case "clean_up_sketch": {
        // Sketch cleanup (item 18): freehand strokes -> shapes and bound arrows, one undo step.
        const { api } = await target(p);
        const ids = Array.isArray(p.ids) ? strArray(p.ids, "ids") : undefined;
        const min = typeof p.minConfidence === "number" ? Math.max(0, Math.min(1, p.minConfidence)) : undefined;
        const r = cleanUpSketch(api, ids, { minConfidence: min, select: false });
        return { ...r, note: r.shapes.length ? undefined : "no clear shapes found; the strokes stay as they are" };
      }

      case "get_image": {
        // Image to diagram (item 17): an image element's picture for an outside Claude (PNG / JPEG, base64).
        const { api } = await target(p);
        const map = liveMap(api);
        const id = String(p.id ?? "");
        let el = map.get(id);
        if (el && isIconNode(el)) el = iconImageOf(el, map) ?? el;
        if (!el) throw new Error(`no element with id "${id}"`);
        if (el.type !== "image") throw new Error(`"${id}" is a ${el.type}, not an image`);
        const max = typeof p.maxSize === "number" && p.maxSize >= 64 ? Math.min(Math.round(p.maxSize), 4096) : undefined;
        const pic = await elementPicture(api, el as ExcalidrawImageElement, max);
        return { id: el.id, mediaType: pic.mediaType, data: pic.data, width: pic.width, height: pic.height, bounds: pic.bounds };
      }

      case "add_elements": {
        const { api } = await target(p);
        // Dimension lines (item 7): an arrow with bar ends labelled with its length in the drawing's units.
        const scale = getScale(api);
        const point = (v: unknown, what: string): { x: number; y: number } => {
          if (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number")) return { x: v[0], y: v[1] };
          if (v && typeof v === "object" && typeof (v as Params).x === "number" && typeof (v as Params).y === "number") return { x: (v as Params).x as number, y: (v as Params).y as number };
          throw new Error(`dimension ${what} must be [x, y] or {x, y}`);
        };
        const dims = new Map<string, { a: { x: number; y: number }; b: { x: number; y: number } }>();
        // Layers (item 22): layer names become ids (a missing layer is created).
        const skeletons = resolveActionRefs(api, resolveLayerRefs(api, objArray(p.elements, "elements"))).map((raw) => {
          const sk = raw as Params;
          if (sk.type !== "dimension") return sk;
          const a = point(sk.start ?? sk.from, "start");
          const b = point(sk.end ?? sk.to, "end");
          const { start: _s, end: _e, from: _f, to: _t, ...rest } = sk;
          void _s, void _e, void _f, void _t;
          const id = typeof sk.id === "string" ? sk.id : randomId();
          dims.set(id, { a, b });
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          return { ...rest, id, type: "arrow", x: a.x, y: a.y, points: [[0, 0], [b.x - a.x, b.y - a.y]], ...dimensionFields(), label: formatLength(len, scale) };
        });
        // Zones / swimlanes (item 24): `zone` puts a shape in a zone or lane.
        const zoneFor = new Map<string, string>();
        const liveNow = liveMap(api);
        const skels = skeletons.map((sk0) => {
          const sk = sk0 as Params;
          if (sk.zone === undefined) return sk;
          const { zone, ...rest } = sk;
          if (typeof zone !== "string" || !isZone(liveNow.get(zone))) throw new Error(`zone "${String(zone)}" is not a zone or lane`);
          const id = typeof rest.id === "string" ? rest.id : randomId();
          zoneFor.set(id, zone);
          return { ...rest, id };
        });
        const r = buildElements(skels, api.getSceneElementsIncludingDeleted(), api.getAppState());
        if (zoneFor.size) r.added = r.added.map((e) => (zoneFor.has(e.id) ? ({ ...e, customData: { ...(e.customData ?? {}), mydrawZoneId: zoneFor.get(e.id) } } as El) : e));
        // The converter nudges arrow points; a dimension must measure exactly what was asked.
        if (dims.size) {
          r.added = r.added.map((e) => {
            const d = dims.get(e.id);
            if (!d) return e;
            const dx = d.b.x - d.a.x;
            const dy = d.b.y - d.a.y;
            return { ...e, x: d.a.x, y: d.a.y, width: Math.abs(dx), height: Math.abs(dy), points: [[0, 0], [dx, dy]] } as El;
          });
        }
        commit(api, r.changed, r.added);
        return { ids: r.ids };
      }

      case "set_jumps": {
        // Line jumps at every crossing (a drawing setting, web/src/autoJumps.ts).
        const { api } = await target(p);
        const style = p.style ?? (p.on === false ? "none" : undefined);
        if (style !== "arc" && style !== "gap" && style !== "none") throw new Error('style must be "arc", "gap" or "none" (off)');
        const size = p.size === undefined ? undefined : Number(p.size);
        if (size !== undefined && !Number.isFinite(size)) throw new Error("size must be a number of px (6-16)");
        const jumps = style === "none" ? null : normalizeJump({ style, size: size ?? getJumps(api)?.size ?? JUMP_SIZE_DEFAULT });
        const changed = setJumpsEverywhere(api, jumps);
        return { jumps, stamped: changed };
      }

      case "connect": {
        const { api } = await target(p);
        const style = (p.style && typeof p.style === "object" ? p.style : {}) as Params;
        const sk: Params = {
          type: p.type === "line" ? "line" : "arrow",
          from: p.from,
          to: p.to,
          ...style,
        };
        if (typeof p.id === "string") sk.id = p.id;
        if (typeof p.label === "string" && p.label) sk.label = p.label;
        if (typeof p.startLabel === "string" && p.startLabel) sk.startLabel = p.startLabel;
        if (typeof p.endLabel === "string" && p.endLabel) sk.endLabel = p.endLabel;
        if (p.routing !== undefined) sk.routing = p.routing;
        // Inside a build_diagram diagram every arrow is elbowed: a straight one would be the odd diagonal.
        else if (diagramsIn(api.getSceneElements()).size) sk.routing = "elbow";
        if (p.jump !== undefined) sk.jump = p.jump;
        if (p.flow !== undefined) sk.flow = p.flow;
        if (sk.type === "arrow") {
          if (p.startArrowhead !== undefined) sk.startArrowhead = p.startArrowhead;
          if (p.endArrowhead !== undefined) sk.endArrowhead = p.endArrowhead;
        }
        const r = buildElements([sk], api.getSceneElementsIncludingDeleted(), api.getAppState());
        let added = r.added;
        if (p.avoid === true) {
          if (sk.type !== "arrow") throw new Error("avoid works for arrows (not lines)");
          // Route around the shapes in between, as one update with the rest.
          const map = liveMap(api);
          for (const e of [...r.changed, ...r.added]) map.set(e.id, e);
          const arrow = map.get(r.ids[0]);
          if (arrow) {
            const routed = new Map(rerouteAround(arrow, map).map((e) => [e.id, e]));
            added = added.map((e) => routed.get(e.id) ?? e);
          }
        }
        commit(api, r.changed, added);
        return { id: r.ids[0] };
      }

      case "route_around": {
        const { api } = await target(p);
        const map = liveMap(api);
        const ids = Array.isArray(p.ids) ? strArray(p.ids, "ids") : [...map.values()].filter((e) => e.type === "arrow").map((e) => e.id);
        const changed: El[] = [];
        const routed: string[] = [];
        for (const id of ids) {
          const el = map.get(id);
          if (!el) throw new Error(`no element with id "${id}"`);
          if (el.type !== "arrow") throw new Error(`"${id}" is a ${el.type}; only arrows can be routed around shapes`);
          for (const e of rerouteAround(el, map)) {
            changed.push(e);
            map.set(e.id, e);
          }
          routed.push(id);
        }
        commit(api, changed);
        return { routed };
      }

      case "update_elements": {
        const { api } = await target(p);
        // iconStyle needs new image files (async), so it is done here, not in applyUpdates.
        const styled: { id: string; sketch: IconSketch | null }[] = [];
        const updates = resolveActionRefs(api, resolveLayerRefs(api, objArray(p.updates, "updates"))).map((u) => {
          if (!u || typeof u !== "object" || !("iconStyle" in u)) return u;
          const { iconStyle, ...rest } = u as Params;
          const id = String(rest.id ?? "");
          try {
            styled.push({ id, sketch: normalizeIconSketch(iconStyle) });
          } catch (e) {
            throw new Error(`"${id}": ${e instanceof Error ? e.message : e}`);
          }
          return rest;
        });
        const r = applyUpdates(updates.filter((u) => Object.keys(u as object).length > 1), api.getSceneElements(), api.getAppState());
        const files = api.getFiles();
        const map = liveMap(api);
        for (const c of r.changed) map.set(c.id, c);
        const changed = new Map(r.changed.map((c) => [c.id, c]));
        const newFiles: BinaryFileData[] = [];
        for (const { id, sketch } of styled) {
          let el = map.get(id);
          if (!el) throw new Error(`no element with id "${id}"`);
          if (isIconNode(el)) el = iconImageOf(el, map) ?? el;
          if (el.type !== "image" || !isSketchableIcon(el, files)) throw new Error(`"${id}" is not an icon or icon node; iconStyle applies to icons and drawn shapes`);
          const res = await restyledIcon(el as ExcalidrawImageElement, files[(el as ExcalidrawImageElement).fileId!], { sketch });
          if (!res) throw new Error(`"${id}": this icon's original is too big to keep, so it can't be drawn by hand`);
          changed.set(res.element.id, res.element);
          if (res.file) newFiles.push(res.file);
        }
        // Nodes of a built diagram given a new position: pinned, so a rebuild keeps them there.
        const placed = new Set(updates.filter((u) => u && typeof u === "object" && ["x", "y", "dx", "dy"].some((k) => k in (u as object))).map((u) => String((u as Params).id)));
        const pinnedNow = pinPlacedDiagramNodes(changed, placed);
        commit(api, [...changed.values()], r.added);
        if (newFiles.length) api.addFiles(newFiles);
        return { updated: [...new Set([...r.ids, ...styled.map((s) => s.id)])], ...pinNote(pinnedNow) };
      }

      // ---------- drafts (item 31) ----------
      case "create_draft": {
        let parentTab = resolveTab(p.drawing);
        parentTab = host.draftOf(parentTab)?.parent ?? parentTab;
        await apiFor(parentTab);
        const r = host.openDraft(parentTab, typeof p.draft === "string" && p.draft ? p.draft : undefined, typeof p.name === "string" ? p.name : "Draft");
        await apiFor(r.tabId);
        const parent = host.api(parentTab)!;
        const d = findDraft(parent, r.draftId)!;
        return { draft: d.id, name: d.name, drawing: r.tabId, of: parentTab, note: `Edit the draft by passing drawing: "${r.tabId}" to the other tools; diff_draft shows what it changes, apply_draft puts it into the drawing.` };
      }
      case "diff_draft":
      case "apply_draft":
      case "discard_draft": {
        const ref = await draftRef(p);
        if (method === "discard_draft") {
          host.discardDraft(ref.parentTab, ref.draft.id);
          return { discarded: ref.draft.id, name: ref.draft.name };
        }
        const pv = previewDraft(ref.parent, ref.draft);
        const label = (id: string) => ({ id, label: elementLabel(ref.parent, id, ref.tabApi?.getSceneElements()) });
        const conflicts = pv.conflicts.map((c) => ({ ...label(c.id), kind: c.kind, draft: c.draft }));
        if (method === "diff_draft") {
          return {
            draft: ref.draft.id,
            name: ref.draft.name,
            of: ref.parentTab,
            ...(ref.tabId ? { drawing: ref.tabId } : {}),
            summary: diffSummary(pv.diff),
            added: pv.diff.added.map(label),
            removed: pv.diff.removed.map(label),
            changed: pv.diff.changed.map((c) => ({ ...label(c.id), what: c.what })),
            conflicts,
          };
        }
        const resolve: Record<string, Resolution> = {};
        if (p.resolve && typeof p.resolve === "object") for (const [id, v] of Object.entries(p.resolve as Record<string, unknown>)) if (v === "draft" || v === "current") resolve[id] = v;
        const prefer = p.prefer === "current" || p.prefer === "draft" ? p.prefer : null;
        const open = pv.conflicts.filter((c) => !resolve[c.id]);
        if (open.length && !prefer) throw new Error(`the drawing changed since the draft took ${open.length} element(s): ${conflicts.filter((c) => !resolve[c.id]).map((c) => `${c.id} (${c.label}: ${c.kind === "deleted" ? "deleted in the drawing" : "edited in the drawing"})`).join(", ")}. Pass resolve {id: "draft"|"current"} or prefer`);
        const r = await host.applyDraft(ref.parentTab, ref.draft.id, resolve, prefer ?? "draft");
        return { applied: ref.draft.id, name: r.name, drawing: ref.parentTab, summary: diffSummary(pv.diff), touched: r.touched, removed: r.removed, ...(r.version ? { version: r.version } : {}) };
      }

      case "save_version":
      case "list_versions":
      case "compare_versions": {
        // Version history of a saved drawing (named versions, compare): shared/snapshots.ts, sceneDiff.ts.
        const { tabId, api } = await target(p);
        const path = host.tabs().find((t) => t.id === tabId)?.filePath;
        if (!path) throw new Error("this drawing has not been saved yet: its version history starts with the first save (use save {path})");
        if (method === "save_version") {
          const name = typeof p.name === "string" ? p.name.trim() : "";
          if (!name) throw new Error("give the version a name");
          await prepareSerialize(api);
          const id = await window.mydraw.addSnapshot(path, serializeScene(api), name);
          if (!id) throw new Error("the drawing matches an older version that is not the newest; change something first");
          return { id, name };
        }
        const list = await window.mydraw.listSnapshots(path);
        if (method === "list_versions") return list.map((s) => ({ id: s.id, name: s.name ?? null, kept: !!(s.pinned || s.name), time: new Date(s.time).toISOString(), when: describeSnapshotTime(s.time, Date.now()) }));
        const byName = (ref: unknown, what: string): string => {
          if (ref === undefined || ref === "current") return "current";
          const r = String(ref);
          const hit = list.find((s) => s.id === r) ?? list.find((s) => s.name?.toLowerCase() === r.toLowerCase());
          if (!hit) throw new Error(`${what}: no version "${r}" (list_versions shows ids and names; "current" = the open drawing)`);
          return hit.id;
        };
        const load = async (id: string): Promise<Version> => {
          if (id === "current") return currentVersion(api);
          const loaded = await parseDrawing(await window.mydraw.readSnapshot(path, id));
          return { elements: loaded.elements as El[], files: loaded.files, background: loaded.appState.viewBackgroundColor ?? "#ffffff" };
        };
        const a = byName(p.a ?? p.from, "a");
        const b = byName(p.b ?? p.to, "b");
        const [older, newer] = await Promise.all([load(a), load(b)]);
        const d = diffVersions(older, newer);
        const name = (id: string, v: Version) => ({ id, name: elementName(id, v) });
        return {
          a,
          b,
          summary: diffSummary(d),
          added: d.added.map((id) => name(id, newer)),
          removed: d.removed.map((id) => name(id, older)),
          changed: d.changed.map((c) => ({ ...name(c.id, newer), what: c.what })),
        };
      }

      case "replace_shape": {
        const REPLACE_SHAPE_IDS: string[] = REPLACE_SHAPES.map(([id]) => id);
        const { api } = await target(p);
        const ids = strArray(p.ids, "ids");
        let w: ReplaceWith;
        if (p.item) w = { stencil: p.item as LibraryItem };
        else {
          const shape = String(p.shape ?? "");
          if (!REPLACE_SHAPE_IDS.includes(shape)) throw new Error(`give shape (${REPLACE_SHAPE_IDS.join(", ")}) or stencil`);
          w = { shape: shape as never };
        }
        const r = await replaceUnits(api, ids, w, { keepSize: typeof p.keepSize === "boolean" ? p.keepSize : undefined, sketch: host.insertSketch?.() ?? null });
        if (!r.replaced.length) throw new Error("nothing to replace: give ids of shapes or icon nodes (not arrows, text or zones)");
        return { replaced: r.replaced, ...(r.skipped ? { skipped: r.skipped } : {}), note: "The new shapes keep the old ids, labels, properties and arrows." };
      }

      case "set_scale": {
        const { api } = await target(p);
        if (p.scale === null || p.clear === true) {
          setScale(api, null);
        } else {
          if (!isScaleUnit(p.unit)) throw new Error(`unit must be one of ${SCALE_UNITS.join(", ")}`);
          const px = typeof p.px === "number" ? p.px : typeof p.pxPerUnit === "number" ? p.pxPerUnit : NaN;
          const units = typeof p.units === "number" ? p.units : 1;
          const s = scaleFrom(px, units, p.unit);
          if (!s) throw new Error("give px (> 0) and units (> 0): e.g. {px: 100, units: 1, unit: \"m\"}");
          setScale(api, s);
        }
        syncDimensions(api, api.getSceneElements(), api.getAppState());
        const s = getScale(api);
        return { scale: s ? `${s.pxPerUnit} px = 1 ${s.unit}` : null };
      }

      case "match_size": {
        const { api } = await target(p);
        const dimension = p.dimension ?? "both";
        if (!(SIZE_DIMENSIONS as readonly unknown[]).includes(dimension)) throw new Error(`dimension must be ${SIZE_DIMENSIONS.join(", ")}`);
        const r = sameSizeUpdates(strArray(p.ids, "ids"), api.getSceneElements() as El[], dimension as SizeDimension, typeof p.to === "string" ? p.to : undefined);
        if (r.updates.length) {
          const res = applyUpdates(r.updates, api.getSceneElements(), api.getAppState());
          commit(api, res.changed, res.added);
        }
        return { resized: r.updates.map((u) => u.id), reference: r.reference ?? null, ...(r.icons ? { note: `${r.icons} icon node(s) keep their size` } : {}) };
      }

      case "add_data_source": {
        const { api } = await target(p);
        const { drawing: _d, ...src } = p;
        const sources = getDataSources(api);
        const id = typeof src.id === "string" && src.id ? src.id : `data-${sources.length + 1}`;
        const [one] = normalizeSources([{ ...src, id }]);
        if (!one) throw new Error("give a path or an http(s) URL");
        const list = setDataSources(api, [...sources.filter((x) => x.id !== one.id), one]);
        const added = list.find((x) => x.ref === one.ref) ?? one;
        const status = await refreshSource(api, added);
        if (!status.ok) throw new Error(status.error ?? "could not read the data source");
        return { source: added, rows: status.rows, matched: status.matched, unmatched: status.unmatched.slice(0, 50), columns: status.columns };
      }
      case "list_data_sources": {
        const { api } = await target(p);
        return { sources: getDataSources(api).map((s) => ({ ...s, status: sourceStatus(api, s.id) ?? null })) };
      }
      case "refresh_data": {
        const { api } = await target(p);
        const id = typeof p.id === "string" ? p.id : undefined;
        if (id && !getDataSources(api).some((s) => s.id === id)) throw new Error(`no data source "${id}"`);
        return { refreshed: await refreshAll(api, id) };
      }
      case "remove_data_source": {
        const { api } = await target(p);
        const id = String(p.id ?? "");
        const sources = getDataSources(api);
        if (!sources.some((s) => s.id === id)) throw new Error(`no data source "${id}" (sources: ${sources.map((s) => s.id).join(", ") || "none"})`);
        setDataSources(api, sources.filter((s) => s.id !== id));
        return { removed: id };
      }
      case "list_rules": {
        const { api } = await target(p);
        const scene = api.getSceneElements();
        return { rules: getRules(api).map((r) => ({ ...r, matches: matchCount(scene, r) })) };
      }
      case "set_rules": {
        const { api } = await target(p);
        if (!Array.isArray(p.rules)) throw new Error("rules must be a list");
        const rules = normalizeRules(p.rules);
        if (rules.length !== p.rules.length) throw new Error(`${p.rules.length - rules.length} rule(s) are invalid: each needs when: [{key, op (= != > < >= <= contains empty notEmpty), value}]`);
        setRules(api, rules);
        const scene = api.getSceneElements();
        return { rules: rules.map((r) => ({ id: r.id, name: r.name, matches: matchCount(scene, r) })) };
      }
      case "delete_rule": {
        const { api } = await target(p);
        const id = String(p.id ?? "");
        const rules = getRules(api);
        if (!rules.some((r) => r.id === id)) throw new Error(`no rule "${id}" (rules: ${rules.map((r) => r.id).join(", ") || "none"})`);
        setRules(api, rules.filter((r) => r.id !== id));
        return { deleted: id };
      }
      case "trace": {
        const { api, tabId } = await target(p);
        const from = typeof p.from === "string" ? [p.from] : Array.isArray(p.from) ? strArray(p.from, "from") : fail("from must be a node id (or a list of ids)");
        if (!from.length) throw new Error("from must name at least one node");
        const direction = p.direction === undefined ? "down" : p.direction === "down" || p.direction === "up" || p.direction === "both" ? p.direction : fail("direction must be down, up or both");
        const depth = p.depth === undefined ? 0 : typeof p.depth === "number" && p.depth >= 0 ? Math.floor(p.depth) : fail("depth must be 0 (all) or a positive number");
        const kinds = p.kinds === undefined ? [] : strArray(p.kinds, "kinds");
        if (p.to !== undefined && typeof p.to !== "string") throw new Error("to must be a node id");
        const req: TraceRequest = { from, ...(typeof p.to === "string" ? { to: p.to } : {}), direction, depth, kinds };
        if (p.show === true) {
          if (tabId !== host.activeId()) host.activate(tabId);
          return { ...traceSummary(startTrace(tabId, api, req)), shown: true };
        }
        return traceSummary(computeTrace(api, req));
      }
      case "list_flows": {
        const { api } = await target(p);
        const els = api.getSceneElements() as unknown as SceneEl[];
        const play = getFlowPlay();
        return {
          flows: getFlows(api).map((f) => flowSummary(f, els)),
          ...(play && play.api === api ? { playing: { flow: play.flow.id, step: play.index } } : {}),
        };
      }
      case "set_flow": {
        const { api } = await target(p);
        const flows = getFlows(api);
        if (p.delete === true) {
          const f = findFlow(flows, String(p.id ?? p.name ?? ""));
          if (!f) throw new Error(`no flow "${String(p.id ?? p.name ?? "")}" (flows: ${flows.map((x) => x.name).join(", ") || "none"})`);
          setFlows(api, flows.filter((x) => x.id !== f.id));
          return { deleted: f.id };
        }
        if (typeof p.name !== "string" || !p.name.trim()) throw new Error("set_flow needs a name");
        if (!Array.isArray(p.steps)) throw new Error("steps must be a list of {caption, ids, camera?, sub?}");
        const live = new Set(api.getSceneElements().map((e) => e.id));
        const steps = parseFlowSteps(p.steps, flows);
        const missing = [...new Set(steps.flatMap((s) => s.ids.filter((id) => !live.has(id))))];
        const { flows: next, flow } = upsertFlow(flows, { id: typeof p.id === "string" ? p.id : undefined, name: p.name.trim(), steps });
        setFlows(api, next);
        return { flow: flowSummary(flow, api.getSceneElements() as unknown as SceneEl[]), ...(missing.length ? { warning: `not in the drawing (dropped when played): ${missing.join(", ")}` } : {}) };
      }
      case "play_flow": {
        const { api, tabId } = await target(p);
        const flows = getFlows(api);
        if (p.stop === true) {
          const was = getFlowPlay();
          const stopped = !!was && was.api === api;
          if (stopped) endFlow();
          return { stopped };
        }
        const flow = findFlow(flows, String(p.flow ?? "")) ?? (p.flow === undefined && flows.length === 1 ? flows[0] : null);
        if (!flow) throw new Error(p.flow === undefined ? `give the flow (flows: ${flows.map((f) => f.name).join(", ") || "none"})` : `no flow "${String(p.flow)}" (flows: ${flows.map((f) => f.name).join(", ") || "none"})`);
        if (!flow.steps.length) throw new Error(`flow "${flow.name}" has no steps`);
        const step = typeof p.step === "number" ? Math.max(0, Math.min(flow.steps.length - 1, Math.floor(p.step) - 1)) : 0;
        const shots: { step: number; caption: string; png: ArrayBuffer; missing?: string[] }[] = [];
        if (p.screenshots !== false) {
          const els = visibleElements(api.getSceneElements().filter((e) => !e.isDeleted) as never) as unknown as SceneEl[];
          const maxSize = Math.min(Math.max(Number(p.maxSize) || 1000, 200), 2000);
          await withFlowExport(async (setDim) => {
            for (let i = 0; i < Math.min(flow.steps.length, 20); i++) {
              const v = stepView(flow, i, els);
              setDim(v.dim);
              // The whole picture with what the step does not show dimmed (as the user sees it played).
              const out = await renderExport(api, { ...DEFAULT_EXPORT_OPTIONS, format: "png", scope: "all", padding: 40 }, maxSize);
              shots.push({ step: i + 1, caption: flow.steps[i].caption, png: out.data as ArrayBuffer, ...(v.missing.length ? { missing: v.missing } : {}) });
            }
          });
        }
        if (p.show !== false) {
          if (tabId !== host.activeId()) host.activate(tabId);
          playFlow(tabId, api, flow.id, step, { animate: false });
          flowGo(step, { animate: false });
        }
        return { flow: flow.id, name: flow.name, steps: flow.steps.length, ...(p.show !== false ? { shown: step + 1 } : {}), screenshots: shots };
      }
      case "clear_trace": {
        const t = getTrace();
        const shown = !!t && (p.drawing === undefined || t.tabId === resolveTab(p.drawing));
        if (shown) endTrace();
        return { cleared: shown };
      }

      case "pin": {
        const { api } = await target(p);
        const scene = api.getSceneElements() as El[];
        const map = liveMap(api);
        const ids = strArray(p.ids, "ids");
        for (const id of ids) {
          const el = map.get(id);
          if (!el) throw new Error(`no element with id "${id}"`);
          if (el.type === "arrow" || el.type === "line") throw new Error(`"${id}" is a ${el.type}; arrows and lines follow what they connect, pin those instead`);
          if (el.type === "frame" || el.type === "magicframe") throw new Error(`"${id}" is a frame; pin the shapes or zones in it`);
        }
        const pinned = p.pinned !== false;
        const units = pinUnits(ids, scene);
        const { changed, units: done } = pinChanges(units, pinned);
        if (changed.length) commit(api, changed);
        return { [pinned ? "pinned" : "unpinned"]: units.map((u) => u.main.id), changed: done.length };
      }

      case "move": {
        const { api } = await target(p);
        const els = withGroupsAndLabels(strArray(p.ids, "ids"), api.getSceneElements());
        let dx = Number(p.dx) || 0;
        let dy = Number(p.dy) || 0;
        if (typeof p.x === "number" || typeof p.y === "number") {
          const b = boundsOf(els);
          if (typeof p.x === "number") dx = p.x - b.x;
          if (typeof p.y === "number") dy = p.y - b.y;
        }
        const movable = els.filter((e) => !(e.type === "text" && (e as El & { containerId?: string }).containerId));
        const r = applyUpdates(
          movable.map((e) => ({ id: e.id, dx, dy })),
          api.getSceneElements(),
          api.getAppState(),
        );
        const changedMap = new Map(r.changed.map((c) => [c.id, c]));
        const pinnedNow = pinPlacedDiagramNodes(changedMap, new Set(strArray(p.ids, "ids")));
        commit(api, [...changedMap.values()], r.added);
        return { moved: movable.map((e) => e.id), dx, dy, ...pinNote(pinnedNow) };
      }

      case "copy_look": {
        const { api } = await target(p);
        if (typeof p.from !== "string") throw new Error("from must be an element id");
        const loaded = pickUpLook(api, p.from);
        if (!loaded) throw new Error(`no element with id "${p.from}"`);
        const to = strArray(p.to, "to");
        const parts = p.parts === undefined ? undefined : strArray(p.parts, "parts");
        if (parts?.some((x) => !isLookPart(x))) throw new Error("parts must be fill, stroke, effects or text");
        const painted = await paintLook(api, loaded.look, to, normalizeLookParts(parts), loaded.sourceId);
        // Ids are reported per unit (an icon's image or caption counts as its node).
        return painted.length ? { painted } : { painted, note: "nothing could take these parts (fill: rectangles, diamonds, ellipses, icons; not the source, locked elements, zones or the legend)" };
      }
      case "align":
      case "distribute": {
        const { api } = await target(p);
        const scene = api.getSceneElements();
        const idList = strArray(p.ids, "ids");
        const toId = method === "align" && typeof p.to === "string" ? p.to : null;
        // One unit per id (its group, label, zone contents); ids of the same unit count once.
        const units = new Map<string, El[]>();
        const covered = new Set<string>();
        for (const id of idList) {
          if (id === toId || covered.has(id)) continue;
          const els = withGroupsAndLabels([id], scene);
          for (const e of els) covered.add(e.id);
          units.set(id, els);
        }
        // Pinned units (shared/pin.ts) never move: align lines the others up to one, refusing otherwise.
        const sceneMap: ElMap = new Map(scene.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
        const boxes = [...units].map(([key, els]) => ({ key, box: boundsOf(els), pinned: heldInScene(els, sceneMap) }));
        let moves: UnitMove[];
        if (method === "align") {
          if (!isAlignEdge(p.edge)) throw new Error(`edge must be one of ${ALIGN_EDGES.join(", ")}`);
          const ref = toId ? boundsOf(withGroupsAndLabels([toId], scene)) : undefined;
          if (!ref && boxes.length < 2) throw new Error("align needs at least two elements (or `to`)");
          moves = alignMoves(boxes, p.edge, ref);
        } else {
          if (p.axis !== "horizontal" && p.axis !== "vertical") throw new Error("axis must be horizontal or vertical");
          const gap = typeof p.gap === "number" ? p.gap : undefined;
          if (boxes.length < (gap === undefined ? 3 : 2)) throw new Error(`distribute needs at least ${gap === undefined ? "three elements (or a gap)" : "two elements"}`);
          moves = distributeMoves(boxes, p.axis, gap);
        }
        const updates = moves
          .filter((m) => Math.abs(m.dx) > 0.01 || Math.abs(m.dy) > 0.01)
          .flatMap((m) =>
            units
              .get(m.key)!
              .filter((e) => !(e.type === "text" && (e as El & { containerId?: string }).containerId))
              .map((e) => ({ id: e.id, dx: m.dx, dy: m.dy })),
          );
        if (updates.length) {
          const r = applyUpdates(updates, scene, api.getAppState());
          commit(api, r.changed, r.added);
        }
        return { moved: moves.filter((m) => m.dx || m.dy).map((m) => ({ id: m.key, dx: Math.round(m.dx * 10) / 10, dy: Math.round(m.dy * 10) / 10 })) };
      }

      case "delete_elements": {
        const { api } = await target(p);
        const out = deleteElements(strArray(p.ids, "ids"), api.getSceneElements());
        commit(api, out);
        return { deleted: out.filter((e) => e.isDeleted).map((e) => e.id) };
      }

      case "group": {
        const { api } = await target(p);
        const els = withGroupsAndLabels(strArray(p.ids, "ids"), api.getSceneElements());
        if (els.length < 2) throw new Error("group needs at least two elements");
        const g = randomId();
        commit(api, els.map((e) => newElementWith(e, { groupIds: [...e.groupIds, g] })));
        return { groupId: g, ids: els.map((e) => e.id) };
      }

      case "ungroup": {
        const { api } = await target(p);
        const all = api.getSceneElements();
        let groupIds: Set<string>;
        if (typeof p.groupId === "string") groupIds = new Set([p.groupId]);
        else {
          const map = liveMap(api);
          groupIds = new Set(
            strArray(p.ids, "ids")
              .map((id) => map.get(id)?.groupIds.at(-1))
              .filter((g): g is string => !!g),
          );
        }
        const changed = all
          .filter((e) => e.groupIds.some((g) => groupIds.has(g)))
          .map((e) => newElementWith(e, { groupIds: e.groupIds.filter((g) => !groupIds.has(g)) }));
        commit(api, changed);
        return { ungrouped: changed.map((e) => e.id) };
      }

      case "select": {
        const { api } = await target(p);
        const map = liveMap(api);
        if (p.where !== undefined) {
          // Select by type (shared/selectWhere.ts): whole groups, like a click.
          if (!p.where || typeof p.where !== "object" || Array.isArray(p.where)) throw new Error("where must be an object like {type: \"arrow\"}");
          const w = p.where as Params;
          if (w.type !== undefined && !isSelectType(w.type)) throw new Error(`where.type must be one of ${SELECT_TYPES.join(", ")}`);
          if (w.zone !== undefined && !isZone(map.get(String(w.zone)))) throw new Error(`no zone "${String(w.zone)}"`);
          const where = {
            type: w.type as SelectType | undefined,
            kind: typeof w.kind === "string" ? w.kind : undefined,
            color: typeof w.color === "string" ? requireColor(w.color, "where.color") : undefined,
            zone: typeof w.zone === "string" ? w.zone : undefined,
            pinned: typeof w.pinned === "boolean" ? w.pinned : undefined,
            layer: typeof w.layer === "string" ? resolveLayer(api, w.layer, false) : undefined,
            tag: typeof w.tag === "string" ? w.tag : undefined,
          };
          const picked = selectWhere(api.getSceneElements() as never, where);
          const fromIds = Array.isArray(p.ids) ? new Set(strArray(p.ids, "ids")) : null;
          const ids = fromIds ? picked.filter((id) => fromIds.has(id)) : picked;
          selectInApp(api, ids);
          return { selected: ids };
        }
        const ids = strArray(p.ids ?? [], "ids");
        for (const id of ids) if (!map.has(id)) throw new Error(`no element with id "${id}"`);
        api.updateScene({
          appState: {
            selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])),
            selectedGroupIds: {},
          } as Partial<AppState> as AppState,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        return { selected: ids };
      }

      case "zoom_to_fit": {
        const { api } = await target(p);
        const els = Array.isArray(p.ids)
          ? withGroupsAndLabels(strArray(p.ids, "ids"), api.getSceneElements())
          : api.getSceneElements();
        if (els.length) api.scrollToContent(els as ExcalidrawElement[], { fitToContent: true, animate: false });
        return { ok: true };
      }

      case "undo":
      case "redo": {
        const { tabId } = await target(p);
        const steps = Math.min(Math.max(Math.round(Number(p.steps) || 1), 1), 100);
        const done = await clickHistory(tabId, method, steps);
        return { [method === "undo" ? "undone" : "redone"]: done };
      }

      case "set_scene": {
        const { api } = await target(p);
        const current = new Map(api.getSceneElementsIncludingDeleted().map((e) => [e.id, e]));
        // Elements that replace live ones need a higher version, or Excalidraw (and dirty
        // tracking) would treat them as unchanged.
        const restored = restoreElements(objArray(p.elements, "elements") as never, null, { repairBindings: true }).map((e) => {
          const live = current.get(e.id);
          return live
            ? ({ ...e, version: Math.max(e.version, live.version) + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) } as typeof e)
            : e;
        });
        const old = [...current.values()].filter((e) => !e.isDeleted);
        const ids = new Set(restored.map((e) => e.id));
        api.updateScene({
          elements: [...old.filter((e) => !ids.has(e.id)).map((e) => newElementWith(e, { isDeleted: true })), ...restored],
          ...(typeof p.background === "string"
            ? { appState: { viewBackgroundColor: p.background } as Partial<AppState> as AppState }
            : {}),
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        addRawFiles(api, p.files);
        return { elements: restored.length };
      }

      case "raw_update": {
        const { api } = await target(p);
        const map = new Map(api.getSceneElementsIncludingDeleted().map((e) => [e.id, e]));
        const changed: El[] = [];
        const fresh: unknown[] = [];
        for (const raw of objArray(p.elements, "elements")) {
          const e = raw as Params;
          if (typeof e.id !== "string") throw new Error("each element needs an id");
          const cur = map.get(e.id);
          if (cur) {
            const { id: _id, type: _t, version: _v, versionNonce: _n, ...patch } = e;
            changed.push(newElementWith(cur, patch as never));
          } else fresh.push(e);
        }
        const added = fresh.length ? restoreElements(fresh as never, null, { repairBindings: true }) : [];
        commit(api, changed, added);
        addRawFiles(api, p.files);
        return { updated: changed.map((e) => e.id), added: added.map((e) => e.id) };
      }

      case "place_stencil": {
        const { api } = await target(p);
        return placeStencil(api, p);
      }

      case "stencil_content": {
        const { api } = await target(p);
        return stencilContent(api, p);
      }

      case "list_fonts": {
        // Excalidraw's own fonts (minus fallbacks) and mydraw's extra ones, by category.
        const own = ["Excalifont", "Virgil", "Comic Shanns", "Lilita One", "Nunito", "Helvetica", "Cascadia", "Liberation Sans"];
        const status = fontStatus();
        return {
          ...(status.ok ? {} : { note: "Extra fonts are off in this build; only Excalidraw's own fonts work." }),
          fonts: [
            ...own.map((name) => ({ name, category: "excalidraw" })),
            ...customFonts()
              .filter((f) => status.ok && fontIdByName(f.family) !== undefined)
              .map((f) => ({ name: f.family, category: f.category, ...(f.source === "embedded" ? { source: "this drawing" } : {}) })),
          ],
        };
      }

      case "list_palettes": {
        const only = typeof p.palette === "string" ? p.palette.toLowerCase() : null;
        const list = PALETTES.filter((x) => !only || x.id === only);
        if (only && !list.length) throw new Error(`no palette "${only}"; have ${PALETTES.map((x) => x.id).join(", ")}`);
        return list.map((x) => ({
          id: x.id,
          title: x.title,
          description: x.description,
          // The ramp is large: only list its names when asked for it.
          colors: x.id === "ramp" && !only ? "(pass palette:\"ramp\" for all names)" : x.colors,
        }));
      }

      case "lint_diagram": {
        const { api } = await target(p);
        await stylesReady;
        let rules: string[] | undefined;
        if (p.rules !== undefined) {
          rules = strArray(p.rules, "rules");
          const bad = rules.filter((r) => !isLintRule(r));
          if (bad.length) throw new Error(`unknown lint rule ${bad.map((r) => `"${r}"`).join(", ")}; rules are ${LINT_RULES.join(", ")}`);
        }
        let r = lintDrawing(api, { rules });
        if (p.fix !== true) return { issues: r.issues, summary: r.summary };
        const fixed = applyLintFixes(api, r.issues);
        if (fixed) r = lintDrawing(api, { rules });
        return { issues: r.issues, summary: r.summary, fixed };
      }

      case "list_themes":
        await stylesReady;
        return {
          themes: allThemes().map((t) => ({
            id: t.id,
            title: t.title,
            category: t.category,
            description: t.description,
            background: t.background,
            ink: t.ink,
            font: t.fontFamily,
            roughness: t.roughness,
            roundness: t.roundness,
            strokeWidth: t.strokeWidth,
            builtin: !!t.builtin,
          })),
          presets: allPresets().map((x) => ({ id: x.id, title: x.title, category: x.category, description: x.description, style: x.style, builtin: !!x.builtin })),
        };

      case "apply_theme": {
        const { api } = await target(p);
        await stylesReady;
        const theme = findTheme(String(p.theme ?? ""));
        if (!theme) throw new Error(`unknown theme "${p.theme}"; have ${allThemes().map((t) => t.id).join(", ")}`);
        const ids = p.ids === undefined ? null : strArray(p.ids, "ids");
        const scene = api.getSceneElements();
        const only = ids ? withGroupsAndLabels(ids, scene, { contents: false }) : undefined;
        const r = applyThemeToScene(theme, scene, api.getAppState(), only, allThemes());
        const whole = !ids && p.background !== false;
        const byId = new Map(r.changed.map((e) => [e.id, e]));
        const current = api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e);
        api.updateScene({
          elements: [...current, ...r.added],
          appState: {
            ...(whole ? { viewBackgroundColor: theme.background } : {}),
            currentItemRoughness: theme.roughness,
            currentItemRoundness: theme.roundness === "round" ? "round" : "sharp",
            currentItemFontFamily: fontIdOf(theme.fontFamily),
            currentItemStrokeWidth: theme.strokeWidth,
          } as Partial<AppState> as AppState,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        return { theme: theme.id, restyled: r.count, background: whole ? theme.background : undefined };
      }

      case "apply_style_preset": {
        const { api } = await target(p);
        let style: StyleSpec;
        let name: string;
        if (typeof p.preset === "string") {
          await stylesReady;
          const preset = findPreset(p.preset);
          if (!preset) throw new Error(`no style preset "${p.preset}"; list_themes shows them`);
          style = preset.style;
          name = preset.title;
        } else {
          style = normalizeStyle(p.style);
          name = "custom style";
        }
        const scene = api.getSceneElements();
        const ids = strArray(p.ids, "ids");
        const r = styleElements(withGroupsAndLabels(ids, scene, { contents: false }), style, scene, api.getAppState());
        commit(api, r.changed, r.added);
        return { preset: name, restyled: r.count };
      }

      case "save_style_preset": {
        const { api } = await target(p);
        let style: StyleSpec;
        if (typeof p.id === "string") {
          const el = liveMap(api).get(p.id) as (El & Record<string, unknown>) | undefined;
          if (!el) throw new Error(`no element with id "${p.id}"`);
          style = {
            strokeColor: el.strokeColor,
            ...(el.type !== "text" && el.type !== "arrow" && el.type !== "line"
              ? { backgroundColor: el.backgroundColor, fillStyle: el.fillStyle as StyleSpec["fillStyle"] }
              : {}),
            strokeWidth: el.strokeWidth,
            strokeStyle: el.strokeStyle as StyleSpec["strokeStyle"],
            opacity: el.opacity,
          };
        } else style = normalizeStyle(p.style);
        const preset = await savePreset({ title: p.name, category: p.category, description: p.description, style });
        return { saved: preset.id, category: preset.category, style: preset.style };
      }

      case "delete_style_preset": {
        await stylesReady;
        const preset = findPreset(String(p.name ?? ""));
        if (!preset) throw new Error(`no style preset "${p.name}"`);
        if (preset.builtin) throw new Error(`"${preset.title}" is built in and can't be deleted (save one with the same name to override it)`);
        await deletePreset(preset.id);
        return { deleted: preset.id };
      }

      case "save_theme": {
        const t = await saveTheme({
          title: p.name,
          category: p.category,
          description: p.description,
          background: p.background,
          ink: p.ink,
          fontFamily: p.fontFamily,
          roughness: p.roughness,
          roundness: p.roundness,
          strokeWidth: p.strokeWidth,
        });
        return { saved: t.id, category: t.category };
      }

      case "delete_theme": {
        await stylesReady;
        const t = findTheme(String(p.name ?? ""));
        if (!t) throw new Error(`no theme "${p.name}"`);
        if (t.builtin) throw new Error(`"${t.title}" is built in and can't be deleted`);
        await deleteTheme(t.id);
        return { deleted: t.id };
      }

      case "recolor": {
        const { api } = await target(p);
        return recolor(api, p);
      }

      case "get_color": {
        const { api } = await target(p);
        const map = liveMap(api);
        let el = map.get(String(p.id ?? ""));
        if (!el) throw new Error(`no element with id "${p.id}"`);
        if (isIconNode(el)) el = iconImageOf(el, map) ?? el;
        return { color: await colorOfElement(api, el) };
      }

      case "build_diagram": {
        const { api } = await target(p);
        // Main has already validated the spec and resolved icons; normalize again so the renderer
        // never trusts its input blindly.
        let spec = normalizeSpec(p.spec);
        // replace: rebuild an earlier diagram (its id, or true = the only one) in its place, as one undo step.
        let old: { id: string; elements: El[] } | null = null;
        if (p.replace !== undefined && p.replace !== false) {
          const all = diagramsIn(api.getSceneElements());
          const id = typeof p.replace === "string" ? p.replace : all.size === 1 ? [...all.keys()][0] : null;
          if (!id) throw new Error(all.size ? `replace: give the diagram id (${[...all.keys()].join(", ")})` : "replace: this drawing has no diagram built by build_diagram");
          const d = all.get(id);
          if (!d) throw new Error(`replace: no diagram "${id}" (diagrams: ${[...all.keys()].join(", ") || "none"})`);
          old = { id, elements: d.elements };
          if (spec.x === undefined && spec.y === undefined) {
            const b = boundsOf(d.elements.filter((e) => e.type !== "frame"));
            spec = { ...spec, x: b.x, y: b.y };
          }
        }
        // adopt: loose shapes (the code pane's "Make diagram from selection") become this diagram in place:
        // their ids are the spec's node ids, so the rebuild replaces them and keeps their positions.
        let keep = p.keepPositions === true;
        if (!old && Array.isArray(p.adopt) && p.adopt.length) {
          const ids = strArray(p.adopt, "adopt");
          const scene = api.getSceneElements() as El[];
          const unit = new Set(withGroupsAndLabels(ids, scene).map((e) => e.id));
          const arrows = scene.filter((e) => e.type === "arrow" && unit.has((e as El & { startBinding?: { elementId: string } | null }).startBinding?.elementId ?? "") && unit.has((e as El & { endBinding?: { elementId: string } | null }).endBinding?.elementId ?? ""));
          for (const a of withGroupsAndLabels(arrows.map((a) => a.id), scene)) unit.add(a.id);
          const elements = scene.filter((e) => unit.has(e.id));
          if (!elements.length) throw new Error("adopt: none of those elements exist");
          const b = boundsOf(elements);
          old = { id: `dgm-${randomId()}`, elements };
          spec = { ...spec, x: spec.x ?? b.x, y: spec.y ?? b.y };
          keep = true;
        }
        if (p.renameOnClash) spec = uniquifySpec(spec, new Set(api.getSceneElementsIncludingDeleted().map((e) => e.id)));
        // Component nodes (item 19): laid out at the component's size, as a plain box swapped after the build.
        if (spec.nodes.some((n) => n.component)) {
          const defs = getComponents(api);
          spec = {
            ...spec,
            nodes: spec.nodes.map((n) => {
              if (!n.component) return n;
              const def = findComponent(defs, n.component);
              if (!def) throw new Error(`node ${n.id}: no component "${n.component}" in this drawing (list_components; create_component makes one)`);
              const b = elementBounds(def.elements);
              return { ...n, icon: undefined, shape: "rectangle", width: n.width ?? Math.round(b.width), height: n.height ?? Math.round(b.height) };
            }),
          };
        }
        const built = (await buildAndCommit(api, spec, (p.items ?? {}) as Record<string, LibraryItem | null>, p.zoom !== false, old, keep)) as Record<string, unknown>;
        // Flows (item 29): numbered edge steps become a flow by themselves; `flows` adds named ones.
        const made = diagramFlows(api, spec.title, spec.steps, p.flows);
        return made.length ? { ...built, flows: made } : built;
      }

      case "get_diagram_code": {
        // The diagram as code (item 14), with the hand edits made on the canvas read back.
        const { api } = await target(p);
        const all = diagramsIn(api.getSceneElements());
        const id = typeof p.diagram === "string" ? p.diagram : all.size === 1 ? [...all.keys()][0] : null;
        if (!id) throw new Error(all.size ? `give the diagram id (${[...all.keys()].join(", ")})` : "this drawing has no diagram built by build_diagram (build one, or use set_diagram_code)");
        const d = all.get(id);
        if (!d?.spec) throw new Error(`no diagram "${id}" with a stored spec`);
        const spec = specFromScene(api.getSceneElements() as never, d.spec, id);
        const format = p.format === "mermaid" ? "mermaid" : "yaml";
        return { diagram: id, format, code: format === "mermaid" ? specToMermaid(spec) : specToYaml(spec) };
      }
      case "get_diagram_spec": {
        const { api } = await target(p);
        const all = diagramsIn(api.getSceneElements());
        const id = typeof p.diagram === "string" ? p.diagram : all.size === 1 ? [...all.keys()][0] : null;
        if (!id) return { diagrams: [...all].map(([k, d]) => ({ diagram: k, title: d.spec?.title ?? null, elements: d.elements.length })) };
        const d = all.get(id);
        if (!d) throw new Error(`no diagram "${id}" (diagrams: ${[...all.keys()].join(", ") || "none"})`);
        if (!d.spec) throw new Error(`diagram "${id}" lost its spec (the element that held it was deleted)`);
        // Pins set by hand after the build show in the spec (and a rebuild keeps them).
        const pinnedIds = new Set(d.elements.filter(isPinned).map((e) => e.id));
        const withPins = (x: { id: string; pinned?: boolean }) => (pinnedIds.has(x.id) ? { ...x, pinned: true } : (({ pinned: _p, ...rest }) => (void _p, rest))(x));
        const spec = { ...d.spec, nodes: d.spec.nodes.map(withPins), ...(d.spec.zones ? { zones: d.spec.zones.map(withPins) } : {}) };
        return { diagram: id, spec, note: "Edit the spec and call build_diagram with it and replace: the diagram id. Hand edits made since the last build are not in the spec." };
      }

      case "mermaid_to_scene": {
        const { api } = await target(p);
        const src = String(p.mermaid ?? "");
        if (!src.trim()) throw new Error("mermaid text is empty");
        if (isFlowchart(src)) {
          const spec = parseMermaidFlowchart(src);
          for (const k of ["direction", "algorithm", "routing", "spacing", "x", "y", "title", "subtitle", "legend", "look", "kinds"] as const) {
            if (p[k] !== undefined) (spec as unknown as Params)[k] = p[k];
          }
          const unique = uniquifySpec(normalizeSpec(spec), new Set(api.getSceneElementsIncludingDeleted().map((e) => e.id)));
          return { ...(await buildAndCommit(api, unique, {}, p.zoom !== false)), parsedAs: "flowchart" };
        }
        // Other diagram types: Mermaid's own renderer via Excalidraw's converter.
        const { parseMermaidToExcalidraw } = await import("@excalidraw/mermaid-to-excalidraw");
        let parsed;
        try {
          parsed = await parseMermaidToExcalidraw(src);
        } catch (e) {
          throw new Error(`Mermaid could not parse this: ${e instanceof Error ? e.message : String(e)}`);
        }
        let els = convertToExcalidrawElements(parsed.elements as never, { regenerateIds: true }) as El[];
        if (!els.length) throw new Error("the Mermaid diagram produced no elements");
        const b = boundsOf(els);
        const scene = api.getSceneElements();
        const o =
          typeof p.x === "number" || typeof p.y === "number"
            ? { x: typeof p.x === "number" ? p.x : 0, y: typeof p.y === "number" ? p.y : 0 }
            : scene.length
              ? { x: boundsOf(scene).x + boundsOf(scene).width + PLACE_GAP, y: boundsOf(scene).y }
              : { x: 0, y: 0 };
        els = els.map((e) => ({ ...e, x: e.x + o.x - b.x, y: e.y + o.y - b.y }) as El);
        commit(api, [], els);
        const files = Object.values(parsed.files ?? {}) as BinaryFileData[];
        if (files.length) api.addFiles(files);
        if (p.zoom !== false) api.scrollToContent(els as ExcalidrawElement[], { fitToContent: true, animate: false });
        return { parsedAs: "mermaid", ids: listable(els).map((e) => e.id), bounds: boundsOf(els) };
      }

      case "create_zone": {
        const { api } = await target(p);
        return createZone(api, p, commit);
      }

      case "add_legend": {
        const { api } = await target(p);
        const scene = api.getSceneElements();
        const st = api.getAppState();
        const scope = Array.isArray(p.ids) ? withGroupsAndLabels(strArray(p.ids, "ids"), scene) : scene;
        const old = scene.filter((e) => e.customData?.mydrawLegend);
        const legend = buildLegend(scope, {
          title: typeof p.title === "string" && p.title ? p.title : "Legend",
          fontFamily: st.currentItemFontFamily as number,
          roughness: st.currentItemRoughness,
          ink: st.currentItemStrokeColor,
          x: typeof p.x === "number" ? p.x : undefined,
          y: typeof p.y === "number" ? p.y : undefined,
          icons: p.icons === "all" || p.icons === "none" ? p.icons : "auto",
        });
        commit(api, p.replace === false ? [] : old.map((e) => newElementWith(e, { isDeleted: true })), legend);
        return { legend: legend[0].id, ids: legend.map((e) => e.id), replaced: p.replace === false ? 0 : old.length, bounds: boundsOf(legend) };
      }

      case "auto_layout": {
        const { api } = await target(p);
        // A grid (subnets x AZs) is laid out by build_diagram; ELK would flatten it.
        const gridZones = api.getSceneElements().filter((e) => typeof e.customData?.mydrawGrid === "string");
        if (gridZones.length && p.force !== true && (!Array.isArray(p.ids) || gridZones.some((z) => (p.ids as unknown[]).includes(z.id)))) {
          throw new Error("this drawing has a grid diagram (subnets x availability zones); auto_layout would flatten the grid. To re-arrange it, get_diagram_spec, edit the spec and build_diagram {replace}; for small fixes use tidy / align / route_around. (force: true runs it anyway.)");
        }
        if (p.algorithm !== undefined && !(ALGORITHMS as readonly unknown[]).includes(p.algorithm)) throw new Error(`algorithm must be one of ${ALGORITHMS.join(", ")}`);
        if (p.direction !== undefined && !["right", "down", "left", "up"].includes(String(p.direction))) throw new Error("direction must be right, down, left or up");
        // A diagram type picks the layout that suits it (shared/diagramTypes.ts); explicit fields win.
        if (p.type !== undefined) {
          if (!isDiagramType(p.type)) throw new Error(`type must be one of ${DIAGRAM_TYPES.join(", ")}`);
          if (p.type === "sequence") throw new Error("a sequence diagram is not a layout of these shapes: draw one with build_diagram {type: \"sequence\"} (or sequence_from_flow)");
          const preset = TYPE_PRESETS[p.type];
          p.algorithm ??= preset.algorithm ?? "layered";
          p.direction ??= preset.direction;
          p.routing ??= preset.routing ?? defaultRouting(p.algorithm as never);
        }
        // Folded zones (item 23) are laid out open, then folded again.
        const r = await withFoldsOpen(api, (scene) => autoLayout(scene as never, api.getAppState(), {
          ids: Array.isArray(p.ids) ? strArray(p.ids, "ids") : undefined,
          direction: p.direction as never,
          algorithm: p.algorithm as never,
          spacing: typeof p.spacing === "number" ? p.spacing : undefined,
          routing: p.routing === undefined ? undefined : parseRouting(p.routing, "elbow"),
          onlyIfBetter: p.onlyIfBetter === true,
          makeRoom: p.makeRoom !== false,
        }));
        if (r.changed.length || r.added.length) commit(api, r.changed, r.added);
        return r.result;
      }

      // ---------- sequence view (item 30) ----------
      case "sequence_from_flow": {
        const { api } = await target(p);
        if (typeof p.flow !== "string" || !p.flow) throw new Error("flow (a flow name or id from list_flows) is required");
        const r = showSequence(api, p.flow, commit, { x: typeof p.x === "number" ? p.x : undefined, y: typeof p.y === "number" ? p.y : undefined, force: true });
        return r;
      }

      // ---------- swimlanes (item 24) ----------
      case "create_swimlanes": {
        const { api } = await target(p);
        return createSwimlanes(api, p, commit);
      }

      case "update_swimlanes": {
        const { api } = await target(p);
        const map = liveMap(api);
        // pool may be the pool, its title, or one of its lanes.
        let poolEl = typeof p.pool === "string" ? map.get(p.pool) : undefined;
        if (poolEl && typeof poolEl.customData?.mydrawZoneTitle === "string") poolEl = map.get(poolEl.customData.mydrawZoneTitle as string);
        if (poolEl && laneOf(poolEl)) poolEl = map.get(laneOf(poolEl)!);
        if (!poolEl || !isPool(poolEl)) throw new Error("pool must be the id of a swimlane pool (get_scene shows `pool` on it)");
        const poolId = poolEl.id;
        const asks = ["add", "remove", "move", "resize", "size", "orientation"].filter((k) => p[k] !== undefined);
        if (asks.length !== 1) throw new Error("give exactly one of add, remove, move, resize, size, orientation (one change per call = one undo step)");
        const laneId = (v: unknown, what: string) => {
          if (typeof v !== "string") throw new Error(`${what} must be a lane id`);
          const el = map.get(v);
          const id = el && typeof el.customData?.mydrawZoneTitle === "string" ? (el.customData.mydrawZoneTitle as string) : v;
          if (laneOf(map.get(id)) !== poolId) throw new Error(`"${v}" is not a lane of pool "${poolId}"`);
          return id;
        };
        if (p.add !== undefined) {
          const a = (p.add && typeof p.add === "object" ? p.add : {}) as Record<string, unknown>;
          const label = typeof a.label === "string" ? a.label : undefined;
          const r = a.before !== undefined ? laneOp(api, poolId, laneId(a.before, "add.before"), "addBefore", commit, label) : laneOp(api, poolId, a.after !== undefined ? laneId(a.after, "add.after") : null, "addAfter", commit, label);
          return { pool: poolId, added: r.lane, lanes: poolLayout(api.getSceneElements(), liveMap(api).get(poolId)!).lanes };
        }
        if (p.remove !== undefined) {
          const r = laneOp(api, poolId, laneId(p.remove, "remove"), "delete", commit);
          return { pool: poolId, message: r.message, lanes: poolLayout(api.getSceneElements(), liveMap(api).get(poolId)!).lanes };
        }
        if (p.move !== undefined) {
          const m = (p.move ?? {}) as Record<string, unknown>;
          const id = laneId(m.lane, "move.lane");
          if (typeof m.to !== "number") throw new Error("move.to must be the lane's new position (0 = first)");
          applyPoolLayout(api, poolId, moveLane(poolLayout(api.getSceneElements(), poolEl), id, m.to), commit);
          return { pool: poolId, lanes: poolLayout(api.getSceneElements(), liveMap(api).get(poolId)!).lanes };
        }
        if (p.resize !== undefined) {
          const r = (p.resize ?? {}) as Record<string, unknown>;
          if (typeof r.size !== "number") throw new Error("resize.size must be a number (px along the stacking direction)");
          const layout = resizePool(api, poolId, { lane: laneId(r.lane, "resize.lane"), size: r.size }, commit);
          return { pool: poolId, lanes: layout.lanes };
        }
        if (p.size !== undefined) {
          if (typeof p.size !== "number") throw new Error("size must be a number (px across the lanes)");
          const layout = resizePool(api, poolId, { cross: p.size }, commit);
          return { pool: poolId, size: layout.cross, lanes: layout.lanes };
        }
        if (!isOrientation(p.orientation)) throw new Error('orientation must be "horizontal" or "vertical"');
        const layout = resizePool(api, poolId, { orientation: p.orientation }, commit);
        return { pool: poolId, orientation: layout.orientation, lanes: layout.lanes };
      }

      // ---------- collapsible zones (item 23) ----------
      case "fold_zone": {
        const { api } = await target(p);
        if (p.all === true && p.folded === false) return { unfolded: unfoldEverything(api) };
        if (typeof p.id !== "string") throw new Error("id (a zone id) is required");
        const map = liveMap(api);
        const el = map.get(p.id);
        const zoneId = el && typeof el.customData?.mydrawZoneTitle === "string" ? (el.customData.mydrawZoneTitle as string) : p.id;
        if (!isZone(map.get(zoneId))) throw new Error(`"${p.id}" is not a zone`);
        const folded = foldZone(api, zoneId, typeof p.folded === "boolean" ? p.folded : undefined);
        const z = liveMap(api).get(zoneId)!;
        return { id: zoneId, folded, width: z.width, height: z.height, hidden: api.getSceneElements().filter((e) => isFoldHidden(api, e.id)).length };
      }

      case "tidy": {
        const { api } = await target(p);
        const r = await withFoldsOpen(api, (scene) => tidyDrawing(scene as never, api.getAppState(), { ids: Array.isArray(p.ids) ? strArray(p.ids, "ids") : undefined }));
        if (r.changed.length || r.added.length) commit(api, r.changed, r.added);
        return r.result;
      }

      default:
        throw new Error(`unknown method "${method}"`);
    }
  }

  /** How deep a spec zone is nested (0 = top level). */
  function depthIn(spec: DiagramSpec, id: string): number {
    let d = 0;
    const byId = new Map((spec.zones ?? []).map((z) => [z.id, z]));
    for (let z = byId.get(id); z?.parent && d < 50; z = byId.get(z.parent)) d++;
    return d;
  }

  /**
   * Nodes and zones of a build_diagram diagram the agent placed by hand (move, update_elements x/y):
   * pinned in `changed`, so build_diagram {replace} keeps them where they were put instead of
   * throwing the move away. Returns the ids pinned now.
   */
  function pinPlacedDiagramNodes(changed: Map<string, El>, ids: ReadonlySet<string>): string[] {
    const out: string[] = [];
    for (const id of ids) {
      const el = changed.get(id);
      if (!el || !el.customData?.mydrawDiagram || isLinear(el) || el.type === "text" || el.type === "image" || isPinned(el)) continue;
      changed.set(id, newElementWith(el, { customData: withPin(el.customData, true) } as never) as El);
      out.push(id);
    }
    return out;
  }
  const pinNote = (ids: string[]) =>
    ids.length ? { pinned: ids, note: `Pinned ${ids.join(", ")} (nodes of a built diagram placed by hand), so build_diagram {replace} keeps them there; pin {ids, pinned: false} lets the layout place them again.` } : {};

  async function buildAndCommit(api: ExcalidrawImperativeAPI, spec: DiagramSpec, items: Record<string, LibraryItem | null>, zoom: boolean, replace: { id: string; elements: El[] } | null = null, keepPositions = false) {
    const gone = new Set(replace?.elements.map((e) => e.id) ?? []);
    // The replaced diagram's ids are free again (deleted elements keep their ids, so they are left out entirely).
    const scene = api.getSceneElementsIncludingDeleted().filter((e) => !gone.has(e.id));
    // Tables (item 20): their nodes are laid out at the table's size, then built as tables.
    const font = api.getAppState().currentItemFontFamily;
    spec = sizeTableNodes(spec, font);
    const tStart = performance.now();
    const b = await buildDiagram(scene, api.getAppState(), spec, items, replace ? { diagramId: replace.id } : {});
    b.added = swapComponentNodes(api, b.added, spec);
    b.added = swapTableNodes(b.added, spec, font);
    // Swimlanes (item 24): lanes stacked in the pool in the spec's order.
    const specPools = (spec.zones ?? []).filter((z) => z.pool).map((z) => ({ id: z.id, orientation: z.pool!, lanes: (spec.zones ?? []).filter((l) => l.parent === z.id && l.kind === "lane").map((l) => l.id) }));
    if (specPools.length) b.added = tileBuiltPools(b.added as El[], specPools);
    // Collapsible zones (item 23): zones built folded (innermost first, like a refold).
    const foldIds = (spec.zones ?? []).filter((z) => z.folded).map((z) => z.id);
    if (foldIds.length) {
      const order = [...foldIds].sort((a, b) => depthIn(spec, b) - depthIn(spec, a));
      let els = b.added as unknown as FoldEl[];
      for (const id of order) {
        const plan = foldPlan(els, id);
        if (plan) els = applyFoldPatches(els, plan.patches);
      }
      const titles = new Set((b.added as El[]).filter((e) => typeof e.customData?.mydrawZoneTitle === "string" && foldIds.includes(e.customData.mydrawZoneTitle as string)).map((e) => e.id));
      b.added = (els as unknown as El[]).map((e) => (titles.has(e.id) ? fitTexts([{ ...e, originalText: (e as El & { text: string }).text } as El])[0] : e));
    }
    // Layers and tags (item 22) on nodes and zones.
    b.added = stampDiagramLayers(api, b.added, [...spec.nodes, ...(spec.zones ?? [])]);
    // Pins (shared/pin.ts): spec nodes/zones with pinned, and on a rebuild whatever was pinned before;
    // a rebuild keeps those where they were.
    const pinnedIds = new Set([...spec.nodes, ...(spec.zones ?? [])].filter((x) => x.pinned).map((x) => x.id));
    const oldPinned = new Map((replace?.elements ?? []).filter(isPinned).map((e) => [e.id, e]));
    for (const id of oldPinned.keys()) pinnedIds.add(id);
    if (pinnedIds.size) {
      b.added = b.added.map((e) => (pinnedIds.has(e.id) ? ({ ...e, customData: withPin(e.customData, true) } as El) : e));
      if (oldPinned.size) {
        b.added = keepPinnedPlaces(b.added, oldPinned, api.getAppState());
        (b.result as Record<string, unknown>).kept = [...oldPinned.keys()].filter((id) => b.added.some((e) => e.id === id));
      }
    }
    // keepPositions (re-import, code pane): nodes and zones that were there before go back to where the
    // user left them (zones with their contents first); new ones keep the layout's place; zones grow to fit.
    if (replace && keepPositions) {
      const specIds = new Set([...spec.nodes.map((n) => n.id), ...(spec.zones ?? []).map((z) => z.id)]);
      // Pinned ones too: zone fitting after the pinned pass may have nudged them.
      const was = new Map(replace.elements.filter((e) => specIds.has(e.id)).map((e) => [e.id, e]));
      b.added = fitZonesToContents(keepPinnedPlaces(b.added, was, api.getAppState()));
      (b.result as Record<string, unknown>).keptPositions = [...was.keys()].filter((id) => b.added.some((e) => e.id === id)).length;
    }
    if (replace) commitReplace(api, replace.elements, b.added);
    else commit(api, [], b.added);
    // Files after the scene update, so Excalidraw starts loading them (see CLAUDE.md).
    if (b.files.length) api.addFiles(b.files);
    for (const n of spec.nodes) {
      const def = n.component ? findComponent(getComponents(api), n.component) : undefined;
      if (def) addComponentFilesFor(api, def);
    }
    if (zoom) api.scrollToContent(b.added as ExcalidrawElement[], { fitToContent: true, animate: false });
    const timings = (b.result as { timings?: Record<string, number> }).timings;
    if (timings) timings.total = Math.round(performance.now() - tStart);
    return b.result;
  }

  function addRawFiles(api: ExcalidrawImperativeAPI, files: unknown) {
    if (!files || typeof files !== "object") return;
    const now = Date.now();
    const list = Object.entries(files as Record<string, Params>).map(([id, f]) =>
      trueColorFile({
        id: (f.id ?? id) as BinaryFileData["id"],
        dataURL: String(f.dataURL) as BinaryFileData["dataURL"],
        mimeType: String(f.mimeType ?? "image/png") as BinaryFileData["mimeType"],
        created: now,
        lastRetrieved: now,
      }),
    );
    if (list.length) api.addFiles(list);
  }

  /**
   * Snapshot of the target drawing's element versions before a command; the returned function
   * reports what the command touched on the activity bus (web/src/activityBus.ts). Display only.
   */
  function watchActivity(p: Params): ((method: string) => void) | null {
    let tabId: string;
    try {
      tabId = resolveTab(p.drawing);
    } catch {
      return null;
    }
    const api = host.api(tabId);
    if (!api) return null;
    const start = Date.now();
    const before = versionsOf(api.getSceneElementsIncludingDeleted() as unknown as ActivityEl[]);
    return (method) => {
      try {
        // What the user dragged or typed in meanwhile is theirs, not Claude's.
        const changes = diffScene(before, api.getSceneElementsIncludingDeleted() as unknown as ActivityEl[], userTouchedSince(tabId, start));
        emitActivity(tabId, method, changes);
      } catch (e) {
        console.warn("[mydraw] agent activity", e);
      }
    };
  }

  return (cmd: AgentCommand): void => {
    chain = chain.then(async () => {
      // The main process has already given up on expired commands: never run them late.
      if (Date.now() > cmd.deadline) {
        reply({ id: cmd.id, ok: false, error: `${cmd.method} expired before it could run` });
        return;
      }
      let timer: number | undefined;
      let running: Promise<unknown> = Promise.resolve();
      try {
        const expired = new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error(`${cmd.method} timed out`)), cmd.deadline - Date.now());
        });
        const watch = cmd.quiet ? null : watchActivity(cmd.params ?? {});
        running = exec(cmd.method, cmd.params ?? {});
        const result = await Promise.race([running, expired]);
        // Before the reply, so the Ask box sees the changes before the tool's result.
        watch?.(cmd.method);
        reply({ id: cmd.id, ok: true, result });
      } catch (e) {
        reply({ id: cmd.id, ok: false, error: e instanceof Error ? e.message : String(e) });
      } finally {
        window.clearTimeout(timer);
      }
      // A command that timed out is answered but may still be changing the drawing: the next one
      // waits for it, so two never run at once (one call = one undo step).
      await running.catch(() => undefined);
    });
  };
}

// ---------- flows (item 29) ----------

/** Agent steps -> flow steps: ids (or nodes), caption, camera, sub (a flow name or id). */
function parseFlowSteps(raw: unknown[], flows: readonly Flow[]): FlowStep[] {
  return raw.map((r, i) => {
    if (!r || typeof r !== "object") throw new Error(`step ${i + 1} must be {caption, ids, camera?, sub?}`);
    const s = r as Params;
    const ids = s.ids ?? s.nodes;
    if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")) throw new Error(`step ${i + 1}: ids must be a list of element ids (nodes, zones, arrows)`);
    if (s.camera !== undefined && s.camera !== "fit" && s.camera !== "keep") throw new Error(`step ${i + 1}: camera must be fit or keep`);
    let sub: string | undefined;
    if (typeof s.sub === "string" && s.sub.trim()) {
      const f = findFlow(flows, s.sub);
      if (!f) throw new Error(`step ${i + 1}: no flow "${s.sub}" to open (set the detailed flow first)`);
      sub = f.id;
    }
    return { caption: typeof s.caption === "string" ? s.caption : "", ids: ids as string[], camera: s.camera === "keep" ? "keep" : "fit", ...(sub ? { sub } : {}) };
  });
}

/**
 * build_diagram's flows: a flow from the numbered edge steps (named after the diagram; a rebuild
 * replaces it) and the named `flows` given (steps name node / zone / edge ids). Returns their names.
 */
function diagramFlows(api: ExcalidrawImperativeAPI, title: string | undefined, captions: readonly string[] | undefined, raw: unknown): string[] {
  let flows = getFlows(api);
  const made: string[] = [];
  const auto = flowFromStepBadges(api.getSceneElements() as unknown as SceneEl[], `${title?.trim() || "Diagram"} steps`, captions ?? []);
  if (auto) {
    flows = upsertFlow(flows, auto).flows;
    made.push(auto.name);
  }
  if (raw !== undefined) {
    if (!Array.isArray(raw)) throw new Error("flows must be a list of {name, steps: [{caption, ids, camera?, sub?}]}");
    // Detailed flows may be listed after the flow that opens them: names first, then steps.
    for (const f of raw as Params[]) if (typeof f?.name === "string" && f.name.trim()) flows = upsertFlow(flows, { name: f.name.trim(), steps: findFlow(flows, f.name)?.steps ?? [] }).flows;
    for (const f of raw as Params[]) {
      if (typeof f?.name !== "string" || !f.name.trim()) throw new Error("each flow needs a name");
      if (!Array.isArray(f.steps)) throw new Error(`flow "${f.name}": steps must be a list`);
      flows = upsertFlow(flows, { name: f.name.trim(), steps: parseFlowSteps(f.steps, flows) }).flows;
      made.push(f.name.trim());
    }
  }
  if (made.length) setFlows(api, normalizeFlows(flows));
  return made;
}
