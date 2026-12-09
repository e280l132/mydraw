// Hub with zones around it (pure apart from the injected block layout; tests/hubZones.test.ts): the
// network-map arrangement. A hub (a core router, the data centre, the platform) sits in the middle;
// each top-level zone (a region, a building, a site) is laid out on its own and placed in a quadrant
// around the hub, its contents flowing away from the hub so the leaf devices fan outward; nodes outside
// every zone (carriers, the internet, partner clouds) sit in a row above the hub. Used by the `radial`
// algorithm when the graph has zones (shared/layout.ts). The hub is a node outside the zones, or else
// (hubZoneOf) the zone holding a core linked to 3+ other zones, which then sits in the middle as a block.
import type { Box } from "./geometry";
import type { LayoutDirection, LayoutInput, LayoutResult } from "./layout";
import { boundsOf, straightEdges } from "./mindmapLayout";

type BlockLayout = (input: LayoutInput) => Promise<LayoutResult>;

/** The hub: the node outside every zone with the most arrows (ties: the first). Null when none has 2+ arrows into zones. */
export function hubOf(input: LayoutInput): string | null {
  const zoneOfNode = new Map(input.nodes.map((n) => [n.id, n.zone]));
  const free = input.nodes.filter((n) => !n.zone);
  let best: string | null = null;
  let bestScore = 0;
  for (const n of free) {
    let score = 0;
    let intoZones = 0;
    for (const e of input.edges ?? []) {
      if (e.from !== n.id && e.to !== n.id) continue;
      score++;
      const other = e.from === n.id ? e.to : e.from;
      if (zoneOfNode.get(other)) intoZones++;
    }
    if (intoZones >= 2 && score > bestScore) {
      best = n.id;
      bestScore = score;
    }
  }
  return best;
}

/**
 * With no hub outside the zones: a node inside a top-level zone (the data centre's core) with arrows
 * to 3+ other top-level zones (the most of any). Its zone becomes the middle block.
 */
export function hubZoneOf(input: LayoutInput): { node: string; root: string } | null {
  const zones = input.zones ?? [];
  const parentOf = new Map(zones.map((z) => [z.id, z.parent]));
  const rootOf = (zone: string | undefined): string | undefined => {
    let z = zone;
    for (let i = 0; z && parentOf.get(z) && i < 32; i++) z = parentOf.get(z);
    return z;
  };
  const rootOfNode = new Map(input.nodes.map((n) => [n.id, rootOf(n.zone)]));
  let best: { node: string; root: string } | null = null;
  let bestN = 2;
  for (const n of input.nodes) {
    const own = rootOfNode.get(n.id);
    if (!own) continue;
    const reached = new Set<string>();
    for (const e of input.edges ?? []) {
      const other = e.from === n.id ? e.to : e.to === n.id ? e.from : null;
      const r = other ? rootOfNode.get(other) : undefined;
      if (r && r !== own) reached.add(r);
    }
    if (reached.size > bestN) {
      best = { node: n.id, root: own };
      bestN = reached.size;
    }
  }
  return best;
}

/** Slots around the hub for k blocks: unit directions, none straight up (that is where free nodes go), in reading order. */
export function hubSlots(k: number): { dx: number; dy: number }[] {
  const out: { dx: number; dy: number }[] = [];
  for (let i = 0; i < k; i++) {
    const a = -Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / k;
    const r = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Math.round(v * 1000) / 1000);
    out.push({ dx: r(Math.cos(a)), dy: r(Math.sin(a)) });
  }
  // Reading order: top row first, left to right.
  return out.sort((a, b) => Math.sign(a.dy) - Math.sign(b.dy) || a.dx - b.dx);
}

/** Flow inside a block: away from the hub, sideways for diagonal slots. */
const flowFor = (s: { dx: number; dy: number }): LayoutDirection => (Math.abs(s.dx) >= 0.3 ? (s.dx > 0 ? "right" : "left") : s.dy > 0 ? "down" : "up");

const shift = (b: Box, dx: number, dy: number): Box => ({ ...b, x: b.x + dx, y: b.y + dy });

