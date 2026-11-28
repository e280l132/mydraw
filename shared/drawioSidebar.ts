// Reads the shape entries out of draw.io's sidebar files (js/diagramly/sidebar/Sidebar-*.js) WITHOUT
// running them: a small tokenizer plus an evaluator for the string/number expressions the files use
// (`var s = 'shape=mxgraph.cisco.routers.'; this.createVertexTemplateEntry(s + 'router;', w * 0.5, ...)`).
// Anything it cannot evaluate (function calls, runtime arrays) is skipped. Pure, unit-tested.

export interface SidebarEntry {
  /** Palette title as shown in draw.io ("Cisco / Buildings"), when it could be evaluated. */
  palette?: string;
  /** Entry title ("Branch Office"); falls back to the value/label argument. */
  title?: string;
  /** The cell style string. */
  style: string;
  w?: number;
  h?: number;
}

/** `nl`: the token starts a new line (for automatic semicolon insertion). */
type Token = ({ t: "s"; v: string } | { t: "n"; v: number } | { t: "i"; v: string } | { t: "p"; v: string }) & { nl?: boolean };

/** Values of the mxConstants the sidebars use in style strings. */
const CONSTANTS: Record<string, string> = {
  "mxConstants.STYLE_SHAPE": "shape",
  "mxConstants.STYLE_VERTICAL_LABEL_POSITION": "verticalLabelPosition",
  "mxConstants.STYLE_VERTICAL_ALIGN": "verticalAlign",
  "mxConstants.STYLE_LABEL_POSITION": "labelPosition",
  "mxConstants.STYLE_ALIGN": "align",
  "mxConstants.STYLE_STROKECOLOR": "strokeColor",
  "mxConstants.STYLE_STROKEWIDTH": "strokeWidth",
  "mxConstants.STYLE_FILLCOLOR": "fillColor",
  "mxConstants.STYLE_FONTCOLOR": "fontColor",
  "mxConstants.STYLE_DIRECTION": "direction",
  "mxConstants.STYLE_STARTARROW": "startArrow",
  "mxConstants.STYLE_ENDARROW": "endArrow",
  "mxConstants.DIRECTION_NORTH": "north",
  "mxConstants.DIRECTION_SOUTH": "south",
  "mxConstants.DIRECTION_EAST": "east",
  "mxConstants.DIRECTION_WEST": "west",
  "mxConstants.ALIGN_TOP": "top",
  "mxConstants.ALIGN_BOTTOM": "bottom",
  "mxConstants.ALIGN_MIDDLE": "middle",
  "mxConstants.ALIGN_CENTER": "center",
  "mxConstants.ALIGN_LEFT": "left",
  "mxConstants.ALIGN_RIGHT": "right",
  "mxConstants.NONE": "none",
};

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" };

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const n = src.length;
  let i = 0;
  let newline = false;
  const push = (t: Token) => {
    if (newline) t.nl = true;
    newline = false;
    out.push(t);
  };
  while (i < n) {
    const c = src[i];
    if (c === "\n") newline = true;
    if (c === "/" && src[i + 1] === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      if (src.slice(i, e < 0 ? n : e).includes("\n")) newline = true;
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i++;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      let s = "";
      while (j < n && src[j] !== c) {
        if (src[j] === "\\") {
          const e = src[j + 1];
          if (e === "u" && /^[0-9a-fA-F]{4}$/.test(src.slice(j + 2, j + 6))) {
            s += String.fromCharCode(parseInt(src.slice(j + 2, j + 6), 16));
            j += 6;
          } else if (e === "\n") j += 2;
          else {
            s += ESCAPES[e] ?? e ?? "";
            j += 2;
          }
        } else s += src[j++];
      }
      // Template literals with ${} are not evaluable: mark as an identifier so the expression fails.
      push(c === "`" && s.includes("${") ? { t: "i", v: "#template" } : { t: "s", v: s });
      i = j + 1;
      continue;
    }
    if ((c >= "0" && c <= "9") || (c === "." && src[i + 1] >= "0" && src[i + 1] <= "9")) {
      let j = i;
      while (j < n && /[0-9.eExXa-fA-F]/.test(src[j])) {
        if ((src[j] === "e" || src[j] === "E") && (src[j + 1] === "-" || src[j + 1] === "+")) j++;
        j++;
      }
      push({ t: "n", v: Number(src.slice(i, j)) });
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$.]/.test(src[j])) j++;
      push({ t: "i", v: src.slice(i, j) });
      i = j;
      continue;
    }
    push({ t: "p", v: c });
    i++;
  }
  return out;
}

