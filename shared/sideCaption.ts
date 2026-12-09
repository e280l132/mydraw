// Captions beside an icon (pure, tests/sideCaption.test.ts). An icon node normally has its caption under
// the icon; build_diagram node `labelPosition: "right" | "left"` puts it beside the icon instead (icon +
// text rows, a load balancer with its name and host next to it). The caption stays Excalidraw bound text
// of the node's container, so labels, arrows and editing work as before; the container stores
// customData.mydrawCaptionSide and Excalidraw's computeBoundTextPosition (patched, scripts/excalidrawPatch.mjs
// "side captions") asks `sideCaptionAt` where the text goes, so it stays beside the icon on move, resize and edit.

export const CAPTION_SIDE_KEY = "mydrawCaptionSide";

export const LABEL_POSITIONS = ["below", "right", "left"] as const;
export type LabelPosition = (typeof LABEL_POSITIONS)[number];

/** Stored on the container: which side the caption is on and how far from that edge the icon area reaches. */
export interface CaptionSide {
  side: "right" | "left";
  /** Width from the container's icon-side edge to where the text starts (icon plus padding and gap). */
  inset: number;
}

/** Padding around an icon with a side caption, and the gap between icon and text. */
export const SIDE_PAD = { x: 8, y: 6, gap: 10 };
/** The same inside a card. */
export const SIDE_CARD_PAD = { x: 14, y: 10, gap: 12 };

/** Size of an icon node with its caption beside the icon, and where the text starts. */
export function sideNodeSize(iw: number, ih: number, caption: { width: number; height: number } | null, card = false): { width: number; height: number; inset: number } {
  const p = card ? SIDE_CARD_PAD : SIDE_PAD;
  const inset = p.x + iw + (caption ? p.gap : 0);
  return {
    width: inset + (caption ? caption.width + p.x : 0) + (caption ? 0 : p.x),
    height: Math.max(ih, caption?.height ?? 0) + p.y * 2,
    inset,
  };
}

export function captionSideOf(customData: unknown): CaptionSide | null {
  const v = (customData as Record<string, unknown> | null | undefined)?.[CAPTION_SIDE_KEY] as Partial<CaptionSide> | undefined;
  if (!v || (v.side !== "right" && v.side !== "left") || typeof v.inset !== "number" || !Number.isFinite(v.inset)) return null;
  return { side: v.side, inset: v.inset };
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  customData?: unknown;
}

/**
 * Top-left of a side caption: beside the icon, vertically centred in the container. Null for a container
 * without a side caption (Excalidraw then places the text as usual).
 */
export function sideCaptionAt(container: Box, text: { width: number; height: number }): { x: number; y: number } | null {
  const s = captionSideOf(container.customData);
  if (!s) return null;
  const y = container.y + (container.height - text.height) / 2;
  const x = s.side === "right" ? container.x + s.inset : container.x + container.width - s.inset - text.width;
  return { x, y };
}

/** Where the icon goes in a node with a side caption (top-left). */
export function sideIconAt(box: { x: number; y: number; width: number; height: number }, iw: number, ih: number, side: "right" | "left", card = false): { x: number; y: number } {
  const p = card ? SIDE_CARD_PAD : SIDE_PAD;
  return { x: side === "right" ? box.x + p.x : box.x + box.width - p.x - iw, y: box.y + (box.height - ih) / 2 };
}
