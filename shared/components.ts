// Components (plan-upgrades item 19): a selection turned into a reusable definition, placed as
// linked instances. Editing the definition updates every instance; each instance keeps its own
// position, uniform scale, ids (so arrows bound to it stay bound) and overrides (label text,
// properties, colours, its icon).
//
// Pure (no DOM, no Excalidraw):
//   drawing meta  `components: [{id, name, version, elements, files?}]` in the file's "mydrawData"
//                 key; `elements` are relative to the definition's top-left and their ids are the
//                 member keys.
//   instance      every member carries customData.mydrawInstance = {component, version, key,
//                 overrides?}; the members of one instance share a group (the "instance group",
//                 right after the definition's own groups in `groupIds`).
import { cloneElements, type CloneEl } from "./cloneElements";
import { normalizeMaster, type MasterSpec } from "./master";

export const INSTANCE_KEY = "mydrawInstance";
export const COMPONENTS_MAX = 200;
const ELEMENTS_MAX = 500;

/** Element fields the model reads; everything else is carried as it is. */
export interface CompEl extends CloneEl {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ComponentDef {
  id: string;
  name: string;
  /** Starts at 1, +1 on every saved edit. */
  version: number;
  /** Relative to the top-left (0, 0); `id` = the member key. */
  elements: CompEl[];
  /** Image files the elements use (fileId -> Excalidraw BinaryFileData), so the definition outlives its instances. */
  files?: Record<string, unknown>;
  /** Master page (item 21, shared/master.ts): this component is shown on every frame. */
  master?: MasterSpec;
}

/** What an instance keeps of its own when the definition changes. */
export interface Overrides {
  /** Text as typed (text members). */
  text?: string;
  strokeColor?: string;
  backgroundColor?: string;
  /** The member's own properties (customData keys that are not mydraw*). */
  props?: Record<string, unknown>;
  /** Its own icon: fileId + the icon keys of customData (recolor / hand-drawn). */
  icon?: Record<string, unknown>;
  link?: string | null;
}

export interface InstanceRef {
  component: string;
  version: number;
  key: string;
  overrides?: Overrides;
}

export interface Instance {
  component: string;
  /** Stable for one instance: component + its instance group. */
  key: string;
  members: CompEl[];
}

export interface IdGen {
  id(): string;
  int(): number;
  now: number;
}

/** customData keys of an icon's look (recolor, hand-drawn): part of the `icon` override. */
export const ICON_KEYS = ["mydrawIconColor", "mydrawOriginalSvg", "mydrawOriginalImage", "mydrawIconSketch"] as const;
/** customData keys that belong to where an instance sits, never to the definition. */
const PLACE_KEYS = ["mydrawZoneId", "mydrawPinned", "mydrawMasterOf", INSTANCE_KEY] as const;
const OVERRIDE_FIELDS = ["text", "strokeColor", "backgroundColor", "props", "icon", "link"] as const;
type OverrideField = (typeof OVERRIDE_FIELDS)[number];

const isLinear = (e: { type: string }) => e.type === "arrow" || e.type === "line";
const isUserKey = (k: string) => !k.startsWith("mydraw");
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

// ---------- reading ----------

export function instanceRef(el: { customData?: Record<string, unknown> | null } | undefined | null): InstanceRef | null {
  const r = el?.customData?.[INSTANCE_KEY] as Partial<InstanceRef> | undefined;
  if (!r || typeof r !== "object" || typeof r.component !== "string" || typeof r.key !== "string") return null;
  return { component: r.component, version: num(r.version, 1), key: r.key, ...(r.overrides && typeof r.overrides === "object" ? { overrides: r.overrides } : {}) };
}

/** Untrusted `components` value -> valid definitions (unique ids and names, sane sizes). */
export function normalizeComponents(raw: unknown): ComponentDef[] {
  if (!Array.isArray(raw)) return [];
  const out: ComponentDef[] = [];
  for (const c of raw) {
    if (!c || typeof c !== "object") continue;
    const r = c as Record<string, unknown>;
    const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : null;
    const name = typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 80) : null;
    if (!id || !name || out.some((d) => d.id === id || d.name.toLowerCase() === name.toLowerCase())) continue;
    const elements = (Array.isArray(r.elements) ? r.elements : [])
      .filter((e): e is CompEl => !!e && typeof e === "object" && typeof (e as CompEl).id === "string" && typeof (e as CompEl).type === "string")
      .map((e) => ({ ...e, x: num(e.x), y: num(e.y), width: num(e.width), height: num(e.height), groupIds: Array.isArray(e.groupIds) ? e.groupIds.filter((g) => typeof g === "string") : [] }))
      .slice(0, ELEMENTS_MAX);
    if (!elements.length) continue;
    const files = r.files && typeof r.files === "object" && !Array.isArray(r.files) ? (r.files as Record<string, unknown>) : undefined;
    const master = normalizeMaster(r.master);
    out.push({ id, name, version: Math.max(1, Math.floor(num(r.version, 1))), elements, ...(files && Object.keys(files).length ? { files } : {}), ...(master ? { master } : {}) });
    if (out.length >= COMPONENTS_MAX) break;
  }
  return out;
}

