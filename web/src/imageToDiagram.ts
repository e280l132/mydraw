// Image to diagram, renderer side: turns a picture (an image element of the
// drawing, a pasted / dropped file, a file picked in the Import dialog) into the `AskImage` an Ask
// run sends to Claude (scaled to at most ASK_IMAGE_MAX_SIDE, SVG rasterised, PNG or JPEG), and
// puts a picked picture into the drawing (one undo step) so the diagram is built beside it.
// MCP get_image (web/src/agent/executor.ts) reads images through `elementPicture` too.
import { convertToExcalidrawElements, getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, ExcalidrawImageElement, FileId } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, DataURL, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { ASK_IMAGE_MAX_B64, ASK_IMAGE_MAX_SIDE, fitImageSize, parseImageDataUrl, type AskImage } from "../../shared/imageInput";
import { commitElements } from "./uiActions";

type El = ExcalidrawElement;

/** An image element that is a picture (not a stencil icon or an icon node's image). */
export function isPicture(el: El | undefined): el is ExcalidrawImageElement {
  return !!el && el.type === "image" && !el.isDeleted && !!(el as ExcalidrawImageElement).fileId && !el.customData?.mydrawStencil && !el.customData?.mydrawNode && !el.customData?.mydrawPaper;
}

/** The one picture selected (alone), or null. */
export function selectedPicture(api: ExcalidrawImperativeAPI): ExcalidrawImageElement | null {
  const sel = api.getAppState().selectedElementIds;
  const picked = api.getSceneElements().filter((e) => sel[e.id]);
  return picked.length === 1 && isPicture(picked[0]) ? picked[0] : null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("could not read that picture"));
    img.src = src;
  });
}

/**
 * A data URL as Claude gets it: at most `max` px on the longest side; PNG / JPEG / GIF / WebP that
 * fit are sent as they are, anything else (SVG, BMP, larger pictures) is drawn onto a canvas.
 */
export async function pictureForClaude(dataURL: string, max = ASK_IMAGE_MAX_SIDE): Promise<Pick<AskImage, "mediaType" | "data" | "width" | "height">> {
  const img = await loadImage(dataURL);
  const w0 = img.naturalWidth || img.width || 1;
  const h0 = img.naturalHeight || img.height || 1;
  const direct = parseImageDataUrl(dataURL);
  if (direct && Math.max(w0, h0) <= max && direct.data.length <= ASK_IMAGE_MAX_B64) return { ...direct, width: w0, height: h0 };
  const { width, height } = fitImageSize(w0, h0, max);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  // Transparent pictures (SVG diagrams) read better on white.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const photo = direct?.mediaType === "image/jpeg";
  let out = parseImageDataUrl(canvas.toDataURL(photo ? "image/jpeg" : "image/png", 0.9))!;
  if (out.data.length > ASK_IMAGE_MAX_B64) out = parseImageDataUrl(canvas.toDataURL("image/jpeg", 0.8))!;
  if (out.data.length > ASK_IMAGE_MAX_B64) throw new Error("That picture is too large to send to Claude.");
  return { ...out, width, height };
}

/** The picture of an image element (or an icon node's image) as Claude gets it, with where it sits. */
export async function elementPicture(api: ExcalidrawImperativeAPI, el: ExcalidrawImageElement, max = ASK_IMAGE_MAX_SIDE): Promise<AskImage> {
  const file = el.fileId ? api.getFiles()[el.fileId] : undefined;
  if (!file?.dataURL) throw new Error(`the picture of "${el.id}" is not loaded`);
  const pic = await pictureForClaude(file.dataURL, max);
  return { ...pic, sourceId: el.id, bounds: { x: Math.round(el.x), y: Math.round(el.y), width: Math.round(el.width), height: Math.round(el.height) } };
}

/** A File (paste / drop) as a data URL. */
export function fileDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("could not read that file"));
    r.readAsDataURL(file);
  });
}

/** The first picture in a paste / drop, or null. */
export function pictureFile(items: DataTransfer | null): File | null {
  if (!items) return null;
  for (const f of Array.from(items.files ?? [])) if (f.type.startsWith("image/")) return f;
  for (const it of Array.from(items.items ?? [])) if (it.kind === "file" && it.type.startsWith("image/")) return it.getAsFile();
  return null;
}

async function sha1(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Puts a picture into the drawing right of what is there (at most 800 px wide), one undo step, and
 * selects it. Returns the new image element.
 */
export async function insertPicture(api: ExcalidrawImperativeAPI, dataURL: string, name = ""): Promise<ExcalidrawImageElement> {
  const img = await loadImage(dataURL);
  const { width, height } = fitImageSize(img.naturalWidth || 400, img.naturalHeight || 300, 800);
  const live = api.getSceneElements();
  const [, minY, maxX] = live.length ? getCommonBounds(live) : [0, 300, -120];
  const mime = /^data:([^;,]+)/.exec(dataURL)?.[1] ?? "image/png";
  const fileId = (await sha1(dataURL)) as FileId;
  const [el] = convertToExcalidrawElements([{ type: "image", fileId, x: Math.round(maxX + 120), y: Math.round(live.length ? minY : 300), width, height, customData: name ? { mydrawPictureName: name } : undefined }], {
    regenerateIds: true,
  }) as ExcalidrawImageElement[];
  commitElements(api, [], [el], { selectedElementIds: { [el.id]: true } } as never);
  // Files after the scene: Excalidraw only loads files added while an element references them.
  api.addFiles([{ id: fileId, mimeType: mime as BinaryFileData["mimeType"], dataURL: dataURL as DataURL, created: Date.now() }]);
  return el;
}
