// draw.io stencils -> standalone SVG (pure; no DOM, no Node APIs).
//
// draw.io (jgraph/drawio, Apache-2.0) ships its ~9,000 stencil shapes in ONE file, js/stencils.min.js:
// one line per stencil set, `f['cisco/routers.xml'] = '<base64>';`. Each value is deflate-raw data in
// draw.io's own compact format (five streams: ops, three zigzag-varint number streams, a "\0"-joined
// string table). `decodeStencilSet` is a port of the decoder in that file; the caller inflates (zlib in
// Node, DecompressionStream in the renderer), so this module needs neither.
//
// A stencil is a small drawing program (mxStencil XML): <shape name w h aspect strokewidth> with a
// <background> path and <foreground> nodes (colors, path ops, fill/stroke). `drawStencil` follows
// mxStencil.drawShape / drawNode and `SvgCanvas` follows mxAbstractCanvas2D / mxSvgCanvas2D, so the
// output matches draw.io. Ported from jgraph/drawio (Apache-2.0).

export interface StencilNode {
  name: string;
  attrs: Record<string, string>;
  children: StencilNode[];
}

/** The `f['<file>'] = '<base64>';` lines of stencils.min.js, by file name (e.g. "cisco/routers.xml"). */
export function extractStencilEntries(js: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of js.matchAll(/^f\['([A-Za-z0-9_./-]+)'\] = '([A-Za-z0-9+/=]*)';$/gm)) out.set(m[1], m[2]);
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const DRAW_OPS = new Set(["move", "line", "quad", "curve", "arc", "rect", "roundrect", "ellipse", "text", "image", "include-shape"]);
const X_ATTRS = new Set(["x", "x1", "x2", "x3"]);
const Y_ATTRS = new Set(["y", "y1", "y2", "y3"]);

/** Decode one inflated stencil-set entry into its node tree (root's children = the <shapes> element). */
export function decodeStencilSet(d: Uint8Array): StencilNode {
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (d.byteLength < 20) throw new Error("stencil data too short");
  const streams: Uint8Array[] = [];
  for (let i = 0, o = 20; i < 5; i++) {
    const n = view.getUint32(4 * i);
    if (o + n > d.byteLength) throw new Error("stencil data truncated");
    streams.push(d.subarray(o, o + n));
    o += n;
  }
  const ops = streams[0];
  const strs = new TextDecoder().decode(streams[4]).split("\0");
  const pos = [0, 0, 0, 0];
  let si = 0;
  const names: string[] = [];
  const attrNames: string[] = [];
  const root: StencilNode = { name: "#root", attrs: {}, children: [] };
  const stack: StencilNode[] = [];
  let parent = root;
  let px = 0;
  let py = 0;
  let pn = new Map<string, number>();

  const read = (k: number): number => {
    const bytes = streams[k];
    let n = 0;
    let m = 1;
    let c: number;
    do {
      if (pos[k] >= bytes.length) throw new Error("stencil number stream overrun");
      c = bytes[pos[k]++];
      n += (c & 127) * m;
      m *= 128;
    } while (c & 128);
    return n % 2 === 1 ? -(n + 1) / 2 : n / 2;
  };
  const format = (n: number) => String(n / 1000);
  const str = () => {
    if (si >= strs.length) throw new Error("stencil string table overrun");
    return strs[si++];
  };

  while (pos[0] < ops.length) {
    const op = ops[pos[0]++];
    if (op === 255) {
      const up = stack.pop();
      if (!up) throw new Error("stencil tree underflow");
      parent = up;
      continue;
    }
    if (op >> 1 === names.length) names.push(str());
    const name = names[op >> 1];
    if (name === undefined) throw new Error("bad stencil op");
    const node: StencilNode = { name, attrs: {}, children: [] };
    parent.children.push(node);
    const count = ops[pos[0]++];
    const coords = DRAW_OPS.has(name);
    if (name === "shape") {
      px = 0;
      py = 0;
      pn = new Map();
    }
    for (let i = 0; i < count; i++) {
      const id = ops[pos[0]++];
      if (id === attrNames.length) attrNames.push(str());
      const attr = attrNames[id];
      if (attr === undefined) throw new Error("bad stencil attribute");
      if (ops[pos[0]++] === 0) node.attrs[attr] = str();
      else if (coords && X_ATTRS.has(attr)) {
        px += read(1);
        node.attrs[attr] = format(px);
      } else if (coords && Y_ATTRS.has(attr)) {
        py += read(2);
        node.attrs[attr] = format(py);
      } else {
        const key = `${name} ${attr}`;
        const next = (pn.get(key) ?? 0) + read(3);
        pn.set(key, next);
        node.attrs[attr] = format(next);
      }
    }
    if (!(op & 1)) {
      stack.push(parent);
      parent = node;
    }
  }
  return root;
}

