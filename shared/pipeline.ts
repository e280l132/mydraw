// Element pipeline (plan-upgrades item 8): the pure part. Later features plug "stages" into ONE
// per-element hook (web/src/elementPipeline.ts) instead of each patching Excalidraw on its own:
// - skip(el): the element is not drawn, not hit-tested, not selectable, not exported
//   (hidden layers, folded zones, arrows an animation overlay draws).
// - opacity(el): a factor 0..1 on the element's own opacity (path tracing dims the rest).
// - wrap: draws around the element (shadows and gradients), outermost first.
// - after(el): decorations drawn after the element (data badges).
// Stages run in `order` (lower first; ties by registration). Everything here is plain data so it can
// be tested without a canvas.

export interface PipelineEl {
  id: string;
  type: string;
  isDeleted?: boolean;
  containerId?: string | null;
  boundElements?: readonly { id: string; type: string }[] | null;
  customData?: Record<string, unknown> | null;
}

export interface StageBase<E extends PipelineEl = PipelineEl> {
  /** Unique name; registering the same id again replaces the old stage. */
  id: string;
  /** Lower runs first (default 100). Wrap stages: lower = outermost. */
  order?: number;
  /** `info.exporting`: an export, not the screen (hidden layers: an export may ask for every layer). */
  skip?(el: E, info?: DrawInfo): boolean;
  /** Drawn but never hit: not clickable, hoverable or marquee-selected (locked layers). */
  noHit?(el: E): boolean;
  /** Factor on the element's opacity, 0..1; null/undefined = leave it. `info.exporting`: an export, not the screen. */
  opacity?(el: E, info?: DrawInfo): number | null | undefined;
}

/** Where an element is being drawn. */
export interface DrawInfo {
  /** An export (exportToCanvas / exportToSvg: files, previews, thumbnails, minimap), not the screen. */
  exporting: boolean;
}

/** Stages sorted by order, then by registration (stable). */
export function orderStages<S extends { order?: number }>(stages: readonly S[]): S[] {
  return stages
    .map((s, i) => ({ s, i }))
    .sort((a, b) => (a.s.order ?? 100) - (b.s.order ?? 100) || a.i - b.i)
    .map((x) => x.s);
}

/** Replace a stage with the same id (kept at the old position) or append. */
export function withStage<S extends { id: string }>(stages: readonly S[], stage: S): S[] {
  const i = stages.findIndex((s) => s.id === stage.id);
  if (i < 0) return [...stages, stage];
  const out = [...stages];
  out[i] = stage;
  return out;
}

export const withoutStage = <S extends { id: string }>(stages: readonly S[], id: string): S[] => stages.filter((s) => s.id !== id);

/** Any stage skips the element. A throwing stage counts as "draw it" (never lose elements to a bug). */
export function isSkipped<E extends PipelineEl>(stages: readonly StageBase<E>[], el: E, info?: DrawInfo): boolean {
  for (const s of stages) {
    if (!s.skip) continue;
    try {
      if (s.skip(el, info)) return true;
    } catch {
      // ignore a broken stage
    }
  }
  return false;
}

/** Any stage keeps the element from being hit (a throwing stage counts as "hit it"). */
export function isUnhittable<E extends PipelineEl>(stages: readonly StageBase<E>[], el: E): boolean {
  for (const s of stages) {
    if (!s.noHit) continue;
    try {
      if (s.noHit(el)) return true;
    } catch {
      // ignore a broken stage
    }
  }
  return false;
}

/** Product of every stage's opacity factor, clamped to 0..1; 1 when none applies. */
export function opacityFactor<E extends PipelineEl>(stages: readonly StageBase<E>[], el: E, info?: DrawInfo): number {
  let f = 1;
  for (const s of stages) {
    if (!s.opacity) continue;
    let v: number | null | undefined;
    try {
      v = s.opacity(el, info);
    } catch {
      v = null;
    }
    if (typeof v === "number" && Number.isFinite(v)) f *= Math.min(1, Math.max(0, v));
  }
  return f;
}

/**
 * The ids hidden together with `ids`: a hidden container hides its bound label; a hidden label alone
 * does not hide its container. Arrows bound to a hidden element stay (their owner decides).
 */
export function withLabels(ids: Iterable<string>, elements: readonly PipelineEl[]): Set<string> {
  const out = new Set(ids);
  for (const e of elements) if (e.containerId && out.has(e.containerId)) out.add(e.id);
  return out;
}

/** A skip stage for a fixed id set (labels of hidden containers included). */
export function idSetStage(id: string, ids: Iterable<string>, elements: readonly PipelineEl[] = [], order?: number): StageBase {
  const set = withLabels(ids, elements);
  return { id, order, skip: (el) => set.has(el.id) };
}

/** Elements left after the skip stages (exports, minimap, thumbnails). */
export function visibleOf<E extends PipelineEl>(stages: readonly StageBase<E>[], elements: readonly E[], info?: DrawInfo): E[] {
  if (!stages.some((s) => s.skip)) return [...elements];
  return elements.filter((e) => !isSkipped(stages, e, info));
}

/** Selected ids that a skip stage hides or a noHit stage keeps from being picked (to deselect them). */
export function hiddenSelected<E extends PipelineEl>(stages: readonly StageBase<E>[], elements: readonly E[], selected: Readonly<Record<string, boolean>>): string[] {
  if (!stages.some((s) => s.skip || s.noHit)) return [];
  return elements.filter((e) => selected[e.id] && !e.isDeleted && (isSkipped(stages, e) || isUnhittable(stages, e))).map((e) => e.id);
}