type Value = string | number | undefined;

/** Evaluate tokens [a, b) as + - * / ( ) over strings, numbers and known variables. */
function evaluate(tk: Token[], a: number, b: number, env: Map<string, Value>): Value {
  let p = a;
  const isP = (v: string) => p < b && tk[p].t === "p" && tk[p].v === v;
  const prim = (): Value => {
    if (p >= b) return undefined;
    const t = tk[p];
    if (t.t === "p" && t.v === "(") {
      p++;
      const v = add();
      if (!isP(")")) return undefined;
      p++;
      return v;
    }
    if (t.t === "p" && t.v === "-") {
      p++;
      const v = prim();
      return typeof v === "number" ? -v : undefined;
    }
    p++;
    if (t.t === "s" || t.t === "n") return t.v;
    if (t.t === "i") {
      if (isP("(") || isP("[")) return undefined; // calls and indexing are not evaluated
      if (env.has(t.v)) return env.get(t.v);
      if (t.v in CONSTANTS) return CONSTANTS[t.v];
      return undefined;
    }
    return undefined;
  };
  const mul = (): Value => {
    let v = prim();
    while (isP("*") || isP("/")) {
      const op = tk[p++].v;
      const r = prim();
      v = typeof v === "number" && typeof r === "number" ? (op === "*" ? v * r : v / r) : undefined;
    }
    return v;
  };
  const add = (): Value => {
    let v = mul();
    while (isP("+") || isP("-")) {
      const op = tk[p++].v;
      const r = mul();
      if (op === "+") {
        if (v === undefined || r === undefined) v = undefined;
        else v = typeof v === "number" && typeof r === "number" ? v + r : String(v) + String(r);
      } else v = typeof v === "number" && typeof r === "number" ? v - r : undefined;
    }
    return v;
  };
  const v = add();
  return p === b ? v : undefined;
}

/** Argument ranges of the call whose "(" is at `open`. */
function callArgs(tk: Token[], open: number): Array<[number, number]> {
  let depth = 0;
  let start = open + 1;
  const args: Array<[number, number]> = [];
  for (let p = open; p < tk.length; p++) {
    const t = tk[p];
    if (t.t !== "p") continue;
    if (t.v === "(" || t.v === "[" || t.v === "{") depth++;
    else if (t.v === ")" || t.v === "]" || t.v === "}") {
      depth--;
      if (depth === 0) {
        if (p > start) args.push([start, p]);
        return args;
      }
    } else if (t.v === "," && depth === 1) {
      args.push([start, p]);
      start = p + 1;
    }
  }
  return args;
}

const CONTINUES = new Set(["+", "-", "*", "/", "(", "[", "{", ",", "=", "?", ":", "&", "|", "."]);

/** End (exclusive) of an assignment's right-hand side starting at `from`. */
function rhsEnd(tk: Token[], from: number): number {
  let depth = 0;
  let q = from;
  for (; q < tk.length; q++) {
    const t = tk[q];
    // Automatic semicolon insertion: a value followed by a new line that starts a new statement.
    if (depth === 0 && q > from && t.nl && t.t === "i" && !(tk[q - 1].t === "p" && CONTINUES.has(String(tk[q - 1].v)))) break;
    if (t.t !== "p") continue;
    if (t.v === "(" || t.v === "[" || t.v === "{") depth++;
    else if (t.v === ")" || t.v === "]" || t.v === "}") {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && (t.v === ";" || t.v === ",")) break;
  }
  return q;
}

const lastSegment = (id: string) => id.slice(id.lastIndexOf(".") + 1);
const ENTRY_CALLS = /(^|\.)createVertexTemplateEntry$/;
const PALETTE_CALLS = /(^|\.)(addPaletteFunctions|addPalette)$/;