export interface Stencil {
  /** Lookup key as draw.io styles name it: `mxgraph.cisco.routers.router` (lower case, spaces -> _). */
  key: string;
  /** The stencil's own name ("Router"). */
  name: string;
  /** Stencil set name ("mxgraph.cisco.routers"). */
  set: string;
  w: number;
  h: number;
  aspect: "fixed" | "variable";
  strokewidth: string;
  background?: StencilNode;
  foreground?: StencilNode;
}

export const stencilKey = (set: string, name: string) => `${set}.${name}`.toLowerCase().replace(/ /g, "_");

/** The stencils of a decoded set (or of a parsed stencil XML document). */
export function stencilsOf(root: StencilNode): Stencil[] {
  const out: Stencil[] = [];
  const visit = (n: StencilNode, set: string) => {
    if (n.name === "shapes") {
      for (const c of n.children) visit(c, n.attrs.name ?? set);
      return;
    }
    if (n.name !== "shape") {
      for (const c of n.children) visit(c, set);
      return;
    }
    const name = n.attrs.name ?? "";
    const w = Number(n.attrs.w);
    const h = Number(n.attrs.h);
    if (!name || !(w > 0) || !(h > 0)) return;
    out.push({
      key: stencilKey(set, name),
      name,
      set,
      w,
      h,
      aspect: n.attrs.aspect === "fixed" ? "fixed" : "variable",
      strokewidth: n.attrs.strokewidth ?? "1",
      background: n.children.find((c) => c.name === "background"),
      foreground: n.children.find((c) => c.name === "foreground"),
    });
  };
  visit(root, "");
  return out;
}

export class StencilRegistry {
  private map = new Map<string, Stencil>();
  addSet(root: StencilNode): number {
    const list = stencilsOf(root);
    for (const s of list) this.map.set(s.key, s);
    return list.length;
  }
  get(key: string | undefined | null): Stencil | undefined {
    return key ? this.map.get(key.toLowerCase().replace(/ /g, "_")) : undefined;
  }
  get size() {
    return this.map.size;
  }
  keys(): IterableIterator<string> {
    return this.map.keys();
  }
  values(): IterableIterator<Stencil> {
    return this.map.values();
  }
}

// ---------- SVG canvas (mxAbstractCanvas2D / mxSvgCanvas2D semantics) ----------

/** Accepts #rgb/#rrggbb(aa), rgb()/rgba(), and plain color names; anything else (url(), quotes, ...) = null. */
export function safeColor(v: string | null | undefined): string | null {
  if (v == null) return null;
  const s = v.trim();
  if (!s || s === "none" || s === "transparent") return null;
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s.toLowerCase();
  if (/^rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*)?\)$/.test(s)) return s.replace(/\s+/g, "");
  if (/^[a-zA-Z]{3,20}$/.test(s)) return s.toLowerCase();
  return null;
}

const num = (n: number) => {
  if (!Number.isFinite(n)) return "0";
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
};

const escapeText = (s: string) =>
  s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

interface Gradient {
  from: string;
  to: string;
  direction: string;
  fromAlpha: number;
  toAlpha: number;
}

interface CanvasState {
  dx: number;
  dy: number;
  fill: string | null;
  gradient: Gradient | null;
  stroke: string | null;
  strokeWidth: number;
  alpha: number;
  fillAlpha: number;
  strokeAlpha: number;
  dashed: boolean;
  dashPattern: string;
  lineCap: string;
  lineJoin: string;
  miterLimit: number;
  fontColor: string | null;
  fontSize: number;
  fontFamily: string;
  fontStyle: number;
}