export async function hubZonesLayout(input: LayoutInput, layoutBlock: BlockLayout): Promise<LayoutResult | null> {
  const zones = input.zones ?? [];
  const gap = input.spacing ?? 60;
  const parentOf = new Map(zones.map((z) => [z.id, z.parent]));
  const rootOf = (zone: string | undefined): string | undefined => {
    let z = zone;
    while (z && parentOf.get(z)) z = parentOf.get(z);
    return z;
  };
  const nodes = new Map<string, Box>();
  const zoneBoxes = new Map<string, Box>();
  // The middle: a hub node outside the zones, else the zone holding the core (laid out on its own).
  const freeHub = hubOf(input);
  const hubZone = freeHub ? null : hubZoneOf(input);
  const hub = freeHub ?? hubZone?.node;
  const top = zones.filter((z) => !z.parent && z.id !== hubZone?.root);
  if (!hub || top.length < 2) return null;
  let hubBox: Box;
  if (hubZone) {
    const inZones = new Set(zones.filter((z) => rootOf(z.id) === hubZone.root).map((z) => z.id));
    const members = input.nodes.filter((n) => n.zone && inZones.has(n.zone));
    const ids = new Set(members.map((n) => n.id));
    const block = await layoutBlock({ ...input, algorithm: "layered", direction: "down", nodes: members, zones: zones.filter((z) => inZones.has(z.id)), edges: (input.edges ?? []).filter((e) => ids.has(e.from) && ids.has(e.to)), nested: false });
    const b = block.zones.get(hubZone.root) ?? block.bounds;
    const dx = -b.x - b.width / 2;
    const dy = -b.y - b.height / 2;
    for (const [id, box] of block.nodes) nodes.set(id, shift(box, dx, dy));
    for (const [id, box] of block.zones) zoneBoxes.set(id, shift(box, dx, dy));
    hubBox = shift(b, dx, dy);
  } else {
    const hubNode = input.nodes.find((n) => n.id === hub)!;
    hubBox = { x: -hubNode.width / 2, y: -hubNode.height / 2, width: hubNode.width, height: hubNode.height };
    nodes.set(hub, hubBox);
  }

  // Each top-level zone with everything inside it, laid out on its own, flowing away from the hub.
  const slots = hubSlots(top.length);
  for (let i = 0; i < top.length; i++) {
    const root = top[i].id;
    const s = slots[i];
    const inZones = new Set(zones.filter((z) => rootOf(z.id) === root).map((z) => z.id));
    const members = input.nodes.filter((n) => n.zone && inZones.has(n.zone));
    const ids = new Set(members.map((n) => n.id));
    const blockFor = (direction: LayoutDirection) =>
      layoutBlock({
        ...input,
        algorithm: "layered",
        direction,
        nodes: members,
        zones: zones.filter((z) => inZones.has(z.id)),
        edges: (input.edges ?? []).filter((e) => ids.has(e.from) && ids.has(e.to)),
        nested: false,
      });
    let block = await blockFor(flowFor(s));
    // A corner slot may flow sideways or up / down. Up / down (devices fanning out in a row, the
    // network-map convention) unless that block is much flatter: flowing sideways, a switch's access
    // switches stack into a tall column with bundled arrows.
    if (Math.abs(s.dx) >= 0.3 && Math.abs(s.dy) >= 0.3) {
      const other = await blockFor(s.dy > 0 ? "down" : "up");
      const skew = (r: LayoutResult) => {
        const b = r.zones.get(root) ?? r.bounds;
        return Math.max(b.width, b.height) / Math.max(1, Math.min(b.width, b.height));
      };
      if (skew(other) <= skew(block) * 1.4) block = other;
    }
    const b = block.zones.get(root) ?? block.bounds;
    // Beside the hub on the slot's side; centred on it along an axis the slot doesn't lean on.
    const x = s.dx > 0.3 ? hubBox.x + hubBox.width + gap * 1.5 : s.dx < -0.3 ? hubBox.x - gap * 1.5 - b.width : hubBox.x + hubBox.width / 2 - b.width / 2;
    const y = s.dy > 0.3 ? hubBox.y + hubBox.height + gap : s.dy < -0.3 ? hubBox.y - gap - b.height : hubBox.y + hubBox.height / 2 - b.height / 2;
    const dx = x - b.x;
    const dy = y - b.y;
    for (const [id, box] of block.nodes) nodes.set(id, shift(box, dx, dy));
    for (const [id, box] of block.zones) zoneBoxes.set(id, shift(box, dx, dy));
  }

  // Blocks on the same side must not overlap: push the lower / outer one away.
  const placed = [...(hubZone ? [hubZone.root] : []), ...top.map((z) => z.id)];
  const moveZone = (root: string, dx: number, dy: number) => {
    for (const [id, box] of zoneBoxes) if (rootOf(id) === root) zoneBoxes.set(id, shift(box, dx, dy));
    for (const n of input.nodes) if (n.zone && rootOf(n.zone) === root && nodes.has(n.id)) nodes.set(n.id, shift(nodes.get(n.id)!, dx, dy));
  };
  for (let i = 0; i < placed.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = zoneBoxes.get(placed[j])!;
      const b = zoneBoxes.get(placed[i])!;
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (ox <= -gap / 2 || oy <= -gap / 2) continue;
      // Separate along the axis that needs the smaller move.
      if (ox + gap / 2 < oy + gap / 2) moveZone(placed[i], (b.x >= a.x ? 1 : -1) * (ox + gap / 2), 0);
      else moveZone(placed[i], 0, (b.y >= a.y ? 1 : -1) * (oy + gap / 2));
    }
  }

  // Nodes outside every zone (but the hub): a row above everything, centred on the hub (carriers, the internet).
  const free = input.nodes.filter((n) => !n.zone && n.id !== hub);
  if (free.length) {
    const minY = Math.min(hubBox.y, ...[...zoneBoxes.values()].map((z) => z.y));
    const rowH = Math.max(...free.map((n) => n.height));
    const rowW = free.reduce((s, n) => s + n.width, 0) + gap * (free.length - 1);
    let x = hubBox.x + hubBox.width / 2 - rowW / 2;
    const y = minY - gap * 1.5 - rowH;
    for (const n of free) {
      nodes.set(n.id, { x, y: y + (rowH - n.height) / 2, width: n.width, height: n.height });
      x += n.width + gap;
    }
  }

  // Anything the blocks missed (a node in a zone that was not laid out): under the hub.
  for (const n of input.nodes) if (!nodes.has(n.id)) nodes.set(n.id, { x: hubBox.x, y: hubBox.y + hubBox.height + gap, width: n.width, height: n.height });

  const edges = straightEdges(input, nodes, zoneBoxes);
  return { nodes, zones: zoneBoxes, edges, orthogonal: false, bounds: boundsOf([...nodes.values(), ...zoneBoxes.values()]) };
}
