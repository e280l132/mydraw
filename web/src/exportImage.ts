import { MIME_TYPES, exportToBlob, exportToCanvas, exportToSvg, getCommonBounds, serializeLibraryAsJSON } from "@excalidraw/excalidraw";
import { actionExportLayers, withActionExport } from "./actionOps";
import { customFonts } from "./fontRegistry";
import { visibleElements } from "./elementPipeline";
import { masterOf } from "../../shared/master";
import { withExportMaster } from "./masterSync";
import { withLayersExport } from "./layerOps";
import { isPlainLayers } from "../../shared/layers";
import type { ExcalidrawElement, ExcalidrawFrameLikeElement, NonDeleted } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { isPagedFormat } from "../../shared/agent";
import { toDrawio, type DrawioEl } from "../../shared/drawioWriter";
import { buildHtml, type HtmlFlow } from "../../shared/htmlExport";
import { flowSequence, stepView } from "../../shared/flows";
import { getFlows, getLayers } from "./drawingMeta";
import { withFlowExport } from "./flowPlay";
import { addFlowStyle } from "./flowRender";
import { buildPdfHtml, fitOnSlide, planPdfPages, SLIDE_SIZES, svgSize, type PdfPageSize, type SlideSize } from "../../shared/pdfLayout";
import { byPosition } from "../../shared/pageOrder";
import { inventoryRows, toCsv, toMarkdownTable } from "../../shared/inventory";
import { modelFromScene, TABLE_KEY, tableParts, toCsv as tableCsv, toMarkdown as tableMarkdown, type TableEl, type TableModel } from "../../shared/table";
import { toMermaid } from "../../shared/mermaidWriter";
import { docFromScene, type DocProse } from "../../shared/docExport";
import { extractGraph, type SceneEl } from "../../shared/sceneGraph";
import type { ExportExtension } from "../../shared/types";
import { resolveColor } from "../../shared/palettes";
import { maxShadowExtent } from "../../shared/shadow";

/** Export padding that keeps shadows inside the picture (they reach past the elements' boxes). */
const shadowPadding = (elements: readonly unknown[], padding: number) =>
  Math.max(padding, maxShadowExtent(elements as { customData?: Record<string, unknown> | null }[]));

export type ExportFormat = "png" | "jpg" | "webp" | "svg" | "html" | "pdf" | "pptx" | "drawio" | "mermaid" | "csv" | "markdown" | "doc" | "excalidrawlib";
export const EXPORT_FORMATS: readonly ExportFormat[] = ["png", "jpg", "webp", "svg", "html", "pdf", "pptx", "drawio", "mermaid", "csv", "markdown", "doc", "excalidrawlib"];
/** Formats that are text built from the diagram's structure, not a picture. */
export const TEXT_FORMATS: readonly ExportFormat[] = ["mermaid", "csv", "markdown", "excalidrawlib"];

export const FORMAT_EXTENSION: Record<ExportFormat, ExportExtension> = {
  png: "png",
  jpg: "jpg",
  webp: "webp",
  svg: "svg",
  html: "html",
  pdf: "pdf",
  pptx: "pptx",
  drawio: "drawio",
  mermaid: "mmd",
  csv: "csv",
  markdown: "md",
  // "Document this diagram" (item 16): <stem>.md + <stem>.svg. Pick it explicitly: .md alone means markdown.
  doc: "md",
  excalidrawlib: "excalidrawlib",
};

export type ExportScope = "all" | "selection" | "frame" | "frames";