/** Every `createVertexTemplateEntry` whose style could be evaluated, in file order. */
export function extractSidebarEntries(src: string): SidebarEntry[] {
  const tk = tokenize(src);
  const env = new Map<string, Value>();
  const calls = new Map<string, Value[]>();
  const out: SidebarEntry[] = [];
  // Entries are created inside the fns array BEFORE addPaletteFunctions(id, title, ..., fns) names the
  // palette, so titles are assigned when the palette call is reached.
  let pending: SidebarEntry[] = [];
  // Entries written inline in the palette call's argument list get its title directly.
  let inside: { title: string | undefined; end: number } | null = null;
  for (let p = 0; p < tk.length; p++) {
    if (inside && p >= inside.end) inside = null;
    const t = tk[p];
    if (t.t !== "i") continue;
    const next = tk[p + 1];
    const after = tk[p + 2];
    // Function definitions `X.addFooPalette = function(a, b)`: bind the parameters to the values the
    // dispatcher passed (`this.addFooPalette(gn, s + 'foo/')`, which comes earlier in the file).
    if (next?.t === "p" && next.v === "=" && after?.t === "i" && after.v === "function" && tk[p + 3]?.v === "(") {
      const params: string[] = [];
      let q = p + 4;
      for (; q < tk.length && tk[q].v !== ")"; q++) if (tk[q].t === "i") params.push(String(tk[q].v));
      const passed = calls.get(lastSegment(t.v));
      params.forEach((name, i) => {
        const v = passed?.[i];
        if (v === undefined) env.delete(name);
        else env.set(name, v);
      });
      p = q;
      continue;
    }
    // Assignments: x = expr, x += expr (but not ==, ===).
    if (next?.t === "p" && next.v === "=" && !(after?.t === "p" && after.v === "=")) {
      const end = rhsEnd(tk, p + 2);
      const v = evaluate(tk, p + 2, end, env);
      if (v === undefined) env.delete(t.v);
      else env.set(t.v, v);
      continue;
    }
    if (next?.t === "p" && next.v === "+" && after?.t === "p" && after.v === "=") {
      const end = rhsEnd(tk, p + 3);
      const v = evaluate(tk, p + 3, end, env);
      const old = env.get(t.v);
      if (v === undefined || old === undefined) env.delete(t.v);
      else env.set(t.v, typeof old === "number" && typeof v === "number" ? old + v : String(old) + String(v));
      continue;
    }
    if (!(next?.t === "p" && next.v === "(")) continue;
    if (/^add\w+$/.test(lastSegment(t.v)) && !ENTRY_CALLS.test(t.v) && !PALETTE_CALLS.test(t.v)) {
      const args = callArgs(tk, p + 1);
      if (!calls.has(lastSegment(t.v))) calls.set(lastSegment(t.v), args.map(([a, b]) => evaluate(tk, a, b, env)));
      continue;
    }
    if (ENTRY_CALLS.test(t.v)) {
      const args = callArgs(tk, p + 1);
      const ev = (i: number) => (args[i] ? evaluate(tk, args[i][0], args[i][1], env) : undefined);
      const style = ev(0);
      if (typeof style !== "string" || !style) continue;
      const w = ev(1);
      const h = ev(2);
      const value = ev(3);
      const title = ev(4);
      const e: SidebarEntry = { style };
      if (typeof w === "number" && Number.isFinite(w)) e.w = w;
      if (typeof h === "number" && Number.isFinite(h)) e.h = h;
      const name = typeof title === "string" && title.trim() ? title : typeof value === "string" && value.trim() && !/[<>]/.test(value) ? value : undefined;
      if (name) e.title = name.replace(/\s+/g, " ").trim();
      out.push(e);
      if (inside) {
        if (inside.title) e.palette = inside.title;
      } else pending.push(e);
    } else if (PALETTE_CALLS.test(t.v)) {
      const args = callArgs(tk, p + 1);
      const v = args[1] ? evaluate(tk, args[1][0], args[1][1], env) : undefined;
      const title = typeof v === "string" && v.trim() ? v.trim() : undefined;
      if (title) for (const e of pending) e.palette = title;
      pending = [];
      if (args.length) inside = { title, end: args[args.length - 1][1] };
    }
  }
  return out;
}
