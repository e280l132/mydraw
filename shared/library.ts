// Stencil library model shared by the main process (scanning the folder) and the renderer (panel, search).

export type LibraryItemKind = "svg" | "png" | "stencil" | "xlib";

export interface LibraryItem {
  /** Path relative to the library root using "/" (plus "#n" for an item inside an .excalidrawlib). */
  id: string;
  /** Top-level folder name. */
  collection: string;
  /** Sub-folders between the collection and the file, e.g. ["Compute"]. */
  groups: string[];
  name: string;
  tags: string[];
  kind: LibraryItemKind;
  /** File path relative to the root (without "#n"). */
  file: string;
  /** Index inside an .excalidrawlib file. */
  index?: number;
  /** Last modified time of the file, used to refresh cached previews. */
  mtime: number;
}

export interface CollectionInfo {
  name: string;
  count: number;
  license?: string;
  source?: string;
  /** Installed by the icon-pack downloader (safe to replace on update). */
  managed?: boolean;
}

export interface LibraryIndex {
  root: string;
  collections: CollectionInfo[];
  items: LibraryItem[];
  favorites: string[];
  recent: string[];
}

/** Per-collection metadata stored as `<collection>/collection.json`. */
export interface CollectionMeta {
  managedBy?: "mydraw-packs";
  pack?: string;
  source?: string;
  license?: string;
  licenseUrl?: string;
  /** Keyed by path relative to the collection folder. */
  items?: Record<string, { name?: string; tags?: string[] }>;
}

/** Saved shape group: `<name>.stencil.json`. */
export interface StencilFile {
  type: "mydraw-stencil";
  version: 1;
  name: string;
  tags: string[];
  elements: unknown[];
  files: Record<string, unknown>;
}

export const MY_STENCILS = "My Stencils";
/** Your own templates (File → Save as template…): stencils of a whole drawing, offered with the built-in templates. */
export const MY_TEMPLATES = "My Templates";
export const MAX_RECENT_STENCILS = 30;

export function itemKindForFile(file: string): LibraryItemKind | null {
  const f = file.toLowerCase();
  if (f.endsWith(".stencil.json")) return "stencil";
  if (f.endsWith(".svg")) return "svg";
  if (f.endsWith(".png")) return "png";
  if (f.endsWith(".excalidrawlib")) return "xlib";
  return null;
}