export interface ExportOptions {
  format: ExportFormat;
  /** whole drawing / selection / one frame (`frameId`) / every frame (one file each, see renderFrameExports). */
  scope: ExportScope;
  /** Frame id (or name) for scope "frame". */
  frameId?: string;
  scale: 1 | 2 | 3 | 4;
  padding: number;
  background: boolean;
  darkMode: boolean;
  /** 0.1 - 1, JPG and WebP. */
  quality: number;
  /** Embed the editable scene in PNG/SVG metadata so the image can be reopened. */
  embedScene: boolean;
  /** PDF page size: fit (page = drawing), A4 or Letter (scaled to fit unless actualSize). */
  pageSize: PdfPageSize;
  /** PDF on A4/Letter at 100%, spread over as many sheets as needed. */
  actualSize: boolean;
  /** PPTX slide size. */
  slideSize: SlideSize;
  /** Document title (format doc): the drawing's title; a frame's name wins for scope frame. */
  title?: string;
  /** Master page (item 21): false leaves the title block out (default: shown). */
  master?: boolean;
  /** Layers (item 22): "visible" (default: what the screen shows), "all", or layer names / ids. */
  layers?: "visible" | "all" | string[];
  /** Click actions (item 32): hot spots, switchable layer / rule groups in the SVG (default: on for HTML). */
  actions?: boolean;
  /** PDF only: send the pages to the system print dialog instead of returning a PDF (File → Print). */
  print?: boolean;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  format: "png",
  scope: "all",
  scale: 2,
  padding: 20,
  background: true,
  darkMode: false,
  quality: 0.92,
  embedScene: false,
  pageSize: "fit",
  actualSize: false,
  slideSize: "16:9",
};

type Live = NonDeleted<ExcalidrawElement>;

export interface FrameInfo {
  id: string;
  name: string;
}

/** Frames in page order (position on the canvas, see shared/pageOrder.ts), named like Excalidraw shows them ("Frame 1" when unnamed). */
export function listFrames(api: ExcalidrawImperativeAPI): FrameInfo[] {
  const frames = (api.getSceneElements() as Live[]).filter((e) => e.type === "frame" || e.type === "magicframe");
  frames.sort(byPosition);
  return frames.map((f, i) => ({ id: f.id, name: (f as { name?: string | null }).name?.trim() || `Frame ${i + 1}` }));
}

/** Find a frame by id, exact name or case-insensitive name. */
/** Frames an export can show: not hidden by the element pipeline (`all` = the visible elements). */
function shownFrames(api: ExcalidrawImperativeAPI, all: readonly Live[]): FrameInfo[] {
  const ids = new Set(all.map((e) => e.id));
  return listFrames(api).filter((f) => ids.has(f.id));
}

export function findFrame(api: ExcalidrawImperativeAPI, ref: string): FrameInfo {
  const frames = listFrames(api);
  const hit =
    frames.find((f) => f.id === ref) ?? frames.find((f) => f.name === ref) ?? frames.find((f) => f.name.toLowerCase() === ref.toLowerCase());
  if (!hit) {
    throw new Error(frames.length ? `no frame "${ref}" (frames: ${frames.map((f) => f.name).join(", ")})` : "the drawing has no frames");
  }
  return hit;
}

/**
 * What an export sees of the drawing: the elements the pipeline shows; with `master: false` without
 * the master page instances (item 21).
 */
function sceneOf(api: ExcalidrawImperativeAPI, master = true): Live[] {
  // exporting: hidden layers are asked for this export (withLayersExport), not the screen.
  const all = visibleElements(api.getSceneElements() as Live[], { exporting: true });
  return master ? all : all.filter((e) => !masterOf(e));
}

export function frameElements(all: readonly Live[], frameId: string): { frame: ExcalidrawFrameLikeElement; elements: Live[] } {
  const frame = all.find((e) => e.id === frameId) as ExcalidrawFrameLikeElement | undefined;
  if (!frame) throw new Error(`no frame with id "${frameId}"`);
  const inside = new Set(all.filter((e) => e.frameId === frameId).map((e) => e.id));
  const elements = all.filter(
    (e) => e.id === frameId || inside.has(e.id) || ("containerId" in e && e.containerId != null && inside.has(e.containerId)),
  );
  return { frame, elements };
}

/**
 * Elements to export: everything, the selection (or the elements in `ids`) plus text bound to
 * those shapes, or one frame with what is in it.
 */
