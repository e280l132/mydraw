// Element pipeline (plan-upgrades item 8). Excalidraw's two per-element renderers are patched
// (scripts/excalidrawPatch.mjs, "element pipeline") to hand an element to this module when it wants it:
// - canvas `renderElement(element, elementsMap, allElementsMap, rc, context, renderConfig, appState)`
//   = the static scene on screen AND exportToCanvas (PNG/JPG/WebP/PPTX, thumbnails, presentation);
// - SVG `renderElementToSvg(element, elementsMap, rsvg, svgRoot, files, offsetX, offsetY, renderConfig)`
//   = exportToSvg (SVG, HTML, PDF).
// Two more patches ask `globalThis.__mydrawHitFilter(el)` (true = ignore): Excalidraw's
// `getElementsAtPosition` (click, hover, double-click) and `getElementsWithinSelection` (marquee).
// Select all / undo can still select a hidden element: App's onChange deselects it (`hiddenSelection`).
//
// Stages (shared/pipeline.ts for the pure rules), in order: skip -> opacity -> wrap (shadows and
// gradients, web/src/shadowRender.ts) -> the element itself -> after (decorations). Installed on import;
// main.tsx imports this module before anything renders (the app and the headless CLI).
import { hiddenSelected, isSkipped, isUnhittable, opacityFactor, orderStages, visibleOf, withStage, withoutStage, type PipelineEl, type StageBase } from "../../shared/pipeline";

export type El = PipelineEl & { opacity?: number; version?: number; versionNonce?: number };
type AnyFn = (...args: unknown[]) => unknown;

/** What a canvas `after` stage gets: the context Excalidraw draws on and how scene coords map onto it. */
export interface CanvasInfo {
  ctx: CanvasRenderingContext2D;
  /** Scene -> context: the context draws scene point (x, y) at (x + scrollX, y + scrollY). */
  scrollX: number;
  scrollY: number;
  /** True for exports (exportToCanvas), false for the on-screen static canvas. */
  exporting: boolean;
  renderConfig: unknown;
  appState: unknown;
}

/** What an SVG `after` stage gets: the group Excalidraw appends to and the scene -> SVG offset (draw scene point (x, y) at (x + offsetX, y + offsetY)). */
export interface SvgInfo {
  root: SVGElement;
  offsetX: number;
  offsetY: number;
  renderConfig: unknown;
}

export interface RenderStage extends StageBase<El> {
  /** Draws around the element: call `next(args)` (args may be changed) to draw the rest of the chain. */
  wrap?: {
    wants(el: El): boolean;
    canvas(next: AnyFn, args: unknown[]): unknown;
    svg(next: AnyFn, args: unknown[]): unknown;
  };
  after?: {
    canvas?(el: El, info: CanvasInfo): void;
    svg?(el: El, info: SvgInfo): void;
  };
}

interface Hook {
  wants(el: El): boolean;
  run(fn: AnyFn, args: unknown[]): unknown;
}

declare global {
  // eslint-disable-next-line no-var
  var __mydrawRender: Hook | undefined;
  // eslint-disable-next-line no-var
  var __mydrawSvgRender: Hook | undefined;
  // eslint-disable-next-line no-var
  var __mydrawHitFilter: ((el: El) => boolean) | undefined;
  // eslint-disable-next-line no-var
  var __mydrawPipelineStats: { skipped: number; svgSkipped: number; after: number; svgAfter: number; dimmed: number; hitFiltered: number; dimmedIds?: Set<string> } | undefined;
}

const stats = (globalThis.__mydrawPipelineStats ??= { skipped: 0, svgSkipped: 0, after: 0, svgAfter: 0, dimmed: 0, hitFiltered: 0 });
// Ids drawn dimmed since the last `changed()` (tests read it: what a trace dims on screen).
stats.dimmedIds = new Set<string>();

let stages: RenderStage[] = [];
let hasSkip = false;
let hasNoHit = false;
let hasOpacity = false;
let afterCanvas: RenderStage[] = [];
let afterSvg: RenderStage[] = [];
let wraps: RenderStage[] = [];
let depth = 0;
const listeners = new Set<() => void>();

function rebuild() {
  const ordered = orderStages(stages);
  hasSkip = ordered.some((s) => s.skip);
  hasNoHit = ordered.some((s) => s.noHit);
  hasOpacity = ordered.some((s) => s.opacity);
  afterCanvas = ordered.filter((s) => s.after?.canvas);
  afterSvg = ordered.filter((s) => s.after?.svg);
  wraps = ordered.filter((s) => s.wrap);
  stages = ordered;
}

/** Register (or replace, by id) a stage. Returns a function that removes it. */
export function registerStage(stage: RenderStage): () => void {
  stages = withStage(stages, stage);
  rebuild();
  changed();
  return () => unregisterStage(stage.id);
}

export function unregisterStage(id: string) {
  if (!stages.some((s) => s.id === id)) return;
  stages = withoutStage(stages, id);
  rebuild();
  changed();
}

/** Tell the app a stage's answers changed (repaint every drawing, deselect what became hidden). */
export function changed() {
  stats.dimmedIds?.clear();
  for (const l of listeners) l();
}