/** By id, else by name (case-insensitive). */
export function findComponent(list: readonly ComponentDef[], ref: string): ComponentDef | undefined {
  const r = ref.trim();
  return list.find((c) => c.id === r) ?? list.find((c) => c.name.toLowerCase() === r.toLowerCase());
}

/** "cmp-server", "cmp-server-2", ... unique in `list`. */
export function newComponentId(name: string, list: readonly ComponentDef[]): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "component";
  let id = `cmp-${slug}`;
  for (let i = 2; list.some((c) => c.id === id); i++) id = `cmp-${slug}-${i}`;
  return id;
}

/** Replace the definition with the same id (or add it). */
export function upsertComponent(list: readonly ComponentDef[], def: ComponentDef): ComponentDef[] {
  const i = list.findIndex((c) => c.id === def.id);
  return i < 0 ? [...list, def] : list.map((c, j) => (j === i ? def : c));
}

/** The member an instance is "about": an icon node, else the largest shape, else the first element. */
export function mainKey(def: ComponentDef): string {
  const els = def.elements;
  const node = els.find((e) => e.customData?.mydrawNode);
  if (node) return node.id;
  const shapes = els.filter((e) => e.type !== "text" && !isLinear(e));
  if (shapes.length) return shapes.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a)).id;
  return els[0].id;
}

/** The text that is the instance's label: the main member's bound text, else the first text. */
export function labelKey(def: ComponentDef): string | null {
  const main = mainKey(def);
  const els = def.elements;
  return (els.find((e) => e.type === "text" && e.containerId === main) ?? els.find((e) => e.type === "text"))?.id ?? null;
}

/** Every instance in a scene (live elements), grouped by component and instance group. */
export function instancesOf(elements: readonly CompEl[], defs: readonly ComponentDef[], component?: string): Instance[] {
  const out = new Map<string, Instance>();
  const byId = new Map(defs.map((d) => [d.id, d]));
  for (const el of elements) {
    if (el.isDeleted) continue;
    const ref = instanceRef(el);
    if (!ref || (component && ref.component !== component)) continue;
    const g = instanceGroupOf(el, ref, byId.get(ref.component)) ?? `el:${el.id}`;
    const key = `${ref.component}|${g}`;
    let inst = out.get(key);
    if (!inst) out.set(key, (inst = { component: ref.component, key, members: [] }));
    inst.members.push(el);
  }
  return [...out.values()];
}

/** The instance group of a member: right after its definition element's own groups. */
export function instanceGroupOf(el: CompEl, ref: InstanceRef, def: ComponentDef | undefined): string | null {
  const d = def?.elements.find((e) => e.id === ref.key);
  const n = d ? d.groupIds.length : Math.max(0, el.groupIds.length - 1);
  return el.groupIds[n] ?? null;
}

/** The instance a scene element belongs to. */
export function instanceOfElement(id: string, elements: readonly CompEl[], defs: readonly ComponentDef[]): Instance | null {
  return instancesOf(elements, defs).find((i) => i.members.some((m) => m.id === id)) ?? null;
}