export function exportElements(
  api: ExcalidrawImperativeAPI,
  scope: ExportOptions["scope"],
  ids?: ReadonlySet<string>,
  frameId?: string,
  master = true,
): Live[] {
  const all = sceneOf(api, master);
  if (scope === "frame") return frameElements(all, findFrame(api, frameId ?? "").id).elements;
  if ((scope === "all" || scope === "frames") && !ids) return all;
  const selected: Record<string, boolean> = ids
    ? Object.fromEntries([...ids].map((id) => [id, true]))
    : api.getAppState().selectedElementIds;
  return all.filter(
    (el) => selected[el.id] || ("containerId" in el && el.containerId != null && selected[el.containerId]),
  );
}

export function hasSelection(api: ExcalidrawImperativeAPI): boolean {
  return Object.values(api.getAppState().selectedElementIds).some(Boolean);
}

export interface RenderedExport {
  data: ArrayBuffer | string;
  extension: ExportExtension;
  mime: string;
  /** PDF pages / PPTX slides / draw.io pages written. */
  pages?: number;
  /** What a lossy format (draw.io) could not represent. */
  warnings?: string[];
  /** Format doc: the SVG picture the Markdown links (written beside it as <stem>.svg). */
  image?: string;
  /** `print`: the pages went to the printer (false: the dialog was cancelled). */
  printed?: boolean;
}

const MIME: Record<ExportExtension, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  html: "text/html",
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  drawio: "application/vnd.jgraph.mxfile",
  mmd: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  excalidrawlib: "application/json",
};

function sceneBounds(els: readonly Live[]): { width: number; height: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const e of els) {
    minX = Math.min(minX, e.x);
    minY = Math.min(minY, e.y);
    maxX = Math.max(maxX, e.x + e.width);
    maxY = Math.max(maxY, e.y + e.height);
  }
  return els.length ? { width: maxX - minX, height: maxY - minY } : { width: 0, height: 0 };
}

/**
 * An Excalidraw library file (.excalidrawlib) with the elements as ONE item, so the drawing or
 * selection can be shared with anyone who uses Excalidraw (Library -> Open). Libraries cannot
 * hold images, so those are left out and reported.
 */
export function renderLibraryExport(elements: readonly Live[], name: string): { text: string; warnings: string[] } {
  const kept = elements.filter((e) => !e.isDeleted && e.type !== "image").map((e) => ({ ...e, frameId: null }));
  const images = elements.filter((e) => !e.isDeleted && e.type === "image").length;
  if (!kept.length) throw new Error("nothing to export: libraries cannot hold images, and the scope has only images");
  const text = serializeLibraryAsJSON([
    { id: `mydraw-${Date.now().toString(36)}`, status: "unpublished", created: Date.now(), name, elements: kept as unknown as NonDeleted<ExcalidrawElement>[] },
  ]);
  const warnings = images ? [`${images} image${images === 1 ? "" : "s"} (icons) left out: Excalidraw libraries cannot hold images`] : [];
  return { text, warnings };
}

/** Text exports (Mermaid, CSV, Markdown table) of the given elements. */
export function renderTextExport(format: ExportFormat, elements: readonly Live[]): string {
  if (format === "excalidrawlib") return renderLibraryExport(elements, "mydraw").text;
  const graph = extractGraph(elements as unknown as SceneEl[]);
  if (format === "mermaid") {
    if (!graph.nodes.length) throw new Error("no nodes to export: Mermaid needs labelled shapes or icon nodes");
    const nodeEls = elements.filter((e) => graph.nodes.some((n) => n.id === e.id));
    return toMermaid(graph, { bounds: sceneBounds(nodeEls) });
  }
  const rows = inventoryRows(graph);
  // Tables (item 20) follow the inventory, each as its own block.
  const tables = sceneTables(elements);
  if (!rows.length && !tables.length) throw new Error("no nodes to export: the inventory needs labelled shapes or icon nodes (or a table)");
  const parts = rows.length ? [format === "csv" ? toCsv(rows) : toMarkdownTable(rows)] : [];
  for (const m of tables) parts.push(format === "csv" ? tableCsv(m) : tableMarkdown(m));
  return parts.join(format === "csv" ? "\r\n" : "\n");
}

