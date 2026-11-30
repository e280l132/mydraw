// Replace shape, keep connections: where the new shape or icon goes. Pure; tests/replaceShape.test.ts.
import type { Box } from "./geometry";

/** The new unit's box: centred where the old one was, at the old size (`keep`) or its own natural size. */
export function replacementBox(old: Box, natural: { width: number; height: number }, keep: boolean): Box {
  const width = keep ? old.width : natural.width;
  const height = keep ? old.height : natural.height;
  return { x: old.x + old.width / 2 - width / 2, y: old.y + old.height / 2 - height / 2, width, height };
}

/** customData keys that describe the OLD unit's kind (an icon, a drawn shape): never carried to the new one. */
export const UNIT_KIND_KEYS = new Set(["mydrawNode", "mydrawStencil", "mydrawStencilName", "mydrawShape", "mydrawIconColor", "mydrawOriginalSvg", "mydrawOriginalImage", "mydrawIconSketch", "mydrawSubtitle"]);

/** Properties, zone, kind, role, pin, diagram membership: what the new unit inherits. */
export function carriedData(data: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data ?? {}).filter(([k]) => !UNIT_KIND_KEYS.has(k)));
}