// ---------- geometry ----------

export interface Placement {
  /** Scene position of the definition's (0, 0). */
  x: number;
  y: number;
  scale: number;
}

/** Where an instance sits and how much it is scaled, read from its members against `def`. */
export function placementOf(members: readonly CompEl[], def: ComponentDef): Placement | null {
  const byKey = new Map<string, CompEl>();
  for (const m of members) {
    const r = instanceRef(m);
    if (r) byKey.set(r.key, m);
  }
  let scale: number | null = null;
  let anchor: { m: CompEl; d: CompEl } | null = null;
  for (const d of def.elements) {
    const m = byKey.get(d.id);
    if (!m) continue;
    anchor ??= { m, d };
    if (d.type === "text") continue;
    if (d.width > 0.5) scale = m.width / d.width;
    else if (d.height > 0.5) scale = m.height / d.height;
    else continue;
    anchor = { m, d };
    break;
  }
  if (!anchor) return null;
  if (scale === null && anchor.d.type === "text") scale = num(anchor.m.fontSize, 1) / num(anchor.d.fontSize, 1);
  if (!scale || !Number.isFinite(scale) || scale <= 0) scale = 1;
  return { x: anchor.m.x - anchor.d.x * scale, y: anchor.m.y - anchor.d.y * scale, scale };
}

/** A definition element placed at `at`, scaled; `offset` = where the definition's (0, 0) is in the frame `at` was read in. */
function transform(d: CompEl, at: Placement, offset = { x: 0, y: 0 }): Record<string, unknown> {
  const s = at.scale;
  const out: Record<string, unknown> = { ...d, x: at.x + (d.x + offset.x) * s, y: at.y + (d.y + offset.y) * s, width: d.width * s, height: d.height * s };
  if (Array.isArray(d.points)) out.points = (d.points as [number, number][]).map(([px, py]) => [px * s, py * s]);
  if (d.type === "text" && typeof d.fontSize === "number") out.fontSize = d.fontSize * s;
  if (s !== 1 && Array.isArray(d.fixedSegments)) out.fixedSegments = null;
  return out;
}

/** Bounds of elements (arrows and lines by their points). */
export function elementBounds(els: readonly CompEl[]): { x: number; y: number; width: number; height: number } {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const e of els) {
    if (Array.isArray(e.points) && (e.points as unknown[]).length) {
      for (const [px, py] of e.points as [number, number][]) {
        x1 = Math.min(x1, e.x + px);
        y1 = Math.min(y1, e.y + py);
        x2 = Math.max(x2, e.x + px);
        y2 = Math.max(y2, e.y + py);
      }
    } else {
      x1 = Math.min(x1, e.x);
      y1 = Math.min(y1, e.y);
      x2 = Math.max(x2, e.x + e.width);
      y2 = Math.max(y2, e.y + e.height);
    }
  }
  return Number.isFinite(x1) ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : { x: 0, y: 0, width: 0, height: 0 };
}

// ---------- overrides ----------

function userProps(cd: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(cd ?? {}).filter(([k, v]) => isUserKey(k) && v !== undefined && v !== null));
}

