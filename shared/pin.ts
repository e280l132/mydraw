// Pinned elements: automation never moves or resizes them (auto_layout / Re-layout, Tidy, align and
// distribute, snap to grid, build_diagram rebuilds). Unlike Excalidraw's lock, a pinned element
// stays selectable and the user can still drag it by hand.
//
// Stored as `customData.mydrawPinned = true` on the unit's main element (a shape, an icon node's
// container, a zone's rectangle, the biggest shape of a group); a unit counts as pinned when any of
// its members carries the flag. A pinned zone pins its contents (they move only with the zone, by
// hand). Pure; tests/pin.test.ts.
import type { Box } from "./geometry";

export const PIN_KEY = "mydrawPinned";

type WithData = { customData?: Record<string, unknown> | null };

export function isPinned(el: WithData | null | undefined): boolean {
  return el?.customData?.[PIN_KEY] === true;
}

/** Any member pinned. */
export function anyPinned(members: readonly WithData[]): boolean {
  return members.some(isPinned);
}

/**
 * customData with the pin set or cleared. Always an object: Excalidraw's `newElementWith` ignores
 * `customData: undefined`, so returning undefined would silently keep the old flag.
 */
export function withPin(data: Record<string, unknown> | null | undefined, pinned: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(data ?? {}) };
  if (pinned) out[PIN_KEY] = true;
  else delete out[PIN_KEY];
  return out;
}

export interface PinItem {
  id: string;
  /** Zone the item sits in. */
  zone?: string;
  pinned?: boolean;
}
export interface PinZone {
  id: string;
  parent?: string;
  pinned?: boolean;
}

export interface Held {
  /** Items that may not move: pinned themselves, or inside a pinned zone. */
  items: Set<string>;
  /** Zones that may not move: pinned, inside a pinned zone, or holding something that may not move. */
  zones: Set<string>;
  /** Zones that may not be resized either: pinned, or inside a pinned zone. */
  frozen: Set<string>;
}

/** Which items and zones automation must leave where they are. */
export function heldBy(items: readonly PinItem[], zones: readonly PinZone[]): Held {
  const byId = new Map(zones.map((z) => [z.id, z]));
  const ancestors = (zone: string | undefined): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (let z = zone; z && byId.has(z) && !seen.has(z); z = byId.get(z)!.parent) {
      seen.add(z);
      out.push(z);
    }
    return out;
  };
  const frozen = new Set<string>();
  for (const z of zones) if (ancestors(z.id).some((a) => byId.get(a)!.pinned)) frozen.add(z.id);
  const held = new Set(frozen);
  const heldItems = new Set<string>();
  for (const it of items) {
    if (it.pinned || ancestors(it.zone).some((a) => frozen.has(a))) {
      heldItems.add(it.id);
      // The zones around a held item can't move without it.
      for (const a of ancestors(it.zone)) held.add(a);
    }
  }
  for (const z of [...held]) for (const a of ancestors(byId.get(z)?.parent)) held.add(a);
  return { items: heldItems, zones: held, frozen };
}

/** True when the item sits (at any depth) inside one of `zones`. */
export function insideAny(zone: string | undefined, zones: ReadonlySet<string>, parents: ReadonlyMap<string, string | undefined>): boolean {
  const seen = new Set<string>();
  for (let z = zone; z && !seen.has(z); z = parents.get(z)) {
    if (zones.has(z)) return true;
    seen.add(z);
  }
  return false;
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Keep a fresh layout clear of pinned boxes, keeping its arrangement: where a block (a node, or a
 * top-level zone with its contents) lands on a pinned box, a band is opened: every block from that
 * column on moves right past it, or from that row on moves down (whichever is the shorter push).
 * Returns each moved block's offset. Blocks move only right or down, so it ends.
 */
export function clearOfPinned(blocks: readonly { id: string; box: Box }[], pinned: readonly Box[], gap = 40): Map<string, { dx: number; dy: number }> {
  const at = new Map(blocks.map((b) => [b.id, { ...b.box }]));
  const moved = new Map<string, { dx: number; dy: number }>();
  const shift = (pred: (b: Box) => boolean, dx: number, dy: number) => {
    for (const [id, b] of at) {
      if (!pred(b)) continue;
      b.x += dx;
      b.y += dy;
      const m = moved.get(id) ?? { dx: 0, dy: 0 };
      moved.set(id, { dx: m.dx + dx, dy: m.dy + dy });
    }
  };
  const walls = pinned.map((p) => ({ x: p.x - gap, y: p.y - gap, width: p.width + gap * 2, height: p.height + gap * 2 }));
  for (let pass = 0; pass < 100; pass++) {
    let hit = false;
    for (const w of walls) {
      const over = [...at.values()].filter((b) => overlaps(b, w));
      if (!over.length) continue;
      hit = true;
      const minX = Math.min(...over.map((b) => b.x));
      const minY = Math.min(...over.map((b) => b.y));
      const right = w.x + w.width - minX;
      const down = w.y + w.height - minY;
      if (right <= down) shift((b) => b.x >= minX - 0.5, right, 0);
      else shift((b) => b.y >= minY - 0.5, 0, down);
    }
    if (!hit) break;
  }
  return moved;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "2 pinned elements kept in place" for a toast, or "" when none were in the way. */
export function keptNote(kept: number): string {
  return kept ? `${plural(kept, "pinned element")} kept in place` : "";
}
