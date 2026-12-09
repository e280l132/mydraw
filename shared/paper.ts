// Paper behind a built diagram (pure, tests/paper.test.ts): grid lines or dots, as one SVG drawn into a
// locked image element (customData.mydrawPaper) at the back of the diagram. Unlike the layout grid (a
// view setting, shared/grid.ts) it is part of the drawing, so every export shows it. Look "whiteboard"
// asks for it; build_diagram `paper` sets or turns it off.

export const PAPER_KINDS = ["grid", "dots", "dark", "none"] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];

export const PAPER_KEY = "mydrawPaper";

export interface PaperOptions {
  width: number;
  height: number;
  kind: "grid" | "dots" | "dark";
  /** Distance between lines / dots. */
  size?: number;
  /** Every Nth line is stronger (grid). */
  majorEvery?: number;
  color?: string;
  background?: string;
}

/** How far the paper reaches beyond the diagram on each side. */
export const PAPER_MARGIN = 40;

const num = (n: number) => Math.round(n * 100) / 100;
const safeColor = (c: string | undefined, fallback: string) => (c && /^#[0-9a-f]{3,8}$/i.test(c) ? c : fallback);

/** The paper as a standalone SVG of the given size (numeric width / height, as Excalidraw needs). */
export function paperSvg(o: PaperOptions): string {
  const w = Math.max(1, Math.round(o.width));
  const h = Math.max(1, Math.round(o.height));
  const size = Math.max(4, o.size ?? 20);
  const dark = o.kind === "dark";
  const color = safeColor(o.color, dark ? "#2a3a5c" : "#a5b4c8");
  const bg = safeColor(o.background, dark ? "#0b1220" : "#ffffff");
  // Dark: a rounded panel with a faint grid (look dark), so the diagram reads on any canvas.
  const parts: string[] = [`<rect width="${w}" height="${h}"${dark ? ' rx="18"' : ""} fill="${bg}"/>`];
  if (dark) {
    const lines: string[] = [];
    for (let x = size; x < w; x += size) lines.push(`M${num(x)} 10V${h - 10}`);
    for (let y = size; y < h; y += size) lines.push(`M10 ${num(y)}H${w - 10}`);
    parts.push(`<path d="${lines.join("")}" stroke="${color}" stroke-width="0.6" opacity="0.5" fill="none"/>`);
  } else if (o.kind === "dots") {
    const dots: string[] = [];
    for (let y = size; y < h; y += size) for (let x = size; x < w; x += size) dots.push(`M${num(x)} ${num(y)}h0`);
    parts.push(`<path d="${dots.join("")}" stroke="${color}" stroke-width="2.2" stroke-linecap="round" opacity="0.7"/>`);
  } else {
    const major = Math.max(0, Math.round(o.majorEvery ?? 5));
    const minor: string[] = [];
    const strong: string[] = [];
    let i = 1;
    for (let x = size; x < w; x += size, i++) (major && i % major === 0 ? strong : minor).push(`M${num(x)} 0V${h}`);
    i = 1;
    for (let y = size; y < h; y += size, i++) (major && i % major === 0 ? strong : minor).push(`M0 ${num(y)}H${w}`);
    parts.push(`<path d="${minor.join("")}" stroke="${color}" stroke-width="0.6" opacity="0.45" fill="none"/>`);
    if (strong.length) parts.push(`<path d="${strong.join("")}" stroke="${color}" stroke-width="0.9" opacity="0.6" fill="none"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join("")}</svg>`;
}

/** The paper's box for diagram content within `bounds`. */
export function paperBox(bounds: { x: number; y: number; width: number; height: number }, margin = PAPER_MARGIN) {
  return { x: bounds.x - margin, y: bounds.y - margin, width: bounds.width + margin * 2, height: bounds.height + margin * 2 };
}

export const isPaper = (customData: unknown) => !!(customData as Record<string, unknown> | null | undefined)?.[PAPER_KEY];