/** The tables among `elements` (with the texts as they are in the scene), top to bottom. */
export function sceneTables(elements: readonly Live[]): TableModel[] {
  const els = elements as unknown as TableEl[];
  return els
    .filter((e) => !e.isDeleted && e.customData?.[TABLE_KEY])
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((k) => tableParts(k, els))
    .filter((p): p is NonNullable<typeof p> => !!p)
    .map((p) => modelFromScene(p) ?? p.model);
}

export async function renderExport(
  api: ExcalidrawImperativeAPI,
  opts: ExportOptions,
  previewMaxSize?: number,
  ids?: ReadonlySet<string>,
): Promise<RenderedExport> {
  // Click actions (item 32): layers an action shows / hides come along (hidden ones switched off in the SVG).
  if (actionsWanted(opts) && previewMaxSize == null && opts.layers !== "all") {
    const extra = actionExportLayers(api, api.getSceneElements());
    if (extra) opts = { ...opts, layers: [...new Set([...(Array.isArray(opts.layers) ? opts.layers : extra), ...extra])] };
  }
  // Layers (item 22): hidden layers are left out unless asked for (also headless, where no tab state exists).
  if (opts.layers || !isPlainLayers(getLayers(api))) return withLayersExport(api, opts.layers ?? "visible", () => renderExportNow(api, opts, previewMaxSize, ids));
  return renderExportNow(api, opts, previewMaxSize, ids);
}

/** Click actions (item 32) go into HTML files by default and into SVG when asked (presentation slides). */
const actionsWanted = (opts: ExportOptions) => (opts.format === "html" && opts.actions !== false) || (opts.format === "svg" && opts.actions === true);

async function renderExportNow(
  api: ExcalidrawImperativeAPI,
  opts: ExportOptions,
  previewMaxSize?: number,
  ids?: ReadonlySet<string>,
): Promise<RenderedExport> {
  if (opts.format === "doc" && opts.scope === "frames") throw new Error("a document covers one picture: use scope all, selection or frame");
  const all = sceneOf(api, opts.master);
  if (isPagedFormat(opts.format) || opts.scope === "frames") {
    const pages = exportPages(api, opts, ids);
    // Previews (and non-paged formats asked for "frames" here) show the first page.
    if (previewMaxSize != null || !isPagedFormat(opts.format)) return renderElements(api, opts, pages[0].elements, pages[0].frame, previewMaxSize);
    return renderPaged(api, opts, pages);
  }
  const framed = opts.scope === "frame" ? frameElements(all, findFrame(api, opts.frameId ?? "").id) : null;
  let elements = framed ? framed.elements : exportElements(api, opts.scope, ids, undefined, opts.master);
  // A drawing without frames shows the master around the whole picture (export time only).
  if (!framed && opts.scope === "all" && !ids && opts.master !== false) elements = withExportMaster(api, elements);
  return renderElements(api, opts, elements, framed?.frame ?? null, previewMaxSize);
}

export interface ExportPage {
  name: string;
  elements: Live[];
  frame: ExcalidrawFrameLikeElement | null;
}

/** The pages of a paged export: one per frame for scope "frames" (empty frames skipped), else one. */
export function exportPages(api: ExcalidrawImperativeAPI, opts: ExportOptions, ids?: ReadonlySet<string>): ExportPage[] {
  const all = sceneOf(api, opts.master);
  if (opts.scope === "frames") {
    const frames = shownFrames(api, all);
    const pages = frames
      .map((f) => ({ name: f.name, ...frameElements(all, f.id) }))
      .filter((p) => p.elements.length >= 2);
    if (!pages.length) throw new Error(frames.length ? "nothing to export: the frames are empty" : "the drawing has no frames");
    return pages;
  }
  if (opts.scope === "frame") {
    const f = findFrame(api, opts.frameId ?? "");
    return [{ name: f.name, ...frameElements(all, f.id) }];
  }
  let elements = exportElements(api, opts.scope, ids, undefined, opts.master);
  if (!elements.length) throw new Error("nothing to export");
  if (opts.scope === "all" && !ids && opts.master !== false) elements = withExportMaster(api, elements);
  return [{ name: "Diagram", elements, frame: null }];
}

