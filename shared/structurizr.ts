// Structurizr DSL -> diagram spec, a subset (plan-upgrades item 14): the `model` block's people,
// software systems, containers and components (`id = person "Name" "Description"`, nested blocks),
// relationships (`a -> b "Description" "Technology"`, also inside an element's block with `this`), and
// `!identifiers` ignored. Software systems with containers become zones (containers with components:
// nested zones); people are person shapes; tags "Database" / "Queue" pick cylinder / queue. Views are
// not read: everything in the model is drawn. Pure.

type Loose = Record<string, unknown>;

interface Tok {
  t: "word" | "str" | "{" | "}" | "->" | "=" | "nl";
  v: string;
}

function tokens(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "\n") {
      out.push({ t: "nl", v: "" });
      i++;
    } else if (/\s/.test(c)) i++;
    else if (c === "#" || (c === "/" && src[i + 1] === "/")) while (i < src.length && src[i] !== "\n") i++;
    else if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
    } else if (c === '"') {
      let j = i + 1;
      let s = "";
      while (j < src.length && src[j] !== '"') {
        if (src[j] === "\\" && j + 1 < src.length) j++;
        s += src[j++];
      }
      out.push({ t: "str", v: s });
      i = j + 1;
    } else if (c === "{" || c === "}" || c === "=") {
      out.push({ t: c, v: c });
      i++;
    } else if (c === "-" && src[i + 1] === ">") {
      out.push({ t: "->", v: "->" });
      i += 2;
    } else {
      let j = i;
      while (j < src.length && !/[\s{}="]/.test(src[j]) && !(src[j] === "-" && src[j + 1] === ">")) j++;
      out.push({ t: "word", v: src.slice(i, j) });
      i = j;
    }
  }
  return out;
}

const KINDS = new Set(["person", "softwaresystem", "container", "component"]);

export function structurizrToSpec(src: string): { spec: Loose; warnings: string[] } {
  const toks = tokens(src);
  const elements = new Map<string, { id: string; kind: string; name: string; parent?: string; desc?: string; tech?: string; tags?: string }>();
  const rels: { from: string; to: string; label?: string }[] = [];
  const warnings = new Set<string>();
  let i = 0;
  let anon = 0;
  const line = () => {
    const out: Tok[] = [];
    while (i < toks.length && toks[i].t !== "nl" && toks[i].t !== "{" && toks[i].t !== "}") out.push(toks[i++]);
    return out;
  };
  const skipBlock = () => {
    let depth = 0;
    do {
      if (toks[i]?.t === "{") depth++;
      if (toks[i]?.t === "}") depth--;
      i++;
    } while (i < toks.length && depth > 0);
  };
  const walk = (parent: string | undefined, inModel: boolean) => {
    while (i < toks.length) {
      const tk = toks[i];
      if (tk.t === "nl") {
        i++;
        continue;
      }
      if (tk.t === "}") {
        i++;
        return;
      }
      const ln = line();
      const opens = toks[i]?.t === "{";
      if (!ln.length) {
        if (opens) skipBlock();
        continue;
      }
      const words = ln.map((x) => x.v);
      const kw = ln[0].v.toLowerCase();
      if (kw === "workspace" && opens) {
        i++;
        walk(undefined, false);
        continue;
      }
      if (kw === "model" && opens) {
        i++;
        walk(undefined, true);
        continue;
      }
      if (!inModel) {
        if (opens) skipBlock();
        if (kw === "views") warnings.add("views are not read: the whole model is drawn");
        continue;
      }
      if (kw === "group" && opens) {
        i++;
        walk(parent, true);
        continue;
      }
      // a -> b "desc" "tech"  (also "this -> b" inside an element)
      const arrow = ln.findIndex((x) => x.t === "->");
      if (arrow > 0) {
        const from = ln[arrow - 1].v === "this" ? parent : ln[arrow - 1].v;
        const to = ln[arrow + 1]?.v;
        const strs = ln.slice(arrow + 2).filter((x) => x.t === "str").map((x) => x.v);
        if (from && to) rels.push({ from, to, ...(strs[0] ? { label: strs[0] } : {}) });
        if (opens) skipBlock();
        continue;
      }
      const eq = ln.findIndex((x) => x.t === "=");
      const kindAt = eq >= 0 ? eq + 1 : 0;
      const kind = ln[kindAt]?.v.toLowerCase();
      if (kind && KINDS.has(kind)) {
        const strs = ln.slice(kindAt + 1).filter((x) => x.t === "str").map((x) => x.v);
        const id = eq > 0 ? words[0] : `${kind}-${++anon}`;
        elements.set(id, { id, kind, name: strs[0] ?? id, ...(parent ? { parent } : {}), desc: strs[1], tech: kind === "container" || kind === "component" ? strs[2] : undefined, tags: kind === "container" || kind === "component" ? strs[3] : strs[2] });
        if (opens) {
          i++;
          walk(id, true);
        }
        continue;
      }
      if (/^(tags|description|technology|url|properties|perspectives|!)/i.test(kw) && opens) skipBlock();
      else if (opens) skipBlock();
    }
  };
  walk(undefined, false);
  if (!elements.size) throw new Error("Structurizr: no people, software systems or containers in a model { } block");
  const hasChildren = new Set([...elements.values()].map((e) => e.parent).filter(Boolean) as string[]);
  const zones: Loose[] = [];
  const nodes: Loose[] = [];
  for (const e of elements.values()) {
    if (hasChildren.has(e.id)) {
      zones.push({ id: e.id, label: e.name, ...(e.parent ? { parent: e.parent } : {}), kind: e.kind === "softwaresystem" ? "group" : "tier" });
      continue;
    }
    const tags = (e.tags ?? "").toLowerCase();
    nodes.push({
      id: e.id,
      label: e.name,
      ...(e.parent ? { zone: e.parent } : {}),
      ...(e.kind === "person" ? { shape: "actor" } : /database|db\b/.test(tags) || /database|sql|postgres|mysql/i.test(e.tech ?? "") ? { shape: "cylinder" } : /queue|topic/.test(tags) ? { shape: "queue" } : {}),
      ...(e.tech ? { subtitle: `[${e.tech}]` } : {}),
      kind: e.kind === "softwaresystem" ? "software system" : e.kind,
      ...(e.desc ? { data: { description: e.desc } } : {}),
    });
  }
  // A relationship to a system drawn as a zone stays (arrows may end at zones).
  const ids = new Set([...nodes.map((n) => n.id as string), ...zones.map((z) => z.id as string)]);
  const edges = rels.filter((r) => ids.has(r.from) && ids.has(r.to) && r.from !== r.to);
  return { spec: { direction: "down", nodes, edges, zones }, warnings: [...warnings] };
}