const INITIAL_STATE: CanvasState = {
  dx: 0,
  dy: 0,
  fill: null,
  gradient: null,
  stroke: null,
  strokeWidth: 1,
  alpha: 1,
  fillAlpha: 1,
  strokeAlpha: 1,
  dashed: false,
  dashPattern: "3 3",
  lineCap: "flat",
  lineJoin: "miter",
  miterLimit: 10,
  fontColor: "#000000",
  fontSize: 11,
  fontFamily: "Helvetica",
  fontStyle: 0,
};

/** Bounding box tracking for the output viewBox. */
interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export class SvgCanvas {
  state: CanvasState = { ...INITIAL_STATE };
  private stack: CanvasState[] = [];
  private parts: string[] = [];
  private defs: string[] = [];
  private path: string[] | null = null;
  private pathBox: Bounds | null = null;
  private box: Bounds | null = null;
  private gradients = new Map<string, string>();

  save(): void {
    this.stack.push({ ...this.state });
  }
  restore(): void {
    const s = this.stack.pop();
    if (s) this.state = s;
  }
  /** Depth of the save stack (drawStencil restores it when a stencil leaves it unbalanced). */
  get depth(): number {
    return this.stack.length;
  }
  truncate(depth: number): void {
    while (this.stack.length > depth) this.restore();
  }
  translate(dx: number, dy: number): void {
    this.state.dx += dx;
    this.state.dy += dy;
  }

  setFillColor(c: string | null): void {
    this.state.fill = safeColor(c);
    this.state.gradient = null;
  }
  setGradient(from: string | null, to: string | null, direction: string, fromAlpha = 1, toAlpha = 1): void {
    const a = safeColor(from);
    const b = safeColor(to);
    this.state.fill = a;
    this.state.gradient = a && b ? { from: a, to: b, direction: direction || "south", fromAlpha, toAlpha } : null;
  }
  setStrokeColor(c: string | null): void {
    this.state.stroke = safeColor(c);
  }
  setStrokeWidth(w: number): void {
    this.state.strokeWidth = Number.isFinite(w) ? w : 1;
  }
  setAlpha(a: number): void {
    this.state.alpha = clamp01(a);
  }
  setFillAlpha(a: number): void {
    this.state.fillAlpha = clamp01(a);
  }
  setStrokeAlpha(a: number): void {
    this.state.strokeAlpha = clamp01(a);
  }
  setDashed(d: boolean): void {
    this.state.dashed = d;
  }
  setDashPattern(p: string): void {
    this.state.dashPattern = p;
  }
  setLineCap(c: string | null): void {
    if (c) this.state.lineCap = c;
  }
  setLineJoin(j: string | null): void {
    if (j) this.state.lineJoin = j;
  }
  setMiterLimit(m: number): void {
    if (Number.isFinite(m)) this.state.miterLimit = m;
  }
  setFontColor(c: string | null): void {
    this.state.fontColor = safeColor(c);
  }
  setFontSize(s: number): void {
    if (Number.isFinite(s) && s > 0) this.state.fontSize = s;
  }
  setFontFamily(f: string | null): void {
    if (f) this.state.fontFamily = f;
  }
  setFontStyle(s: number): void {
    this.state.fontStyle = Number.isFinite(s) ? s : 0;
  }

  // --- path building ---
  begin(): void {
    this.path = [];
    this.pathBox = null;
  }
  /** Last absolute point of the path being built (for arcs). */
  private last: [number, number] | null = null;
  private extend(ax: number, ay: number): void {
    const b = this.pathBox;
    if (!b) this.pathBox = { minX: ax, minY: ay, maxX: ax, maxY: ay };
    else {
      b.minX = Math.min(b.minX, ax);
      b.minY = Math.min(b.minY, ay);
      b.maxX = Math.max(b.maxX, ax);
      b.maxY = Math.max(b.maxY, ay);
    }
  }
  private pt(x: number, y: number): string {
    const ax = x + this.state.dx;
    const ay = y + this.state.dy;
    this.extend(ax, ay);
    this.last = [ax, ay];
    return `${num(ax)} ${num(ay)}`;
  }
  private seg(s: string): void {
    if (!this.path) this.begin();
    this.path!.push(s);
  }
  moveTo(x: number, y: number): void {
    this.seg(`M ${this.pt(x, y)}`);
  }
  lineTo(x: number, y: number): void {
    this.seg(`L ${this.pt(x, y)}`);
  }
  quadTo(x1: number, y1: number, x2: number, y2: number): void {
    this.seg(`Q ${this.pt(x1, y1)} ${this.pt(x2, y2)}`);
  }
  curveTo(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
    this.seg(`C ${this.pt(x1, y1)} ${this.pt(x2, y2)} ${this.pt(x3, y3)}`);
  }
  arcTo(rx: number, ry: number, angle: number, large: number, sweep: number, x: number, y: number): void {
    const from = this.last;
    const end = this.pt(x, y);
    const to = this.last;
    // The bulge can leave the end points' box: widen it by points sampled along the arc.
    if (from && to) for (const [px, py] of arcSamples(from[0], from[1], Math.abs(rx), Math.abs(ry), angle || 0, !!large, !!sweep, to[0], to[1])) this.extend(px, py);
    this.seg(`A ${num(Math.abs(rx))} ${num(Math.abs(ry))} ${num(angle || 0)} ${large ? 1 : 0} ${sweep ? 1 : 0} ${end}`);
  }
  close(): void {
    this.seg("Z");
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.begin();
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.close();
  }
  roundrect(x: number, y: number, w: number, h: number, dx: number, dy: number): void {
    const rx = Math.max(0, Math.min(dx, w / 2));
    const ry = Math.max(0, Math.min(dy, h / 2));
    if (!rx || !ry) return this.rect(x, y, w, h);
    this.begin();
    this.moveTo(x + rx, y);
    this.lineTo(x + w - rx, y);
    this.arcTo(rx, ry, 0, 0, 1, x + w, y + ry);
    this.lineTo(x + w, y + h - ry);
    this.arcTo(rx, ry, 0, 0, 1, x + w - rx, y + h);
    this.lineTo(x + rx, y + h);
    this.arcTo(rx, ry, 0, 0, 1, x, y + h - ry);
    this.lineTo(x, y + ry);
    this.arcTo(rx, ry, 0, 0, 1, x + rx, y);
    this.close();
  }
  ellipse(x: number, y: number, w: number, h: number): void {
    const rx = w / 2;
    const ry = h / 2;
    this.begin();
    this.moveTo(x, y + ry);
    this.arcTo(rx, ry, 0, 0, 1, x + w, y + ry);
    this.arcTo(rx, ry, 0, 0, 1, x, y + ry);
    this.close();
  }

  // --- painting ---
  fill(): void {
    this.paint(true, false);
  }
  stroke(): void {
    this.paint(false, true);
  }
  fillAndStroke(): void {
    this.paint(true, true);
  }

  private grow(b: Bounds, pad: number): void {
    const out = { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
    if (!this.box) this.box = out;
    else {
      this.box.minX = Math.min(this.box.minX, out.minX);
      this.box.minY = Math.min(this.box.minY, out.minY);
      this.box.maxX = Math.max(this.box.maxX, out.maxX);
      this.box.maxY = Math.max(this.box.maxY, out.maxY);
    }
  }

  private gradientRef(g: Gradient, b: Bounds): string {
    // draw.io: direction = where the gradient color ends up (south = top fill -> bottom gradient).
    const v: Record<string, [number, number, number, number]> = {
      south: [0, 0, 0, 1],
      north: [0, 1, 0, 0],
      east: [0, 0, 1, 0],
      west: [1, 0, 0, 0],
    };
    const [x1, y1, x2, y2] = v[g.direction] ?? v.south;
    const sig = `${g.from}|${g.to}|${x1}${y1}${x2}${y2}|${g.fromAlpha}|${g.toAlpha}`;
    let id = this.gradients.get(sig);
    if (!id) {
      id = `g${this.gradients.size + 1}`;
      this.gradients.set(sig, id);
      const op = (a: number) => (a < 1 ? ` stop-opacity="${num(a)}"` : "");
      this.defs.push(
        `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${g.from}"${op(g.fromAlpha)}/><stop offset="1" stop-color="${g.to}"${op(g.toAlpha)}/></linearGradient>`,
      );
    }
    void b;
    return `url(#${id})`;
  }

  private paint(filled: boolean, stroked: boolean): void {
    const d = this.path;
    const b = this.pathBox;
    this.path = null;
    this.pathBox = null;
    if (!d || !d.length || !b) return;
    const s = this.state;
    const fill = filled && s.fill ? (s.gradient ? this.gradientRef(s.gradient, b) : s.fill) : null;
    const stroke = stroked && s.stroke && s.strokeWidth > 0 ? s.stroke : null;
    if (!fill && !stroke) return;
    const a: string[] = [`d="${d.join(" ")}"`, `fill="${fill ?? "none"}"`];
    if (fill && (s.alpha < 1 || s.fillAlpha < 1)) a.push(`fill-opacity="${num(s.alpha * s.fillAlpha)}"`);
    if (stroke) {
      a.push(`stroke="${stroke}"`);
      if (s.strokeWidth !== 1) a.push(`stroke-width="${num(s.strokeWidth)}"`);
      if (s.alpha < 1 || s.strokeAlpha < 1) a.push(`stroke-opacity="${num(s.alpha * s.strokeAlpha)}"`);
      if (s.lineJoin && s.lineJoin !== "miter") a.push(`stroke-linejoin="${s.lineJoin === "round" ? "round" : "bevel"}"`);
      if (s.lineCap === "round" || s.lineCap === "square") a.push(`stroke-linecap="${s.lineCap}"`);
      if (s.miterLimit !== 10 && s.miterLimit > 0) a.push(`stroke-miterlimit="${num(s.miterLimit)}"`);
      if (s.dashed) {
        const pat = s.dashPattern
          .split(/\s+/)
          .map(Number)
          .filter((n) => Number.isFinite(n) && n >= 0)
          .map((n) => num(n * Math.max(1, s.strokeWidth)));
        if (pat.length) a.push(`stroke-dasharray="${pat.join(" ")}"`);
      }
    }
    this.parts.push(`<path ${a.join(" ")}/>`);
    this.grow(b, stroke ? s.strokeWidth / 2 : 0);
  }

  text(x: number, y: number, str: string, align: string, valign: string, rotation = 0): void {
    const s = this.state;
    if (!str || !s.fontColor) return;
    const ax = x + s.dx;
    const ay = y + s.dy;
    const lines = str.split(/\n/);
    const lh = s.fontSize * 1.2;
    const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
    const total = lh * lines.length;
    const top = valign === "middle" ? ay - total / 2 : valign === "bottom" ? ay - total : ay;
    const a: string[] = [
      `x="${num(ax)}"`,
      `font-family="${escapeText(s.fontFamily.replace(/[^A-Za-z0-9 ,-]/g, ""))}"`,
      `font-size="${num(s.fontSize)}"`,
      `fill="${s.fontColor}"`,
      `text-anchor="${anchor}"`,
    ];
    if (s.fontStyle & 1) a.push(`font-weight="bold"`);
    if (s.fontStyle & 2) a.push(`font-style="italic"`);
    if (s.alpha < 1) a.push(`fill-opacity="${num(s.alpha)}"`);
    if (rotation) a.push(`transform="rotate(${num(rotation)} ${num(ax)} ${num(ay)})"`);
    const spans = lines
      .map((l, i) => `<tspan x="${num(ax)}" y="${num(top + lh * i + s.fontSize * 0.85)}">${escapeText(l)}</tspan>`)
      .join("");
    this.parts.push(`<text ${a.join(" ")}>${spans}</text>`);
    const width = Math.max(...lines.map((l) => l.length)) * s.fontSize * 0.6;
    const left = anchor === "middle" ? ax - width / 2 : anchor === "end" ? ax - width : ax;
    this.grow({ minX: left, minY: top, maxX: left + width, maxY: top + total }, 0);
  }

  get empty(): boolean {
    return this.parts.length === 0;
  }

  /**
   * The finished SVG. The view box covers the frame (0,0,w,h) and anything drawn outside it (strokes,
   * overhanging parts), so nothing is clipped; width/height are numeric (Excalidraw needs them).
   */
  toSvg(w: number, h: number): string {
    const b = this.box ?? { minX: 0, minY: 0, maxX: w, maxY: h };
    const minX = Math.floor(Math.min(0, b.minX) * 100) / 100;
    const minY = Math.floor(Math.min(0, b.minY) * 100) / 100;
    const vw = Math.ceil((Math.max(w, b.maxX) - minX) * 100) / 100;
    const vh = Math.ceil((Math.max(h, b.maxY) - minY) * 100) / 100;
    const defs = this.defs.length ? `<defs>${this.defs.join("")}</defs>` : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(vw)}" height="${num(vh)}" viewBox="${num(minX)} ${num(minY)} ${num(vw)} ${num(vh)}">${defs}${this.parts.join("")}</svg>`;
  }
}