function exportAppState(api: ExcalidrawImperativeAPI, opts: ExportOptions, preview: boolean) {
  return {
    ...api.getAppState(),
    // JPG has no transparency, so it always gets a background.
    exportBackground: opts.background || opts.format === "jpg",
    exportWithDarkMode: opts.darkMode,
    exportEmbedScene: opts.embedScene && (opts.format === "png" || opts.format === "svg") && !preview,
    exportScale: opts.scale,
  };
}

const DARK_CANVAS = "#121212";

/**
 * Canvas color as PowerPoint's 6-digit hex (no "#"), or null for transparent/unknown colors (then
 * the slide keeps its default background). Accepts #rgb, #rrggbb, #rgba/#rrggbbaa (alpha dropped)
 * and the color names `resolveColor` knows.
 */
export function pptxColor(color: string): string | null {
  const c = color.trim().toLowerCase();
  const withAlpha = /^#?([0-9a-f]{4}|[0-9a-f]{8})$/.exec(c);
  const hex = withAlpha ? `#${withAlpha[1].slice(0, withAlpha[1].length === 4 ? 3 : 6)}` : resolveColor(c);
  if (!hex || hex === "transparent") return null;
  const full = resolveColor(hex);
  return full && full !== "transparent" ? full.slice(1) : null;
}

function bytesToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** PDF (vector, via the main process), PPTX (one PNG per slide) or draw.io (one diagram page per page). */
async function renderPaged(api: ExcalidrawImperativeAPI, opts: ExportOptions, pages: ExportPage[]): Promise<RenderedExport> {
  const extension = FORMAT_EXTENSION[opts.format];
  const files = api.getFiles();
  const bg = opts.darkMode ? DARK_CANVAS : api.getAppState().viewBackgroundColor;

  if (opts.format === "drawio") {
    const { xml, warnings } = toDrawio(
      pages.map((p) => ({ name: p.name, elements: p.elements as unknown as DrawioEl[] })),
      files as unknown as Record<string, { dataURL: string }>,
      {
        background: api.getAppState().viewBackgroundColor,
        // draw.io gets the typeface ("Inter" for "Inter Bold"): it looks fonts up by their real name.
        fontNames: Object.fromEntries(customFonts().map((f) => [f.id, f.typeface])),
        layers: getLayers(api),
      },
    );
    return { data: xml, extension, mime: MIME.drawio, pages: pages.length, warnings };
  }

  const appState = exportAppState(api, { ...opts, embedScene: false }, false);
  if (opts.format === "pdf") {
    const sources = [];
    for (const p of pages) {
      const svg = await exportToSvg({ elements: p.elements, appState, files, exportPadding: shadowPadding(p.elements, opts.padding), exportingFrame: p.frame });
      addFlowStyle(svg);
      const text = svg.outerHTML;
      sources.push({ svg: text, ...svgSize(text) });
    }
    const pdfOpts = { pageSize: opts.pageSize, actualSize: opts.actualSize && opts.pageSize !== "fit", pageColor: opts.background ? bg : undefined };
    const html = buildPdfHtml(sources, pdfOpts);
    if (opts.print) {
      const printed = await window.mydraw.printDocument(html);
      return { data: new ArrayBuffer(0), extension, mime: MIME.pdf, pages: planPdfPages(sources, pdfOpts).length, printed };
    }
    const pdf = await window.mydraw.printPdf(html);
    const data = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
    return { data, extension, mime: MIME.pdf, pages: planPdfPages(sources, pdfOpts).length };
  }

  // PPTX
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  const size = SLIDE_SIZES[opts.slideSize] ?? SLIDE_SIZES["16:9"];
  pptx.defineLayout({ name: "MYDRAW", width: size.width, height: size.height });
  pptx.layout = "MYDRAW";
  pptx.title = pages.length === 1 ? pages[0].name : "mydraw diagram";
  for (const p of pages) {
    const blob = await exportToBlob({
      elements: p.elements,
      appState: { ...appState, exportBackground: opts.background },
      files,
      exportPadding: shadowPadding(p.elements, opts.padding),
      exportingFrame: p.frame,
      mimeType: MIME_TYPES.png,
      getDimensions: (w: number, h: number) => ({ width: w * opts.scale, height: h * opts.scale, scale: opts.scale }),
    });
    const png = await blob.arrayBuffer();
    const view = new DataView(png);
    const box = fitOnSlide(view.getUint32(16), view.getUint32(20), opts.slideSize);
    const slide = pptx.addSlide();
    const slideBg = opts.background ? pptxColor(bg) : null;
    if (slideBg) slide.background = { color: slideBg };
    slide.addImage({ data: `image/png;base64,${bytesToBase64(png)}`, ...box });
    if (p.frame) slide.addNotes(p.name);
  }
  const out = (await pptx.write({ outputType: "arraybuffer" })) as ArrayBuffer;
  return { data: out, extension, mime: MIME.pptx, pages: pages.length };
}

