// Data badges (model in shared/badges.ts), drawn by an `after` stage of the
// element pipeline (web/src/elementPipeline.ts) on screen, in canvas exports and in SVG/HTML/PDF:
// a node's own badges (customData.mydrawBadges) and the ones its matching rules add
// (customData.mydrawRuleBadges, web/src/rulesSync.ts). Values come from the node's properties.
import { badgeLayout, BADGES_KEY, normalizeBadges, showBadges, type Badge, type Box } from "../../shared/badges";
import { changed, registerStage, type El } from "./elementPipeline";

// ---------- stencil icon badges ----------
// The app tells us how to find a stencil (App: library index -> mdlib:// URL). Images load once; when one
// arrives the drawings repaint. SVG exports need the picture inline, so a PNG data URL is kept too.
// Until it has loaded (and in the headless CLI, which has no library) the glyph is drawn instead.
let resolveStencil: ((ref: string) => string | null) | null = null;
const stencilImages = new Map<string, { img: HTMLImageElement; ready: boolean; dataUrl?: string } | null>();

export function setBadgeStencils(resolve: ((ref: string) => string | null) | null) {
  resolveStencil = resolve;
  stencilImages.clear();
  changed();
}

/**
 * Waits (up to `ms`) until every stencil badge picture that has been asked for has loaded or failed:
 * exports and screenshots taken right after a build would otherwise show the fallback glyph.
 */