function iconOf(el: CompEl): Record<string, unknown> {
  const out: Record<string, unknown> = { fileId: el.fileId ?? null };
  for (const k of ICON_KEYS) if (el.customData?.[k] !== undefined) out[k] = el.customData[k];
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const textOf = (el: CompEl) => String(el.originalText ?? el.text ?? "");

/** Value of an override field on an element (undefined = the field does not apply). */
function fieldOf(el: CompEl, f: OverrideField): unknown {
  switch (f) {
    case "text":
      return el.type === "text" ? textOf(el) : undefined;
    case "strokeColor":
    case "backgroundColor":
      return el[f];
    case "props":
      return userProps(el.customData);
    case "icon":
      return el.type === "image" ? iconOf(el) : undefined;
    case "link":
      return el.link ?? null;
  }
}

/** Where `member` differs from its definition element `d` (in the fields an instance may override). */
export function detectOverrides(member: CompEl, d: CompEl): Overrides {
  const out: Record<string, unknown> = {};
  for (const f of OVERRIDE_FIELDS) {
    const v = fieldOf(member, f);
    if (v !== undefined && !same(v, fieldOf(d, f))) out[f] = v;
  }
  return out as Overrides;
}

/** Stored overrides, then what differs now (newer wins). */
export function memberOverrides(member: CompEl, d: CompEl | undefined): Overrides {
  const stored = instanceRef(member)?.overrides ?? {};
  return d ? { ...stored, ...detectOverrides(member, d) } : { ...stored };
}

/** Apply overrides to a (placed) definition element; drops the ones equal to the definition. */
function applyOverrides(el: Record<string, unknown>, o: Overrides): { el: Record<string, unknown>; kept: Overrides } {
  const kept: Record<string, unknown> = {};
  const e = el as CompEl;
  for (const f of OVERRIDE_FIELDS) {
    const v = o[f];
    if (v === undefined || fieldOf(e, f) === undefined || same(v, fieldOf(e, f))) continue;
    kept[f] = v;
    switch (f) {
      case "text":
        el.text = String(v);
        el.originalText = String(v);
        break;
      case "strokeColor":
      case "backgroundColor":
      case "link":
        el[f] = v;
        break;
      case "props": {
        const cd = Object.fromEntries(Object.entries((el.customData as Record<string, unknown>) ?? {}).filter(([k]) => !isUserKey(k)));
        el.customData = { ...cd, ...(v as Record<string, unknown>) };
        break;
      }
      case "icon": {
        const { fileId, ...keys } = v as Record<string, unknown>;
        const cd = { ...((el.customData as Record<string, unknown>) ?? {}) };
        for (const k of ICON_KEYS) delete cd[k];
        el.customData = { ...cd, ...keys };
        if (typeof fileId === "string") el.fileId = fileId;
        break;
      }
    }
  }
  return { el, kept: kept as Overrides };
}

// ---------- making definitions ----------

const VOLATILE = ["version", "versionNonce", "updated", "index", "isDeleted", "frameId", "lastCommittedPoint", "locked"] as const;

function stripPlace(cd: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!cd) return null;
  const out = { ...cd };
  for (const k of PLACE_KEYS) delete out[k];
  return Object.keys(out).length ? out : null;
}

export interface FromInstanceOptions {
  /** The definition being edited (an edit) or none (a new component from plain elements). */
  old?: ComponentDef;
  /**
   * Edit mode: the members as they were when editing started (by id), and the instance's overrides
   * then (`memberOverrides`). A field the instance overrides keeps the old definition's value unless
   * it was changed while editing. Without them only the stored overrides are kept out.
   */
  before?: ReadonlyMap<string, CompEl>;
  overrides?: ReadonlyMap<string, Overrides>;
}

/**
 * The definition elements for `members` (an instance being edited plus elements added while editing,
 * or a plain selection): unscaled, relative to their top-left, ids = member keys (new elements keep
 * their scene id as key), links between them kept and links to the outside dropped. `offset` is
 * where the new (0, 0) lies in the old definition's frame (sync places instances with it).
 */