async function renderElements(
  api: ExcalidrawImperativeAPI,
  opts: ExportOptions,
  elements: Live[],
  exportingFrame: ExcalidrawFrameLikeElement | null,
  previewMaxSize?: number,
): Promise<RenderedExport> {
  const extension = FORMAT_EXTENSION[opts.format];
  const preview = previewMaxSize != null;
  if (opts.format === "excalidrawlib") {
    const lib = renderLibraryExport(elements, (exportingFrame as { name?: string } | null)?.name || "mydraw");
    return { data: lib.text, extension, mime: MIME[extension], warnings: lib.warnings };
  }
  if (TEXT_FORMATS.includes(opts.format)) {
    return { data: renderTextExport(opts.format, elements), extension, mime: MIME[extension] };
  }
  if (opts.format === "doc") {
    const title = (exportingFrame as { name?: string } | null)?.name || opts.title || "Diagram";
    return renderDoc(api, opts, elements, exportingFrame, title, undefined, preview);
  }
  const isJpg = opts.format === "jpg";
  const appState = exportAppState(api, opts, preview);
  const files = api.getFiles();
  const common = { elements, appState, files, exportPadding: shadowPadding(elements, opts.padding), exportingFrame };

  if ((opts.format === "svg" || opts.format === "html") && !preview) {
    const { svg, info: actionInfo } = actionsWanted(opts) ? await withActionExport(api, elements, () => exportToSvg(common)) : { svg: await exportToSvg(common), info: null };
    addFlowStyle(svg); // flow arrows (item 27) carry their @keyframes
    const text = `<?xml version="1.0" encoding="UTF-8"?>\n${svg.outerHTML}`;
    if (opts.format === "svg") return { data: text, extension, mime: MIME.svg };
    // The drawing's flows (item 29) play in the HTML file: one picture per step, prev / next.
    const flows: HtmlFlow[] = [];
    const flowIndex: Record<string, number> = {};
    if (!exportingFrame && opts.scope === "all") {
      for (const f of getFlows(api)) {
        const slides = await renderFlowSlides(api, f.id, opts);
        if (!slides.length) continue;
        flowIndex[f.id] = flows.length;
        flows.push({ name: f.name, steps: slides.map((s) => ({ caption: s.caption, flow: s.flowName, depth: s.depth, svg: s.svg })) });
      }
    }
    const html = buildHtml({
      title: (exportingFrame as { name?: string } | null)?.name || "mydraw diagram",
      svg: text,
      dark: opts.darkMode,
      background: opts.background && !opts.darkMode ? api.getAppState().viewBackgroundColor : undefined,
      flows,
      ...(actionInfo ? { actions: { layers: actionInfo.layers, rules: actionInfo.rules, frames: actionInfo.frames, flows: flowIndex } } : {}),
    });
    return { data: html, extension, mime: MIME.html };
  }

  const dims = preview
    ? { maxWidthOrHeight: previewMaxSize }
    : { getDimensions: (w: number, h: number) => ({ width: w * opts.scale, height: h * opts.scale, scale: opts.scale }) };

  if (opts.format === "webp" && !preview) {
    const canvas = await exportToCanvas({ ...common, ...dims });
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/webp", opts.quality));
    if (!blob || blob.type !== "image/webp") throw new Error("this build cannot encode WebP");
    return { data: await blob.arrayBuffer(), extension, mime: MIME.webp };
  }

  const blob = await exportToBlob({
    ...common,
    ...dims,
    mimeType: isJpg && !preview ? MIME_TYPES.jpg : MIME_TYPES.png,
    quality: opts.quality,
  });
  // Previews are always PNG, whatever the chosen format.
  const out = preview ? FORMAT_EXTENSION.png : extension;
  return { data: await blob.arrayBuffer(), extension: out, mime: MIME[out] };
}