export async function badgeStencilsSettled(ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while ([...stencilImages.values()].some((e) => e && !e.ready) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
}

function stencilImage(ref: string) {
  if (stencilImages.has(ref)) return stencilImages.get(ref) ?? null;
  const url = resolveStencil?.(ref) ?? null;
  if (!url) {
    stencilImages.set(ref, null);
    return null;
  }
  const img = new Image();
  const entry: { img: HTMLImageElement; ready: boolean; dataUrl?: string } = { img, ready: false };
  stencilImages.set(ref, entry);
  // Fetched as a data URL: the same picture then draws on canvas and goes inline into SVG exports
  // (an <img> from mdlib:// would taint a canvas and can't be read back).
  void fetch(url)
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
    .then(
      (blob) =>
        new Promise<string>((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(String(fr.result));
          fr.onerror = () => reject(fr.error);
          fr.readAsDataURL(blob);
        }),
    )
    .then((dataUrl) => {
      entry.dataUrl = dataUrl;
      img.onload = () => {
        entry.ready = true;
        changed();
      };
      img.src = dataUrl;
    })
    .catch(() => stencilImages.set(ref, null));
  return entry;
}

const RULE_BADGES_KEY = "mydrawRuleBadges";
const FONT = "600 10px Inter, system-ui, sans-serif";
const SVG_NS = "http://www.w3.org/2000/svg";

type BoxEl = El & { x: number; y: number; width: number; height: number; angle?: number };

declare global {
  // eslint-disable-next-line no-var
  var __mydrawBadgeDraws: { canvas: number; svg: number } | undefined;
}
const draws = (globalThis.__mydrawBadgeDraws ??= { canvas: 0, svg: 0 });

/** Cache of parsed badges per customData object (elements are immutable; customData objects too). */
const parsed = new WeakMap<object, Badge[]>();
function badgesFor(el: El): Badge[] {
  const d = el.customData;
  if (!d || (!(BADGES_KEY in d) && !(RULE_BADGES_KEY in d))) return [];
  let b = parsed.get(d);
  if (!b) {
    b = [...normalizeBadges(d[BADGES_KEY]), ...normalizeBadges(d[RULE_BADGES_KEY])];
    parsed.set(d, b);
  }
  return b;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function measure(s: string): number {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return s.length * 6.4;
  measureCtx.font = FONT;
  return Math.ceil(measureCtx.measureText(s).width);
}

function layoutFor(el: BoxEl) {
  const badges = badgesFor(el);
  if (!badges.length || el.isDeleted) return [];
  const box: Box = { x: Math.min(el.x, el.x + el.width), y: Math.min(el.y, el.y + el.height), width: Math.abs(el.width), height: Math.abs(el.height) };
  return badgeLayout(box, showBadges(badges, el.customData, measure));
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

registerStage({
  id: "badges",
  order: 50,
  after: {
    canvas(el, info) {
      const items = layoutFor(el as BoxEl);
      if (!items.length) return;
      const ctx = info.ctx;
      ctx.globalAlpha = 1;
      const ox = info.scrollX;
      const oy = info.scrollY;
      for (const b of items) {
        const x = b.x + ox;
        const y = b.y + oy;
        if (b.kind === "dot") {
          ctx.beginPath();
          ctx.arc(x + b.width / 2, y + b.height / 2, b.width / 2, 0, Math.PI * 2);
          ctx.fillStyle = b.color;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = "#ffffff";
          ctx.stroke();
        } else if (b.kind === "text") {
          roundRect(ctx, x, y, b.width, b.height, b.height / 2);
          ctx.fillStyle = b.color;
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.font = FONT;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(b.text, x + b.width / 2, y + b.height / 2 + 0.5);
        } else if (b.kind === "progress") {
          roundRect(ctx, x, y, b.width, b.height, b.height / 2);
          ctx.fillStyle = "rgba(134, 142, 150, 0.3)";
          ctx.fill();
          if (b.fraction > 0) {
            roundRect(ctx, x, y, Math.max(b.height, b.width * b.fraction), b.height, b.height / 2);
            ctx.fillStyle = b.color;
            ctx.fill();
          }
        } else if (b.stencil && stencilImage(b.stencil)?.ready) {
          ctx.drawImage(stencilImage(b.stencil)!.img, x, y, b.width, b.height);
        } else {
          ctx.font = "14px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = b.color;
          ctx.fillText(b.text, x + b.width / 2, y + b.height / 2);
        }
      }
      draws.canvas++;
    },
    svg(el, info) {
      if (badgesSvg(el, info.root, info.offsetX, info.offsetY)) draws.svg++;
    },
  },
});

/** Draws `el`'s badges into `root` as `<g data-md-badges=id>` (SVG coordinates = scene + offset); null = none. */
export function badgesSvg(el: El, root: SVGElement, offsetX: number, offsetY: number): SVGGElement | null {
  const info = { root, offsetX, offsetY };
  const items = layoutFor(el as BoxEl);
  if (!items.length) return null;
  const doc = info.root.ownerDocument;
  const g = doc.createElementNS(SVG_NS, "g");
  g.setAttribute("data-md-badges", el.id);
  const add = (name: string, attrs: Record<string, string | number>, text?: string) => {
    const n = doc.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (text !== undefined) n.textContent = text;
    g.appendChild(n);
  };
  for (const b of items) {
    const x = b.x + info.offsetX;
    const y = b.y + info.offsetY;
    if (b.kind === "dot") add("circle", { cx: x + b.width / 2, cy: y + b.height / 2, r: b.width / 2, fill: b.color, stroke: "#ffffff", "stroke-width": 2 });
    else if (b.kind === "text") {
      add("rect", { x, y, width: b.width, height: b.height, rx: b.height / 2, fill: b.color });
      add("text", { x: x + b.width / 2, y: y + b.height / 2, "text-anchor": "middle", "dominant-baseline": "central", fill: "#ffffff", "font-family": "Inter, system-ui, sans-serif", "font-size": 10, "font-weight": 600 }, b.text);
    } else if (b.kind === "progress") {
      add("rect", { x, y, width: b.width, height: b.height, rx: b.height / 2, fill: "rgba(134,142,150,0.3)" });
      if (b.fraction > 0) add("rect", { x, y, width: Math.max(b.height, b.width * b.fraction), height: b.height, rx: b.height / 2, fill: b.color });
    } else if (b.stencil && stencilImage(b.stencil)?.dataUrl) add("image", { x, y, width: b.width, height: b.height, href: stencilImage(b.stencil)!.dataUrl!, "data-md-badge-stencil": b.stencil });
    else add("text", { x: x + b.width / 2, y: y + b.height / 2, "text-anchor": "middle", "dominant-baseline": "central", fill: b.color, "font-size": 14 }, b.text);
  }
  info.root.appendChild(g);
  return g;
}

/** The badges an element shows (its own and its rules'), as JSON (to compare two looks). */
export const badgeKey = (el: El): string => JSON.stringify(badgesFor(el));
