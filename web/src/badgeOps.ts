// Data badges from the UI (plan-upgrades item 11): Properties section row, palette "Show status dots
// from status" / "Remove data badges". Badges live in customData (not in Excalidraw's undo).
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { badgesOf, type Badge } from "../../shared/badges";
import { valueOf } from "../../shared/placeholders";
import { withBadges } from "./agent/sceneOps";
import { isRuleTarget } from "./rulesSync";
import { commitElements } from "./uiActions";

/** Set one node's badges. */
export function setBadges(api: ExcalidrawImperativeAPI, id: string, badges: Badge[]) {
  const el = api.getSceneElements().find((e) => e.id === id);
  if (!el) return;
  commitElements(api, [newElementWith(el, { customData: withBadges(el.customData, badges) } as never)]);
}

/**
 * Add a badge of `kind` showing `key` to the selected nodes, or (nothing selected) to every node that
 * has that property. Nodes that already show it are left alone. Returns how many changed.
 */
export function addBadgeToNodes(api: ExcalidrawImperativeAPI, badge: Badge): number {
  const els = api.getSceneElements();
  const sel = api.getAppState().selectedElementIds;
  const picked = els.filter((e) => sel[e.id] && isRuleTarget(e));
  const targets = picked.length ? picked : els.filter((e) => isRuleTarget(e) && badge.key && valueOf(e.customData, badge.key) !== null);
  const changed: ExcalidrawElement[] = [];
  for (const e of targets) {
    const own = badgesOf(e.customData);
    if (own.some((b) => b.kind === badge.kind && b.key === badge.key)) continue;
    changed.push(newElementWith(e, { customData: withBadges(e.customData, [...own, badge]) } as never));
  }
  if (changed.length) commitElements(api, changed);
  return changed.length;
}

/** Remove every own badge from the selected nodes (or all). */
export function clearBadges(api: ExcalidrawImperativeAPI): number {
  const els = api.getSceneElements();
  const sel = api.getAppState().selectedElementIds;
  const any = els.some((e) => sel[e.id]);
  const changed = els.filter((e) => (!any || sel[e.id]) && badgesOf(e.customData).length).map((e) => newElementWith(e, { customData: withBadges(e.customData, null) } as never));
  if (changed.length) commitElements(api, changed);
  return changed.length;
}