export function defElementsFrom(members: readonly CompEl[], opts: FromInstanceOptions = {}): { elements: CompEl[]; offset: { x: number; y: number } } {
  const live = members.filter((m) => !m.isDeleted);
  if (!live.length) throw new Error("nothing to make a component from");
  const old = opts.old;
  const oldByKey = new Map(old?.elements.map((e) => [e.id, e]) ?? []);
  const refs = live.filter((m) => old && instanceRef(m)?.component === old.id);
  const place = old ? placementOf(refs, old) : null;
  const s = place?.scale ?? 1;
  const ox = place?.x ?? 0;
  const oy = place?.y ?? 0;
  // Keys: definition key for members, the scene id for anything new.
  const keyOf = new Map(live.map((m) => [m.id, (old && instanceRef(m)?.component === old.id ? instanceRef(m)!.key : null) ?? m.id]));
  // Instance group (and the groups around it) come off; the definition's own groups map back to their ids.
  const groupBack = new Map<string, string>();
  let instanceGroup: string | null = null;
  for (const m of refs) {
    const d = oldByKey.get(instanceRef(m)!.key);
    if (!d) continue;
    d.groupIds.forEach((g, i) => m.groupIds[i] && groupBack.set(m.groupIds[i], g));
    instanceGroup ??= m.groupIds[d.groupIds.length] ?? null;
  }
  const out: CompEl[] = live.map((m) => {
    const ref = old ? instanceRef(m) : null;
    const d = ref && ref.component === old!.id ? oldByKey.get(ref.key) : undefined;
    const e: Record<string, unknown> = { ...m, id: keyOf.get(m.id)! };
    for (const k of VOLATILE) delete e[k];
    // Unscale into the definition's frame.
    e.x = (m.x - ox) / s;
    e.y = (m.y - oy) / s;
    e.width = m.width / s;
    e.height = m.height / s;
    if (Array.isArray(m.points)) e.points = (m.points as [number, number][]).map(([px, py]) => [px / s, py / s]);
    if (m.type === "text" && typeof m.fontSize === "number") e.fontSize = m.fontSize / s;
    // Groups: up to the instance group, mapped back.
    const cut = instanceGroup ? m.groupIds.indexOf(instanceGroup) : -1;
    e.groupIds = (cut >= 0 ? m.groupIds.slice(0, cut) : m.groupIds).map((g) => groupBack.get(g) ?? g);
    // Links inside the set.
    e.boundElements = (m.boundElements ?? []).filter((b) => keyOf.has(b.id)).map((b) => ({ ...b, id: keyOf.get(b.id)! }));
    if ("containerId" in m) e.containerId = m.containerId && keyOf.has(m.containerId as string) ? keyOf.get(m.containerId as string) : null;
    for (const k of ["startBinding", "endBinding"] as const) {
      const b = m[k] as { elementId: string } | null | undefined;
      if (b) e[k] = keyOf.has(b.elementId) ? { ...b, elementId: keyOf.get(b.elementId) } : null;
    }
    e.customData = stripPlace(m.customData);
    if (!e.customData) delete e.customData;
    // Overridden fields keep the definition's value unless changed while editing.
    if (d) {
      // Without edit-mode overrides (update_component) only the stored ones count: the rest is the edit.
      const o = opts.overrides?.get(m.id) ?? instanceRef(m)?.overrides ?? {};
      const was = opts.before?.get(m.id);
      const keep: Overrides = {};
      for (const f of OVERRIDE_FIELDS) {
        if (o[f] === undefined) continue;
        if (was && !same(fieldOf(m, f), fieldOf(was, f))) continue;
        (keep as Record<string, unknown>)[f] = fieldOf(d, f);
      }
      const back = applyOverrides(e, keep).el;
      return back as CompEl;
    }
    return e as CompEl;
  });
  const b = elementBounds(out);
  for (const e of out) {
    e.x -= b.x;
    e.y -= b.y;
  }
  return { elements: out, offset: { x: b.x, y: b.y } };
}

/** A new definition from plain elements (the members of the first instance). */
export function componentFromElements(elements: readonly CompEl[], name: string, list: readonly ComponentDef[]): ComponentDef {
  const n = name.trim();
  if (!n) throw new Error("a component needs a name");
  if (list.some((c) => c.name.toLowerCase() === n.toLowerCase())) throw new Error(`there is already a component named "${n}"`);
  if (elements.some((e) => instanceRef(e))) throw new Error("the selection already holds a component instance (detach it first)");
  const { elements: els } = defElementsFrom(elements);
  return { id: newComponentId(n, list), name: n.slice(0, 80), version: 1, elements: els };
}

/**
 * The selection becomes the first instance of `def` (made from it by `componentFromElements`): each
 * element gets its instance ref and they are grouped together. Returns the updated elements.
 */
export function adoptAsInstance<T extends CompEl>(elements: readonly T[], def: ComponentDef, gen: IdGen): T[] {
  const group = gen.id();
  const live = elements.filter((e) => !e.isDeleted);
  return live.map((e) => {
    const ref: InstanceRef = { component: def.id, version: def.version, key: e.id };
    return { ...e, groupIds: [...e.groupIds, group], customData: { ...(e.customData ?? {}), [INSTANCE_KEY]: ref }, version: num(e.version, 1) + 1, versionNonce: gen.int(), updated: gen.now } as T;
  });
}