/** "Amazon-EC2_64" / "cloud_run" / "load-balancer" -> readable words. */
export function humanize(base: string): string {
  return base
    .replace(/\.(stencil\.json|svg|png|excalidrawlib)$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lower-case words used for matching (name, tags, collection, groups). */
export function searchTokens(item: LibraryItem): string {
  return [item.name, ...item.tags, item.collection, ...item.groups].join(" ").toLowerCase();
}

/**
 * Score an item against a query. Every query word must match the start of some word in the
 * item's text (so "ec2" finds "Amazon EC2", "lb app" finds "Load Balancer (Application)").
 * Returns -1 for no match; higher is better.
 */
/** Vendor prefixes official icon names carry ("Amazon Kinesis", "AWS Lambda", "Azure Functions"). */
const VENDOR = /^(amazon|aws|azure|microsoft|google cloud|google|gcp)\s+/;
const bare = (s: string) => s.toLowerCase().trim().replace(VENDOR, "");

/**
 * How much a collection's icons are preferred: the official icon packages first, draw.io's copies
 * next, old looks (classic, legacy, 2017-2018, 3D) last, so one diagram doesn't mix icon styles.
 */
export function collectionRank(collection: string): number {
  const c = collection.toLowerCase();
  if (/\((classic|legacy)\)|2017|2018|\b3d\b/.test(c)) return -100;
  if (c.startsWith("draw.io ")) return 0;
  if (/^(aws|azure|google cloud|gcp|kubernetes)$/.test(c)) return 15;
  return 0;
}

export function scoreItem(item: LibraryItem, query: string): number {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const name = item.name.toLowerCase();
  const official = collectionRank(item.collection) > 0;
  const nameWords = name.split(/[^a-z0-9]+/).filter(Boolean);
  const hay = searchTokens(item);
  const hayWords = hay.split(/[^a-z0-9]+/).filter(Boolean);
  let score = 0;
  for (const w of words) {
    let best = -1;
    if (name === w) best = 30;
    else if (item.tags.some((t) => t.toLowerCase() === w)) best = official ? 45 : 35; // curated keyword, e.g. "s3"
    else if (nameWords.includes(w)) best = 30;
    else if (name.startsWith(w)) best = 20;
    else if (nameWords.some((nw) => nw.startsWith(w))) best = 15;
    else if (hayWords.includes(w)) best = 10;
    else if (hayWords.some((hw) => hw.startsWith(w))) best = 8;
    else if (hay.includes(w)) best = 3;
    if (best < 0) return -1;
    score += best;
  }
  // The whole query is the name, with or without the vendor ("kinesis" = "Amazon Kinesis").
  if (name === query.toLowerCase().trim() || bare(name) === bare(query)) score += 100;
  // Prefer shorter names (closer matches) and the user's own stencils.
  score -= Math.min(name.length, 60) / 10;
  score += collectionRank(item.collection);
  if (item.collection === MY_STENCILS) score += 5;
  // Brand logos are a fallback; architecture icons with the same name should come first.
  if (item.tags.includes("logo")) score -= 8;
  // A match is a match: old looks sort last but stay findable.
  return Math.max(score, 0.001);
}

export function searchItems(items: readonly LibraryItem[], query: string, limit = 200): LibraryItem[] {
  if (!query.trim()) return [];
  return items
    .map((item) => ({ item, s: scoreItem(item, query) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s || a.item.name.localeCompare(b.item.name))
    .slice(0, limit)
    .map((r) => r.item);
}

/**
 * Find the stencil an agent means: an exact item id, an exact name (case-insensitive), or the best
 * search hit. "Collection:query" (e.g. "AWS:Amazon EC2", "Network:router") searches one collection.
 * Only svg/png/stencil items count when `iconsOnly` (diagram nodes need a single icon).
 */
export function findStencil(items: readonly LibraryItem[], ref: string, iconsOnly = false): LibraryItem | null {
  const byId = items.find((i) => i.id === ref);
  if (byId) return byId;
  let pool = iconsOnly ? items.filter((i) => i.kind === "svg" || i.kind === "png") : [...items];
  let query = ref.trim();
  const colon = query.indexOf(":");
  if (colon > 0) {
    const col = query.slice(0, colon).trim().toLowerCase();
    // An unknown collection (pack not installed) finds nothing.
    pool = pool.filter((i) => i.collection.toLowerCase() === col);
    query = query.slice(colon + 1).trim();
  }
  if (!query) return null;
  const q = query.toLowerCase();
  return pool.find((i) => i.name.toLowerCase() === q) ?? searchItems(pool, query, 1)[0] ?? null;
}

/** Add `id` to the front of the recent list. */
export function pushRecent(list: readonly string[], id: string, max = MAX_RECENT_STENCILS): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, max);
}

/** URL the renderer uses to load a library file through the mdlib:// protocol. */
export function libraryFileUrl(file: string): string {
  return `mdlib://library/${file.split("/").map(encodeURIComponent).join("/")}`;
}

/** Safe single path segment for collection or file names. */
export function safeSegment(name: string): string {
  const s = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/^\.+/, "").trim();
  return s.slice(0, 120) || "untitled";
}

/** Labels too generic to pick an icon for by name ("API", "Worker"): they stay shapes. */
const GENERIC_LABELS = new Set(["api", "app", "application", "web", "web app", "service", "services", "worker", "workers", "backend", "frontend", "client", "server", "database", "db", "cache", "queue", "storage", "user", "users", "admin", "system", "node", "host", "data"]);

/** Words that say which copy or stage a node is, not what it is ("RDS primary", "S3 raw", "web-a"). */
const QUALIFIERS = new Set(["primary", "standby", "replica", "replicas", "read", "write", "raw", "curated", "staging", "prod", "production", "dev", "test", "main", "backup", "a", "b", "c", "1", "2", "3", "cluster", "instance", "instances", "bucket", "buckets", "node", "nodes", "server", "servers", "service", "cache", "queue", "db", "database", "store", "topic", "stream", "table", "function", "job", "jobs", "etl", "events", "event", "order", "orders", "email", "emails", "media", "app", "api", "web", "worker", "workers", "dashboards", "dashboard"]);
/** Collections a partial label may match in: product and cloud icons, not generic glyph sets ("Cart", "Phone"). */
const PRODUCT_SETS = /^(aws|azure|google cloud|gcp|kubernetes|dashboard icons|draw\.io (aws|azure|google cloud|kubernetes))/i;

/**
 * build_diagram's automatic icons, high-confidence only. The label itself as an icon name (with
 * or without a vendor: "S3" -> "Amazon S3"); else, in product and cloud sets only, the label
 * without its qualifiers ("RDS primary" -> RDS, "S3 raw" -> S3), the text in parentheses ("Web
 * (ECS)" -> ECS) or a single product word in it ("Order email Lambda" -> Lambda; an official
 * keyword tag like "sqs" counts). Never a fuzzy hit, so "Orders API" stays a shape. `prefer`: the
 * collection the diagram's other words point to (AWS), chosen when several sets have the icon.
 * Null = keep the shape.
 */
export function autoIconFor(items: readonly LibraryItem[], label: string | undefined, prefer?: string): LibraryItem | null {
  const first = (label ?? "").split("\n")[0].trim();
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9.+ -]/g, " ").replace(/[-\s]+/g, " ").trim();
  const usable = (t: string) => t.length >= 2 && t.length <= 40 && !GENERIC_LABELS.has(t);
  const icons = items.filter((i) => i.kind === "svg" || i.kind === "png");
  const rank = (i: LibraryItem) => collectionRank(i.collection ?? "") + (prefer && (i.collection ?? "").toLowerCase() === prefer.toLowerCase() ? 50 : 0);
  const products = icons.filter((i) => PRODUCT_SETS.test(i.collection ?? ""));
  /** Icons named t (+20), and official icons tagged with t when t is an abbreviation (sqs, ecs, s3). */
  /** Cloud sets name icons "Amazon X" / "Azure X": there the vendor may be left out (not in brand logos: "Google Tv" is not "TV"). */
  const cloud = (i: LibraryItem) => /^(aws|azure|google cloud|gcp|kubernetes|draw\.io )/i.test(i.collection ?? "");
  const best = (t: string, pool: readonly LibraryItem[]): LibraryItem | null => {
    const hits = pool.filter((i) => i.name.toLowerCase() === t || (cloud(i) && bare(i.name) === t)).map((i) => ({ i, r: rank(i) + 20 }));
    if (t.length <= 5 && !t.includes(" ")) {
      for (const i of products) if (collectionRank(i.collection ?? "") > 0 && i.tags.some((g) => g.toLowerCase() === t)) hits.push({ i, r: rank(i) });
    }
    hits.sort((x, y) => y.r - x.r || x.i.name.length - y.i.name.length || x.i.id.localeCompare(y.i.id));
    return hits[0]?.i ?? null;
  };

  // 1. The whole label, in any set.
  const whole = norm(first);
  if (!usable(whole)) return null;
  const exact = best(whole, icons);
  if (exact) return exact;

  // 2. Parts of it, in product and cloud sets only.
  const parts: string[] = [];
  const inParens = first.match(/\(([^)]+)\)/);
  if (inParens) parts.push(norm(inParens[1]), norm(first.replace(/\([^)]*\)/g, " ")));
  const words = whole.split(" ");
  const core = words.filter((w) => !QUALIFIERS.has(w));
  if (core.length && core.length < words.length) parts.push(core.join(" "));
  for (const t of parts) {
    if (!usable(t)) continue;
    const hit = best(t, products);
    if (hit) return hit;
  }
  // 3. One word of it, in the cloud sets only (brand logos have common words: "Core", "Docker").
  if (words.length > 1) {
    const clouds = products.filter(cloud);
    for (const w of core) {
      if (!usable(w)) continue;
      const hit = best(w, clouds);
      if (hit) return hit;
    }
  }
  return null;
}