/**
 * "Document this diagram" (item 16): Markdown (shared/docExport.ts; Claude's prose when given) plus
 * the SVG it links. The link holds DOC_IMAGE_TOKEN until main / the CLI knows the file names
 * (linkDocImage). A preview is the Markdown alone.
 */
export async function renderDoc(
  api: ExcalidrawImperativeAPI,
  opts: ExportOptions,
  elements: Live[],
  exportingFrame: ExcalidrawFrameLikeElement | null,
  title: string,
  prose?: DocProse,
  preview = false,
): Promise<RenderedExport> {
  const markdown = docFromScene(elements as unknown as SceneEl[], title, prose);
  if (preview) return { data: markdown, extension: "md", mime: MIME.md };
  const appState = exportAppState(api, { ...opts, format: "svg", embedScene: false }, false);
  const svg = await exportToSvg({ elements, appState, files: api.getFiles(), exportPadding: shadowPadding(elements, opts.padding), exportingFrame });
  addFlowStyle(svg);
  return { data: markdown, extension: "md", mime: MIME.md, image: `<?xml version="1.0" encoding="UTF-8"?>\n${svg.outerHTML}` };
}

/** One export per frame, named by the frame. Frames without content are skipped. */
export async function renderFrameExports(
  api: ExcalidrawImperativeAPI,
  opts: ExportOptions,
): Promise<{ name: string; extension: ExportExtension; data: ArrayBuffer | string }[]> {
  // Layers (item 22): hidden layers are left out unless asked for (also headless, where no tab state exists).
  if (opts.layers || !isPlainLayers(getLayers(api))) return withLayersExport(api, opts.layers ?? "visible", () => renderFrameExportsNow(api, opts));
  return renderFrameExportsNow(api, opts);
}

async function renderFrameExportsNow(
  api: ExcalidrawImperativeAPI,
  opts: ExportOptions,
): Promise<{ name: string; extension: ExportExtension; data: ArrayBuffer | string }[]> {
  if (isPagedFormat(opts.format)) throw new Error(`${opts.format} puts every frame in one file: use renderExport`);
  if (opts.format === "doc") throw new Error("a document covers one picture: use scope all, selection or frame");
  const all = sceneOf(api, opts.master);
  const out: { name: string; extension: ExportExtension; data: ArrayBuffer | string }[] = [];
  for (const f of shownFrames(api, all)) {
    const { frame, elements } = frameElements(all, f.id);
    if (elements.length < 2 && !TEXT_FORMATS.includes(opts.format)) continue; // an empty frame is not worth a file
    try {
      const r = await renderElements(api, opts, elements, frame, undefined);
      out.push({ name: f.name, extension: r.extension, data: r.data });
    } catch (e) {
      // Text exports of a frame with no nodes: skip, the other frames still export.
      if (!TEXT_FORMATS.includes(opts.format)) throw e;
    }
  }
  if (!out.length) throw new Error(listFrames(api).length ? "nothing to export: the frames are empty" : "the drawing has no frames");
  return out;
}

