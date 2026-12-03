// Image to diagram (plan-upgrades item 17), pure parts: the picture an Ask run sends to Claude (a
// pasted / dropped file, an image element of the drawing, or one picked in the Import dialog), how
// it is checked, and the `--input-format=stream-json` user message that carries it as an image
// content block (the installed claude CLI accepts one: checked 2026-12-03 with claude 2.1.335).
// The renderer shrinks and encodes the picture (web/src/imageToDiagram.ts); tests in
// tests/imageInput.test.ts.

/** Image types Claude reads. SVGs are rasterised to PNG before they get here. */
export const ASK_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export type AskImageType = (typeof ASK_IMAGE_TYPES)[number];

/** Longest side sent to Claude: larger pictures are scaled down (Claude reads about this much detail). */
export const ASK_IMAGE_MAX_SIDE = 1568;
/** Base64 characters at most (the API takes up to 5 MB per image). */
export const ASK_IMAGE_MAX_B64 = 5_000_000;

export interface AskImage {
  mediaType: AskImageType;
  /** Base64, no data: prefix. */
  data: string;
  width?: number;
  height?: number;
  /** The image element it came from, when it is in the drawing (the diagram is built beside it). */
  sourceId?: string;
  /** Where that element is (scene px), for "build it to the right". */
  bounds?: { x: number; y: number; width: number; height: number };
  /** File name (Import dialog, drop), for the box. */
  name?: string;
}

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** `data:image/png;base64,...` -> its type and base64, or null when it is not a picture Claude reads. */
export function parseImageDataUrl(url: string): { mediaType: AskImageType; data: string } | null {
  const m = /^data:([a-z/+.-]+)(?:;[^;,]*)*;base64,(.*)$/i.exec(url);
  if (!m) return null;
  const type = m[1].toLowerCase() === "image/jpg" ? "image/jpeg" : m[1].toLowerCase();
  if (!(ASK_IMAGE_TYPES as readonly string[]).includes(type)) return null;
  return { mediaType: type as AskImageType, data: m[2] };
}

/** Checks an image from the renderer; throws a message for the user when it can't be sent. */
export function normalizeAskImage(raw: unknown): AskImage {
  if (!raw || typeof raw !== "object") throw new Error("invalid image");
  const r = raw as Record<string, unknown>;
  if (!(ASK_IMAGE_TYPES as readonly unknown[]).includes(r.mediaType)) throw new Error("Claude reads PNG, JPEG, GIF and WebP pictures only.");
  const data = typeof r.data === "string" ? r.data : "";
  if (!data || !B64.test(data.slice(0, 4096)) || !B64.test(data.slice(-4096))) throw new Error("invalid image data");
  if (data.length > ASK_IMAGE_MAX_B64) throw new Error("That picture is too large to send to Claude (5 MB at most).");
  const b = r.bounds as Record<string, unknown> | undefined;
  const bounds = b && typeof b === "object" ? { x: num(b.x), y: num(b.y), width: num(b.width), height: num(b.height) } : undefined;
  return {
    mediaType: r.mediaType as AskImageType,
    data,
    ...(num(r.width) ? { width: Math.round(num(r.width)!) } : {}),
    ...(num(r.height) ? { height: Math.round(num(r.height)!) } : {}),
    ...(typeof r.sourceId === "string" && r.sourceId && r.sourceId.length <= 200 ? { sourceId: r.sourceId } : {}),
    ...(bounds && bounds.x !== undefined && bounds.y !== undefined && bounds.width !== undefined && bounds.height !== undefined
      ? { bounds: { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) } }
      : {}),
    ...(typeof r.name === "string" && r.name ? { name: r.name.slice(0, 120) } : {}),
  };
}

/** The size a picture is sent at: the longest side at most `max`, never enlarged. */
export function fitImageSize(width: number, height: number, max = ASK_IMAGE_MAX_SIDE): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const k = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/**
 * The one line `claude -p --input-format=stream-json` reads from stdin: a user message with the
 * text and the picture as an image content block.
 */
export function imageUserMessage(text: string, image: AskImage): string {
  return (
    JSON.stringify({
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: image.mediaType, data: image.data } },
          { type: "text", text },
        ],
      },
    }) + "\n"
  );
}

/** Where the rebuilt diagram goes: to the right of the source image, top-aligned. */
export function besideImage(bounds: AskImage["bounds"], gap = 120): { x: number; y: number } | null {
  return bounds ? { x: bounds.x + bounds.width + gap, y: bounds.y } : null;
}