export function onPipelineChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The element is hidden by a skip stage. */
export const isHidden = (el: El): boolean => hasSkip && !el.isDeleted && isSkipped(stages, el);
/** The element is drawn but cannot be hit (a locked layer). */
export const isUnhit = (el: El): boolean => hasNoHit && !el.isDeleted && isUnhittable(stages, el);

/** `elements` without hidden ones (exports, minimap, thumbnails, our own hit tests). */
export function visibleElements<E extends El>(elements: readonly E[], info?: { exporting: boolean }): E[] {
  return hasSkip ? visibleOf(stages as unknown as StageBase<E>[], elements, info) : (elements as E[]);
}

/** Selected ids that are hidden (App deselects them). */
export const hiddenSelection = (elements: readonly El[], selected: Readonly<Record<string, boolean>>): string[] => hiddenSelected(stages, elements, selected);

export const stageIds = () => stages.map((s) => s.id);

// ---------- dimmed copies ----------
// A dimmed element is drawn as a copy with a lower opacity. Excalidraw caches each element's canvas by
// the element object and its version, so the copy is memoised per element, version and factor.
const dimmed = new WeakMap<object, { key: string; copy: El }>();
function dimmedCopy(el: El, f: number): El {
  const key = `${el.version}:${el.versionNonce}:${f}`;
  const hit = dimmed.get(el);
  if (hit && hit.key === key) return hit.copy;
  const copy = { ...el, opacity: Math.round((el.opacity ?? 100) * f) };
  dimmed.set(el, { key, copy });
  return copy;
}

const wants = (el: El) => depth === 0 && !!el && (hasSkip || hasOpacity || afterCanvas.length > 0 || afterSvg.length > 0 || wraps.some((s) => s.wrap!.wants(el)));

/** Draw `args` through the wrap stages that want the element, then the renderer itself. */
function chain(fn: AnyFn, args: unknown[], kind: "canvas" | "svg"): unknown {
  const el = args[0] as El;
  let draw: AnyFn = (...a: unknown[]) => {
    depth++;
    try {
      return fn(...a);
    } finally {
      depth--;
    }
  };
  const want = wraps.filter((s) => s.wrap!.wants(el));
  for (let i = want.length - 1; i >= 0; i--) {
    const inner = draw;
    const w = want[i].wrap!;
    draw = (...a: unknown[]) => (kind === "canvas" ? w.canvas(inner, a) : w.svg(inner, a));
  }
  return draw(...args);
}

function prepare(args: unknown[], kind: "canvas" | "svg"): unknown[] | null {
  const el = args[0] as El;
  // SVG is only drawn for exports; on canvas, renderConfig.isExporting tells exports from the screen.
  const exporting = kind === "svg" || !!(args[5] as { isExporting?: boolean } | undefined)?.isExporting;
  if (hasSkip && isSkipped(stages, el, { exporting })) return null;
  if (!hasOpacity) return args;
  const f = opacityFactor(stages, el, { exporting });
  if (f >= 1) return args;
  stats.dimmed++;
  stats.dimmedIds?.add(el.id);
  return [dimmedCopy(el, f), ...args.slice(1)];
}

globalThis.__mydrawRender = {
  wants,
  run(fn, args) {
    const a = prepare(args, "canvas");
    if (!a) {
      stats.skipped++;
      return undefined;
    }
    const out = chain(fn, a, "canvas");
    if (afterCanvas.length) {
      const el = args[0] as El;
      const [, , , , ctx, renderConfig, appState] = a as [unknown, unknown, unknown, unknown, CanvasRenderingContext2D, { isExporting?: boolean }, { scrollX: number; scrollY: number }];
      const info: CanvasInfo = { ctx, scrollX: appState.scrollX, scrollY: appState.scrollY, exporting: !!renderConfig?.isExporting, renderConfig, appState };
      for (const s of afterCanvas) {
        ctx.save();
        try {
          s.after!.canvas!(el, info);
          stats.after++;
        } catch (e) {
          console.warn(`mydraw: pipeline stage "${s.id}" failed`, e);
        } finally {
          ctx.restore();
        }
      }
    }
    return out;
  },
};

globalThis.__mydrawSvgRender = {
  wants,
  run(fn, args) {
    const a = prepare(args, "svg");
    if (!a) {
      stats.svgSkipped++;
      return undefined;
    }
    const out = chain(fn, a, "svg");
    if (afterSvg.length) {
      const el = args[0] as El;
      const [, , , root, , offsetX, offsetY, renderConfig] = a as [unknown, unknown, unknown, SVGElement, unknown, number, number, unknown];
      for (const s of afterSvg) {
        try {
          // Excalidraw passes the element's own SVG position (el.x + export offset); stages get the
          // scene -> SVG offset, like `scrollX` on canvas, so they can draw at `sceneX + offsetX`.
          s.after!.svg!(el, { root, offsetX: offsetX - ((el as { x?: number }).x ?? 0), offsetY: offsetY - ((el as { y?: number }).y ?? 0), renderConfig });
          stats.svgAfter++;
        } catch (e) {
          console.warn(`mydraw: pipeline stage "${s.id}" failed`, e);
        }
      }
    }
    return out;
  },
};

globalThis.__mydrawHitFilter = (el: El) => {
  if (!isHidden(el) && !isUnhit(el)) return false;
  stats.hitFiltered++;
  return true;
};