export type ClipboardKind = "png" | "svg" | "mermaid";

/** Content for the clipboard: the selection if there is one, else the whole drawing. */
export async function renderClipboard(
  api: ExcalidrawImperativeAPI,
  kind: ClipboardKind,
  base: ExportOptions = DEFAULT_EXPORT_OPTIONS,
): Promise<{ text?: string; png?: ArrayBuffer }> {
  const opts: ExportOptions = {
    ...base,
    scope: hasSelection(api) ? "selection" : "all",
    format: kind === "mermaid" ? "mermaid" : kind,
    embedScene: false,
  };
  if (!exportElements(api, opts.scope).length) throw new Error("nothing to copy: the drawing is empty");
  const out = await renderExport(api, opts);
  return kind === "png" ? { png: out.data as ArrayBuffer } : { text: out.data as string };
}

export interface FlowSlide {
  /** Name of the flow the step belongs to (a sub-flow's own name). */
  flowName: string;
  caption: string;
  /** Step number in its own flow (0-based) and that flow's step count. */
  index: number;
  count: number;
  /** Sub-flow depth (0 = the flow itself). */
  depth: number;
  /** SVG text (with @keyframes for flow arrows): the whole drawing dimmed like the step, cropped to its camera. */
  svg: string;
}

const SLIDE_MARGIN = 60;

/**
 * A flow as slides (presentation mode, HTML export): one SVG per step, sub-flows right after the step
 * that opens them (shared/flows.ts flowSequence). Each is the whole drawing with what the step does not
 * show dimmed, cropped to the step (camera "fit") or whole (camera "keep").
 */
export async function renderFlowSlides(api: ExcalidrawImperativeAPI, flowId: string, base: Pick<ExportOptions, "darkMode" | "background">): Promise<FlowSlide[]> {
  const flows = getFlows(api);
  const seq = flowSequence(flows, flowId);
  if (!seq.length) return [];
  const elements = visibleElements(api.getSceneElements().filter((e) => !e.isDeleted) as Live[]);
  if (!elements.length) return [];
  const opts: ExportOptions = { ...DEFAULT_EXPORT_OPTIONS, format: "svg", scope: "all", embedScene: false, scale: 1, darkMode: base.darkMode, background: base.background };
  const appState = exportAppState(api, opts, false);
  const pad = shadowPadding(elements, 40);
  const [minX, minY] = getCommonBounds(elements as readonly ExcalidrawElement[]);
  const files = api.getFiles();
  return withFlowExport(async (setDim) => {
    const out: FlowSlide[] = [];
    for (const item of seq) {
      const flow = flows.find((f) => f.id === item.flowId)!;
      const view = stepView(flow, item.index, elements as never);
      setDim(view.dim);
      const svg = await exportToSvg({ elements, appState, files, exportPadding: pad, exportingFrame: null });
      addFlowStyle(svg);
      if (view.camera) {
        const x = view.camera.x - minX + pad - SLIDE_MARGIN;
        const y = view.camera.y - minY + pad - SLIDE_MARGIN;
        const w = view.camera.width + SLIDE_MARGIN * 2;
        const h = view.camera.height + SLIDE_MARGIN * 2;
        svg.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
        svg.setAttribute("width", String(w));
        svg.setAttribute("height", String(h));
        // The background rectangle covers the whole picture only: widen it to the cropped box.
        const bg = svg.querySelector(":scope > rect");
        if (bg && opts.background) {
          bg.setAttribute("x", String(Math.min(0, x)));
          bg.setAttribute("y", String(Math.min(0, y)));
          bg.setAttribute("width", String(Math.max(Number(bg.getAttribute("width")) || 0, x + w) - Math.min(0, x)));
          bg.setAttribute("height", String(Math.max(Number(bg.getAttribute("height")) || 0, y + h) - Math.min(0, y)));
        }
      }
      out.push({ flowName: flow.name, caption: item.step.caption, index: item.index, count: flow.steps.length, depth: item.depth, svg: svg.outerHTML });
    }
    return out;
  });
}
