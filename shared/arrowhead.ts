// Arrowhead size follows the stroke width (pure, tests/arrowhead.test.ts). Excalidraw draws every head at
// a fixed size, so a thick arrow got a thin little head. Its `getArrowheadPoints` is patched
// (scripts/excalidrawPatch.mjs, `patchArrowheadSize`) to multiply the size by `arrowheadScale(element)`,
// installed as `globalThis.__mydrawHeadScale` by web/src/headRender.ts. Canvas, SVG and bounds all go
// through that function, so every export follows; web/src/FlowOverlay.tsx uses the same factor.

/** Stroke width up to which heads keep Excalidraw's size (its default thin = 1, bold = 2). */
export const HEAD_BASE_WIDTH = 2;
/** Growth of the head per px of stroke width above the base, as a fraction of its normal size. */
export const HEAD_GROWTH = 0.15;
export const HEAD_SCALE_MAX = 3;

/** Factor on the arrowhead size for a stroke width: 1 up to 2 px, then +15% per extra px, at most 3x. */
export function arrowheadScale(el: { strokeWidth?: number } | null | undefined): number {
  const w = el?.strokeWidth;
  if (typeof w !== "number" || !Number.isFinite(w) || w <= HEAD_BASE_WIDTH) return 1;
  return Math.min(HEAD_SCALE_MAX, 1 + (w - HEAD_BASE_WIDTH) * HEAD_GROWTH);
}