/** Points along an SVG elliptical arc (endpoint parameterisation, SVG spec F.6.5), for bounds. */
export function arcSamples(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  angleDeg: number,
  large: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
  n = 16,
): Array<[number, number]> {
  if (!rx || !ry || (x1 === x2 && y1 === y2)) return [];
  const phi = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num2 = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let coef = den ? Math.sqrt(Math.max(0, num2 / den)) : 0;
  if (large === sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  const out: Array<[number, number]> = [];
  for (let i = 1; i < n; i++) {
    const t = t1 + (dt * i) / n;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    out.push([cos * ex - sin * ey + cx, sin * ex + cos * ey + cy]);
  }
  return out;
}

function clamp01(a: number): number {
  const n = Number(a);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}

// ---------- stencil drawing (mxStencil.drawShape / drawNode) ----------

/** The cell a stencil is drawn for: its style colors resolve `fill` / `stroke` / named color keys. */
export interface ShapeContext {
  /** Cell style (draw.io keys: fillColor, strokeColor, strokeWidth, fontColor, ...). */
  style: Record<string, string>;
  /** Resolved shape fill / stroke (null = none). */
  fill: string | null;
  stroke: string | null;
  registry?: StencilRegistry;
  /** Guards include-shape recursion. */
  depth?: number;
}

const attrNum = (n: StencilNode, k: string, d = 0) => {
  const v = Number(n.attrs[k]);
  return Number.isFinite(v) ? v : d;
};

function parseColor(shape: ShapeContext, node: StencilNode, value: string | undefined): string | null {
  if (value == null) return null;
  if (value === "stroke") return shape.stroke;
  if (value === "fill") return shape.fill;
  if (value === "font") return shape.style.fontColor ?? "#000000";
  if (value === "none") return null;
  if (safeColor(value) && (value.startsWith("#") || value.startsWith("rgb"))) return value;
  // A style key (strokeColor2, ...) with an optional default, as mxStencil.getColorValue.
  const fromStyle = shape.style[value];
  const def = node.attrs.default;
  let result = fromStyle ?? def ?? (safeColor(value) ? value : null);
  if (result === "default") result = def && def !== "none" ? def : node.name === "fillcolor" ? "#ffffff" : "#000000";
  return result ?? null;
}

interface Aspect {
  x: number;
  y: number;
  sx: number;
  sy: number;
}

function computeAspect(st: Stencil, x: number, y: number, w: number, h: number, direction?: string): Aspect {
  let x0 = x;
  let y0 = y;
  let sx = w / st.w;
  let sy = h / st.h;
  const inverse = direction === "north" || direction === "south";
  if (inverse) {
    sy = w / st.h;
    sx = h / st.w;
    const delta = (w - h) / 2;
    x0 += delta;
    y0 -= delta;
  }
  if (st.aspect === "fixed") {
    sy = Math.min(sx, sy);
    sx = sy;
    if (inverse) {
      x0 += (h - st.w * sx) / 2;
      y0 += (w - st.h * sy) / 2;
    } else {
      x0 += (w - st.w * sx) / 2;
      y0 += (h - st.h * sy) / 2;
    }
  }
  return { x: x0, y: y0, sx, sy };
}

/** Draw `st` into the box (x, y, w, h) using the canvas's current fill / stroke (as mxStencil.drawShape). */
export function drawStencil(c: SvgCanvas, shape: ShapeContext, st: Stencil, x: number, y: number, w: number, h: number): void {
  if (!(w > 0) || !(h > 0)) return;
  const depth = c.depth;
  const aspect = computeAspect(st, x, y, w, h, shape.style.direction);
  const minScale = Math.min(aspect.sx, aspect.sy);
  const sw = st.strokewidth === "inherit" ? Number(shape.style.strokeWidth ?? 1) || 1 : Number(st.strokewidth) * minScale;
  c.setStrokeWidth(Number.isFinite(sw) ? sw : 1);
  for (const node of [st.background, st.foreground]) {
    if (node) for (const child of node.children) drawNode(c, shape, child, aspect);
  }
  c.truncate(depth);
}

function drawNode(c: SvgCanvas, shape: ShapeContext, node: StencilNode, a: Aspect): void {
  const { x: x0, y: y0, sx, sy } = a;
  const minScale = Math.min(sx, sy);
  const X = (k: string) => x0 + attrNum(node, k) * sx;
  const Y = (k: string) => y0 + attrNum(node, k) * sy;
  switch (node.name) {
    case "save":
      return c.save();
    case "restore":
      return c.restore();
    case "path":
      c.begin();
      if (node.attrs.rounded === "1" && roundedPath(c, node, a)) return;
      for (const child of node.children) drawNode(c, shape, child, a);
      return;
    case "close":
      return c.close();
    case "move":
      return c.moveTo(X("x"), Y("y"));
    case "line":
      return c.lineTo(X("x"), Y("y"));
    case "quad":
      return c.quadTo(X("x1"), Y("y1"), X("x2"), Y("y2"));
    case "curve":
      return c.curveTo(X("x1"), Y("y1"), X("x2"), Y("y2"), X("x3"), Y("y3"));
    case "arc":
      return c.arcTo(
        attrNum(node, "rx") * sx,
        attrNum(node, "ry") * sy,
        attrNum(node, "x-axis-rotation"),
        attrNum(node, "large-arc-flag"),
        attrNum(node, "sweep-flag"),
        X("x"),
        Y("y"),
      );
    case "rect":
      return c.rect(X("x"), Y("y"), attrNum(node, "w") * sx, attrNum(node, "h") * sy);
    case "roundrect": {
      let arcsize = attrNum(node, "arcsize");
      if (arcsize === 0) arcsize = 15; // mxConstants.RECTANGLE_ROUNDING_FACTOR * 100
      const w = attrNum(node, "w") * sx;
      const h = attrNum(node, "h") * sy;
      const r = Math.min(w * (arcsize / 100), h * (arcsize / 100));
      return c.roundrect(X("x"), Y("y"), w, h, r, r);
    }
    case "ellipse":
      return c.ellipse(X("x"), Y("y"), attrNum(node, "w") * sx, attrNum(node, "h") * sy);
    case "text": {
      const rotation = (node.attrs.vertical === "1" ? -90 : 0) - attrNum(node, "rotation");
      return c.text(X("x"), Y("y"), node.attrs.str ?? "", node.attrs.align ?? "left", node.attrs.valign ?? "top", rotation);
    }
    case "include-shape": {
      const inner = shape.registry?.get(node.attrs.name);
      const depth = shape.depth ?? 0;
      if (inner && depth < 4) {
        drawStencil(c, { ...shape, depth: depth + 1 }, inner, X("x"), Y("y"), attrNum(node, "w") * sx, attrNum(node, "h") * sy);
      }
      return;
    }
    case "fillstroke":
      return c.fillAndStroke();
    case "fill":
      return c.fill();
    case "stroke":
      return c.stroke();
    case "strokewidth":
      return c.setStrokeWidth(attrNum(node, "width") * (node.attrs.fixed === "1" ? 1 : minScale));
    case "dashed":
      return c.setDashed(node.attrs.dashed === "1");
    case "dashpattern": {
      const p = node.attrs.pattern;
      if (p != null) {
        c.setDashPattern(
          p
            .split(" ")
            .filter(Boolean)
            .map((v) => Number(v) * minScale)
            .join(" "),
        );
      }
      return;
    }
    case "strokecolor":
      return c.setStrokeColor(parseColor(shape, node, node.attrs.color));
    case "fillcolor":
      return c.setFillColor(parseColor(shape, node, node.attrs.color));
    case "fillstrokecolor": {
      const col = parseColor(shape, node, node.attrs.color);
      c.setFillColor(col);
      c.setStrokeColor(col);
      return;
    }
    case "fontcolor":
      return c.setFontColor(parseColor(shape, node, node.attrs.color));
    case "linecap":
      return c.setLineCap(node.attrs.cap ?? null);
    case "linejoin":
      return c.setLineJoin(node.attrs.join ?? null);
    case "miterlimit":
      return c.setMiterLimit(attrNum(node, "limit", 10));
    case "alpha":
    case "fillalpha":
    case "strokealpha":
      // mxStencil sets the shared alpha for all three.
      return c.setAlpha(attrNum(node, "alpha", 1));
    case "fontstyle":
      return c.setFontStyle(attrNum(node, "style"));
    case "fontfamily":
      return c.setFontFamily(node.attrs.family ?? null);
    case "fontsize":
      return c.setFontSize(attrNum(node, "size", 11) * minScale);
    default:
      return; // connections, constraint, image (never used), unknown
  }
}

/** `<path rounded="1" arcSize>` made only of move/line: corners rounded (mxShape.addPoints). */
function roundedPath(c: SvgCanvas, node: StencilNode, a: Aspect): boolean {
  const segs: Array<Array<[number, number]>> = [];
  for (const ch of node.children) {
    if (ch.name !== "move" && ch.name !== "line") return false;
    if (ch.name === "move" || !segs.length) segs.push([]);
    segs[segs.length - 1].push([a.x + attrNum(ch, "x") * a.sx, a.y + attrNum(ch, "y") * a.sy]);
  }
  if (!segs.length) return false;
  const arc = attrNum(node, "arcSize") / 2;
  for (const pts of segs) {
    let closed = false;
    const ps = pts[0];
    const pe = pts[pts.length - 1];
    if (pts.length > 1 && ps[0] === pe[0] && ps[1] === pe[1]) {
      pts.pop();
      closed = true;
    }
    addRoundedPoints(c, pts, arc, closed);
  }
  return true;
}

function addRoundedPoints(c: SvgCanvas, pts: Array<[number, number]>, arc: number, close: boolean): void {
  if (!pts.length) return;
  const n = pts.length;
  const corner = (i: number): [number, number, number, number] | null => {
    const p = pts[i];
    const prev = pts[(i - 1 + n) % n];
    const next = pts[(i + 1) % n];
    const d1 = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    const d2 = Math.hypot(next[0] - p[0], next[1] - p[1]);
    if (!d1 || !d2) return null;
    const r1 = Math.min(arc, d1 / 2);
    const r2 = Math.min(arc, d2 / 2);
    return [p[0] - ((p[0] - prev[0]) / d1) * r1, p[1] - ((p[1] - prev[1]) / d1) * r1, p[0] + ((next[0] - p[0]) / d2) * r2, p[1] + ((next[1] - p[1]) / d2) * r2];
  };
  const startCorner = close && n > 2 ? corner(0) : null;
  if (startCorner) c.moveTo(startCorner[2], startCorner[3]);
  else c.moveTo(pts[0][0], pts[0][1]);
  const last = close ? n : n - 1;
  for (let i = 1; i <= last; i++) {
    const idx = i % n;
    const isEnd = !close && i === n - 1;
    const k = !isEnd && arc > 0 && (close || i < n - 1) ? corner(idx) : null;
    if (k) {
      c.lineTo(k[0], k[1]);
      c.quadTo(pts[idx][0], pts[idx][1], k[2], k[3]);
    } else c.lineTo(pts[idx][0], pts[idx][1]);
  }
  if (close) c.close();
}