// ---------- instances ----------

export interface InstantiateOptions {
  /** Uniform scale (default 1). */
  scale?: number;
  /** Text for the instance's label (`labelKey`). */
  label?: string;
  /** Properties on the main member (`mainKey`). */
  properties?: Record<string, unknown>;
  /** Per member key. */
  overrides?: Record<string, Overrides>;
  /** Scene ids for some member keys (build_diagram gives the main member the node's id). */
  ids?: Record<string, string>;
}

/** A new instance with its top-left at `at`. */
export function instantiate(def: ComponentDef, at: { x: number; y: number }, gen: IdGen, opts: InstantiateOptions = {}): CompEl[] {
  const scale = opts.scale && opts.scale > 0 ? opts.scale : 1;
  const ids = new Map(Object.entries(opts.ids ?? {}));
  const cloned = cloneElements(def.elements, { ...gen, ids });
  const group = gen.id();
  const main = mainKey(def);
  const label = labelKey(def);
  return cloned.map((c, i) => {
    const d = def.elements[i];
    const placed = transform({ ...c, x: d.x, y: d.y } as CompEl, { x: at.x, y: at.y, scale });
    placed.groupIds = [...c.groupIds, group];
    // Definitions leave these out; Excalidraw needs them set (its drag-select only takes `locked === false`).
    placed.locked = false;
    placed.isDeleted = false;
    const o: Overrides = { ...(opts.overrides?.[d.id] ?? {}) };
    if (d.id === label && opts.label !== undefined) o.text = opts.label;
    if (d.id === main && opts.properties) o.props = { ...userProps(d.customData), ...opts.properties };
    const { el, kept } = applyOverrides(placed, o);
    const ref: InstanceRef = { component: def.id, version: def.version, key: d.id, ...(Object.keys(kept).length ? { overrides: kept } : {}) };
    el.customData = { ...((el.customData as Record<string, unknown>) ?? {}), [INSTANCE_KEY]: ref };
    return el as CompEl;
  });
}

export interface SyncOptions {
  /** The definition the instance was placed with (default `def`): its position and scale are read against it. */
  old?: ComponentDef;
  /** Where `def`'s (0, 0) lies in `old`'s frame (from `defElementsFrom`). */
  offset?: { x: number; y: number };
  /** Overrides per member id (default: stored + what differs from `old`). */
  overrides?: ReadonlyMap<string, Overrides>;
}

/**
 * An instance updated to `def`: same position, scale, ids, instance group (and anything around it),
 * zone, pin and frame, with its overrides. Members whose key left the definition are deleted; keys
 * that are new get fresh elements (`added`).
 */
