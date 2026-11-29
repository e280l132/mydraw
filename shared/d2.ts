// D2 (d2lang.com) -> diagram spec, a subset (plan-upgrades item 14): nodes (`a`, `a: Label`), connections
// (`a -> b: label`, `<-`, `<->`, `--`, chains `a -> b -> c`), containers (`net: Network { web; db }` and
// dotted references `net.web`) as zones, `shape:` (cylinder, oval/circle, diamond, hexagon, person, cloud,
// queue, page/document) and `label:` in blocks, top-level `direction:`. Styles, icons and globs are ignored
// (reported once). Pure.

type Loose = Record<string, unknown>;

const SHAPES: Record<string, string> = { cylinder: "cylinder", oval: "ellipse", circle: "ellipse", diamond: "diamond", hexagon: "hexagon", person: "actor", cloud: "cloud", queue: "queue", page: "document", document: "document", rectangle: "rectangle", square: "rectangle", package: "folder", stored_data: "cylinder" };
const ARROW = /\s*(<->|<-|->|--)\s*/;

/** Split on `;` and newlines outside quotes and braces kept per statement. */
function statements(src: string): string[] {
  const out: string[] = [];
  let cur = "";
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      cur += c;
      if (c === quote && src[i - 1] !== "\\") quote = null;
      continue;
    }
    if (c === "#" && depth === 0 && (i === 0 || /\s/.test(src[i - 1]))) {
      while (i < src.length && src[i] !== "\n") i++;
      i--;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    if (c === "{") depth++;
    if (c === "}") depth--;
    if ((c === "\n" || c === ";") && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += c;
  }
  if (depth !== 0) throw new Error("D2: unbalanced { }");
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const unq = (s: string) => s.trim().replace(/^"(.*)"$/s, "$1").replace(/^'(.*)'$/s, "$1");

export function d2ToSpec(src: string): { spec: Loose; warnings: string[] } {
  const nodes = new Map<string, Loose>();
  const zones = new Map<string, Loose>();
  const edges: Loose[] = [];
  const warnings = new Set<string>();
  let direction: string | undefined;

  const idOf = (path: string[]) => path.join(".");
  const ensureZone = (path: string[]) => {
    for (let i = 1; i <= path.length; i++) {
      const id = idOf(path.slice(0, i));
      const n = nodes.get(id);
      if (n) {
        nodes.delete(id);
        zones.set(id, { id, label: n.label, ...(i > 1 ? { parent: idOf(path.slice(0, i - 1)) } : {}) });
      } else if (!zones.has(id)) zones.set(id, { id, label: path[i - 1], ...(i > 1 ? { parent: idOf(path.slice(0, i - 1)) } : {}) });
    }
  };
  const ensureNode = (path: string[]) => {
    const id = idOf(path);
    if (zones.has(id) || nodes.has(id)) return id;
    if (path.length > 1) ensureZone(path.slice(0, -1));
    nodes.set(id, { id, label: path[path.length - 1], ...(path.length > 1 ? { zone: idOf(path.slice(0, -1)) } : {}) });
    return id;
  };

  const block = (body: string, scope: string[], target: string | null) => {
    for (const st of statements(body)) {
      const braced = /^(.*?)\{([\s\S]*)\}$/.exec(st);
      const head = braced ? braced[1].trim() : st;
      if (ARROW.test(head.split(":")[0]) || /(<->|<-|->|--)/.test(head.replace(/:.*$/s, ""))) {
        const [chain, ...labelParts] = head.split(/:(.*)/s);
        const label = labelParts[0] ? unq(labelParts[0]) : undefined;
        const parts = chain.split(ARROW);
        for (let i = 0; i + 2 < parts.length; i += 2) {
          const a = ensureNode([...scope, ...unq(parts[i]).split(".").map((x) => x.trim())]);
          const b = ensureNode([...scope, ...unq(parts[i + 2]).split(".").map((x) => x.trim())]);
          const op = parts[i + 1];
          const [from, to] = op === "<-" ? [b, a] : [a, b];
          edges.push({ from, to, ...(label && i + 2 === parts.length - 1 ? { label } : {}), ...(op === "<->" ? { arrow: "both" } : op === "--" ? { arrow: "none" } : {}) });
        }
        if (braced) warnings.add("connection blocks (styles) are ignored");
        continue;
      }
      const m = /^([^:]+?)\s*(?::\s*(.*))?$/s.exec(head);
      if (!m) continue;
      const key = unq(m[1]);
      const value = m[2] !== undefined ? unq(m[2]) : undefined;
      if (key === "direction" && !scope.length) {
        direction = ["right", "left", "up", "down"].includes(value ?? "") ? value : undefined;
        continue;
      }
      if (key === "shape" && target) {
        const s = SHAPES[value ?? ""];
        if (s && nodes.has(target)) nodes.get(target)!.shape = s;
        continue;
      }
      if (key === "label" && target) {
        const t = nodes.get(target) ?? zones.get(target);
        if (t && value) t.label = value;
        continue;
      }
      const IGNORED = ["style", "icon", "tooltip", "link", "near", "width", "height", "class", "classes", "vars"];
      const ignoredPart = key.split(".").find((p) => IGNORED.includes(p.trim()));
      if (ignoredPart) {
        warnings.add(`${ignoredPart} is ignored`);
        continue;
      }
      const path = [...scope, ...key.split(".").map((x) => x.trim())];
      if (braced && /\S/.test(braced[2]) && statements(braced[2]).some((x) => !/^(shape|label|style|icon|tooltip|link)\b/.test(x) && !x.startsWith("style."))) {
        ensureZone(path);
        if (value) zones.get(idOf(path))!.label = value;
        block(braced[2], path, idOf(path));
      } else {
        const id = ensureNode(path);
        if (value) (nodes.get(id) ?? zones.get(id))!.label = value;
        if (braced) block(braced[2], path, id);
      }
    }
  };
  block(src, [], null);
  if (!nodes.size && !zones.size) throw new Error("D2: no shapes found");
  return { spec: { ...(direction ? { direction } : {}), nodes: [...nodes.values()], edges, zones: [...zones.values()] }, warnings: [...warnings] };
}
