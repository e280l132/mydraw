// Click actions / hotspots (plan-upgrades item 32, Lucid #6). A shape can carry one action that runs
// when it is clicked in presentation mode or in the exported HTML (⌘-click in the editor):
//   page   go to a page (frame), target = frame id (or name)
//   layer  show / hide / toggle a layer (item 22), target = layer id (or name)
//   rules  switch a rule set (item 10) on / off / toggle, target = the set's name
//   flow   play a flow (item 29), target = flow id (or name)
//   link   open a web address or another .excalidraw drawing, target = the link
// Stored as `customData.mydrawAction = {kind, target, mode?}` (also accepted as its JSON text: a
// draw.io round trip keeps it as an attribute). Pure; tests/actions.test.ts.

export const ACTION_KEY = "mydrawAction";
export const ACTION_KINDS = ["page", "layer", "rules", "flow", "link"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
export const ACTION_MODES = ["toggle", "show", "hide"] as const;
export type ActionMode = (typeof ACTION_MODES)[number];

export interface ClickAction {
  kind: ActionKind;
  target: string;
  /** layer / rules only (default toggle). */
  mode?: ActionMode;
}

export const ACTION_KIND_LABELS: Record<ActionKind, string> = {
  page: "Go to page",
  layer: "Show / hide layer",
  rules: "Switch rule set",
  flow: "Play flow",
  link: "Open link",
};

const TARGET_MAX = 2000;
const hasMode = (k: ActionKind) => k === "layer" || k === "rules";

/** Why a link target can't be used, or null. Web addresses (http / https) and .excalidraw drawings. */
export function linkProblem(target: string): string | null {
  const t = target.trim();
  if (/^https?:\/\//i.test(t)) {
    try {
      const u = new URL(t);
      return u.protocol === "http:" || u.protocol === "https:" ? null : "Only http(s) addresses";
    } catch {
      return `Not a valid web address: ${t}`;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[a-z]:[\\/]/i.test(t) && !/^file:/i.test(t)) return "Links open http(s) addresses or .excalidraw drawings";
  if (/\.excalidraw$/i.test(t)) return null;
  return "Links open http(s) addresses or .excalidraw drawings";
}

/** An action from untrusted data (an object, or its JSON text); null when it isn't one. */
export function normalizeAction(raw: unknown): ClickAction | null {
  let r = raw;
  if (typeof r === "string") {
    try {
      r = JSON.parse(r);
    } catch {
      return null;
    }
  }
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const o = r as Record<string, unknown>;
  const kind = ACTION_KINDS.find((k) => k === o.kind);
  if (!kind) return null;
  const target = typeof o.target === "string" ? o.target.trim().slice(0, TARGET_MAX) : "";
  if (!target) return null;
  if (kind === "link" && linkProblem(target)) return null;
  const mode = ACTION_MODES.find((m) => m === o.mode);
  return { kind, target, ...(hasMode(kind) ? { mode: mode ?? "toggle" } : {}) };
}

/** The action of an element's customData, or null. */
export function actionOf(customData: Record<string, unknown> | null | undefined): ClickAction | null {
  return normalizeAction(customData?.[ACTION_KEY]);
}

/**
 * What an agent or a user typed -> an action: an object, or text "kind:target[:mode]"
 * ("page:Overview", "layer:Physical:hide", "flow:Order", "link:https://…"). null / "" / "none" clears.
 * Throws with a readable message for anything else.
 */
export function parseAction(raw: unknown): ClickAction | null {
  if (raw === null || raw === undefined || raw === "" || raw === "none" || raw === false) return null;
  if (typeof raw === "string") {
    const m = /^\s*(page|layer|rules|flow|link)\s*:\s*(.+)$/is.exec(raw);
    if (!m) throw new Error('action must be {kind, target, mode?} or "kind:target" with kind page, layer, rules, flow or link');
    const kind = m[1].toLowerCase() as ActionKind;
    let target = m[2].trim();
    let mode: ActionMode | undefined;
    if (hasMode(kind)) {
      const mm = /^(.*):\s*(toggle|show|hide)\s*$/i.exec(target);
      if (mm) {
        target = mm[1].trim();
        mode = mm[2].toLowerCase() as ActionMode;
      }
    }
    return parseAction({ kind, target, ...(mode ? { mode } : {}) });
  }
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("action must be an object {kind, target, mode?}");
  const o = raw as Record<string, unknown>;
  if (!ACTION_KINDS.includes(o.kind as ActionKind)) throw new Error("action.kind must be page, layer, rules, flow or link");
  if (typeof o.target !== "string" || !o.target.trim()) throw new Error("action.target is required (a page, layer, rule set, flow or link)");
  if (o.mode !== undefined && !ACTION_MODES.includes(o.mode as ActionMode)) throw new Error("action.mode must be toggle, show or hide");
  if (o.kind === "link") {
    const p = linkProblem(o.target);
    if (p) throw new Error(p);
  }
  return normalizeAction(o);
}

/** A target of a kind, resolved against what the drawing has: by id, else by name (case-insensitive). */
export function resolveTarget<T extends { id: string; name: string }>(list: readonly T[], target: string): T | undefined {
  const t = target.trim().toLowerCase();
  return list.find((x) => x.id === target) ?? list.find((x) => x.name.trim().toLowerCase() === t);
}

/** Visible / on after the action, from the state before. */
export function nextState(before: boolean, mode: ActionMode | undefined): boolean {
  return mode === "show" ? true : mode === "hide" ? false : !before;
}

/** "Go to page “Overview”", "Toggle layer “Physical”", ... `name` = the target's display name. */
export function describeAction(a: ClickAction, name: string = a.target): string {
  const q = `“${name}”`;
  switch (a.kind) {
    case "page":
      return `Go to page ${q}`;
    case "layer":
      return `${a.mode === "show" ? "Show" : a.mode === "hide" ? "Hide" : "Toggle"} layer ${q}`;
    case "rules":
      return `${a.mode === "show" ? "Turn on" : a.mode === "hide" ? "Turn off" : "Toggle"} rules ${q}`;
    case "flow":
      return `Play flow ${q}`;
    case "link":
      return `Open ${name}`;
  }
}

/** Rule set names (item 10): rules without a set count as the set "" (not switchable by name). */
export function ruleSetsOf(rules: readonly { set?: string; enabled: boolean }[]): { name: string; on: boolean }[] {
  const out = new Map<string, boolean>();
  for (const r of rules) if (r.set) out.set(r.set, (out.get(r.set) ?? false) || r.enabled);
  return [...out].map(([name, on]) => ({ name, on }));
}

/** Rules with set `set` switched on or off (every rule of the set). */
export function withRuleSet<R extends { set?: string; enabled: boolean }>(rules: readonly R[], set: string, on: boolean): R[] {
  const t = set.trim().toLowerCase();
  return rules.map((r) => (r.set && r.set.trim().toLowerCase() === t ? { ...r, enabled: on } : r));
}

/** draw.io link for an action, where draw.io has one: a page link, a layer show / hide / toggle action, a web link. */
export function drawioLinkOf(a: ClickAction, pageId: (frameTarget: string) => string | null, layerCell: (layerTarget: string) => string | null): string | null {
  if (a.kind === "link") return /^https?:/i.test(a.target) ? a.target : null;
  if (a.kind === "page") {
    const id = pageId(a.target);
    return id ? `data:page/id,${id}` : null;
  }
  if (a.kind === "layer") {
    const cell = layerCell(a.target);
    return cell ? `data:action/json,${JSON.stringify({ actions: [{ [a.mode ?? "toggle"]: { cells: [cell] } }] })}` : null;
  }
  return null;
}