export function syncInstance(members: readonly CompEl[], def: ComponentDef, gen: IdGen, opts: SyncOptions = {}): { changed: CompEl[]; added: CompEl[]; removed: CompEl[] } {
  const old = opts.old ?? def;
  const byKey = new Map<string, CompEl>();
  for (const m of members) {
    const r = instanceRef(m);
    if (r && !m.isDeleted && !byKey.has(r.key)) byKey.set(r.key, m);
  }
  const place = placementOf(members, old);
  if (!place) return { changed: [], added: [], removed: [] };
  const oldByKey = new Map(old.elements.map((e) => [e.id, e]));
  // Definition group -> this instance's group, from the old definition; the rest of the groupIds
  // (the instance group and whatever the user grouped it with) is the same for every member.
  const groups = new Map<string, string>();
  let tail: readonly string[] | null = null;
  let anchor: CompEl | null = null;
  for (const [key, m] of byKey) {
    const d = oldByKey.get(key);
    if (!d) continue;
    d.groupIds.forEach((g, i) => m.groupIds[i] && groups.set(g, m.groupIds[i]));
    tail ??= m.groupIds.slice(d.groupIds.length);
    anchor ??= m;
  }
  anchor ??= byKey.values().next().value ?? null;
  const groupOf = (g: string) => {
    if (!groups.has(g)) groups.set(g, gen.id());
    return groups.get(g)!;
  };
  const idOf = new Map<string, string>();
  for (const d of def.elements) idOf.set(d.id, byKey.get(d.id)?.id ?? gen.id());
  const ours = new Set(idOf.values());
  const changed: CompEl[] = [];
  const added: CompEl[] = [];
  for (const d of def.elements) {
    const m = byKey.get(d.id);
    const placed = transform(d, place, opts.offset);
    placed.id = idOf.get(d.id)!;
    placed.groupIds = [...d.groupIds.map(groupOf), ...(tail ?? [])];
    // Links inside the instance follow the definition; arrows from outside stay on the member.
    const outside = (m?.boundElements ?? []).filter((b) => !ours.has(b.id));
    const inside = (d.boundElements ?? []).filter((b) => idOf.has(b.id)).map((b) => ({ ...b, id: idOf.get(b.id)! }));
    placed.boundElements = inside.length || outside.length ? [...inside, ...outside] : null;
    if ("containerId" in d) placed.containerId = d.containerId && idOf.has(d.containerId as string) ? idOf.get(d.containerId as string) : null;
    for (const k of ["startBinding", "endBinding"] as const) {
      const b = d[k] as { elementId: string } | null | undefined;
      const mine = m?.[k] as { elementId: string } | null | undefined;
      placed[k] = b && idOf.has(b.elementId) ? { ...b, elementId: idOf.get(b.elementId) } : mine && !ours.has(mine.elementId) ? mine : null;
    }
    const keep: Record<string, unknown> = {};
    for (const k of PLACE_KEYS) {
      const v = (m ?? anchor)?.customData?.[k];
      if (v !== undefined && k !== INSTANCE_KEY && (m || k === "mydrawZoneId")) keep[k] = v;
    }
    placed.customData = { ...(stripPlace(d.customData) ?? {}), ...keep };
    const o = m ? (opts.overrides?.get(m.id) ?? memberOverrides(m, oldByKey.get(d.id))) : {};
    const { el, kept } = applyOverrides(placed, o);
    const ref: InstanceRef = { component: def.id, version: def.version, key: d.id, ...(Object.keys(kept).length ? { overrides: kept } : {}) };
    el.customData = { ...(el.customData as Record<string, unknown>), [INSTANCE_KEY]: ref };
    el.frameId = (m ?? anchor)?.frameId ?? null;
    el.locked = m?.locked ?? false;
    el.isDeleted = false;
    el.versionNonce = gen.int();
    el.updated = gen.now;
    if (m) {
      el.version = num(m.version, 1) + 1;
      el.index = m.index ?? null;
      changed.push(el as CompEl);
    } else {
      el.version = 1;
      el.index = null;
      el.seed = gen.int();
      added.push(el as CompEl);
    }
  }
  const removed: CompEl[] = [];
  for (const [key, m] of byKey) {
    if (def.elements.some((d) => d.id === key)) continue;
    removed.push({ ...m, isDeleted: true, version: num(m.version, 1) + 1, versionNonce: gen.int(), updated: gen.now });
  }
  return { changed, added, removed };
}

/** Members without their link: plain shapes again (groups and everything else kept). */
export function detachMembers<T extends CompEl>(members: readonly T[], gen: IdGen): T[] {
  return members.map((m) => {
    const { [INSTANCE_KEY]: _drop, ...rest } = m.customData ?? {};
    void _drop;
    return { ...m, customData: rest, version: num(m.version, 1) + 1, versionNonce: gen.int(), updated: gen.now };
  });
}

/** Short description for lists (MCP list_components, the Stencils panel). */
export function componentSummary(def: ComponentDef, elements: readonly CompEl[]) {
  const b = elementBounds(def.elements);
  const label = labelKey(def);
  const labelEl = label ? def.elements.find((e) => e.id === label) : undefined;
  return {
    id: def.id,
    name: def.name,
    version: def.version,
    elements: def.elements.length,
    width: Math.round(b.width),
    height: Math.round(b.height),
    label: labelEl ? textOf(labelEl) : null,
    instances: instancesOf(elements, [def], def.id).length,
  };
}
