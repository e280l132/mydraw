// Side systems placed after the layout (pure; tests/aside.test.ts).
//
// Monitoring, orchestration and DNS boxes are tied to the main flow only by side arrows (dotted or
// secondary: a scrape, a "schedules", a lookup). In ELK's layering they still take a place in the
// flow, and often the worst one: Prometheus next to the ingress blocks it from centring on its fan,
// CloudWatch takes a layer of its own beside S3. Here they are left out of the layout (`splitSide`)
// and put back afterwards (`placeSide`) in a band along the far side of their zone across the flow
// (below it in a left-to-right diagram, right of it in a top-down one), level with what they watch.
// The zone grows to hold the band, and whatever lies beyond it moves out by as much.
import type { Box } from "./geometry";
import type { LayoutInput, LayoutResult } from "./layout";

export interface SideSplit {
  /** The layout input without the side items and their arrows. */
  main: LayoutInput;
  /** Side nodes (not in a side zone). */
  nodes: string[];
  /** Side zones (each with everything inside it), outermost only. */
  zones: string[];
  /** Per side zone: the input to lay it out on its own (the zone at the top level). */
  blocks: Map<string, LayoutInput>;
}

/**
 * Which nodes and zones are side systems: every arrow they have to the rest is a side arrow (and
 * they have at least one). `keep`: ids that must stay in the layout (pinned). Null when there are
 * none, or when too little would be left.
 */
export function splitSide(input: LayoutInput, isSide: (edgeId: string) => boolean, keep: ReadonlySet<string> = new Set()): SideSplit | null {
  const edges = input.edges ?? [];
  const zones = input.zones ?? [];
  const zoneParent = new Map(zones.map((z) => [z.id, z.parent]));
  const nodeZone = new Map(input.nodes.map((n) => [n.id, n.zone]));
  /** Is `id` (node or zone) inside zone z (or z itself)? */
  const within = (id: string, z: string) => {
    for (let p: string | undefined = zoneParent.has(id) ? id : nodeZone.get(id); p; p = zoneParent.get(p)) if (p === z) return true;
    return false;
  };
  const sideZones: string[] = [];
  for (const z of zones) {
    if (sideZones.some((o) => within(z.id, o))) continue;
    if (input.nodes.some((n) => within(n.id, z.id) && keep.has(n.id)) || keep.has(z.id)) continue;
    if (!input.nodes.some((n) => within(n.id, z.id))) continue;
    const boundary = edges.filter((e) => within(e.from, z.id) !== within(e.to, z.id));
    if (boundary.length && boundary.every((e) => isSide(e.id))) {
      // Outermost only: drop inner ones already picked.
      for (let i = sideZones.length - 1; i >= 0; i--) if (within(sideZones[i], z.id)) sideZones.splice(i, 1);
      sideZones.push(z.id);
    }
  }
  const inSideZone = (id: string) => sideZones.some((z) => within(id, z));
  const sideNodes = input.nodes
    .filter((n) => !inSideZone(n.id) && !keep.has(n.id))
    .map((n) => n.id)
    .filter((id) => {
      const mine = edges.filter((e) => e.from === id || e.to === id);
      return mine.length > 0 && mine.every((e) => isSide(e.id));
    });
  if (!sideNodes.length && !sideZones.length) return null;
  const out = new Set([...sideNodes, ...input.nodes.filter((n) => inSideZone(n.id)).map((n) => n.id), ...zones.filter((z) => inSideZone(z.id)).map((z) => z.id)]);
  const left = input.nodes.filter((n) => !out.has(n.id));
  if (left.length < 2) return null;
  const blocks = new Map<string, LayoutInput>();
  for (const z of sideZones) {
    blocks.set(z, {
      ...input,
      nodes: input.nodes.filter((n) => within(n.id, z)),
      zones: zones.filter((x) => within(x.id, z)).map((x) => (x.id === z ? { ...x, parent: undefined } : x)),
      edges: edges.filter((e) => within(e.from, z) && within(e.to, z)),
    });
  }
  return {
    main: { ...input, nodes: left, zones: zones.filter((z) => !out.has(z.id)), edges: edges.filter((e) => !out.has(e.from) && !out.has(e.to)) },
    nodes: sideNodes,
    zones: sideZones,
    blocks,
  };
}

/**
 * Put the side items back into `layout` (made from `split.main`): `blocks` are the side zones laid
 * out on their own. Returns a layout of the whole input (edges dropped: the caller routes them).
 */
export function placeSide(layout: LayoutResult, input: LayoutInput, split: SideSplit, blocks: ReadonlyMap<string, LayoutResult>, o: { gap?: number } = {}): LayoutResult {
  const gap = o.gap ?? input.spacing ?? 60;
  const pad = input.zonePadding ?? 24;
  const horizontal = (input.direction ?? "right") === "right" || input.direction === "left";
  const nodes = new Map([...layout.nodes].map(([id, b]) => [id, { ...b }]));
  const zones = new Map([...layout.zones].map(([id, b]) => [id, { ...b }]));
  const zoneIn = new Map((input.zones ?? []).map((z) => [z.id, z]));
  const nodeIn = new Map(input.nodes.map((n) => [n.id, n]));
  const parentOf = (id: string) => (zoneIn.has(id) ? zoneIn.get(id)!.parent : nodeIn.get(id)?.zone);
  const padOf = (z: string) => zoneIn.get(z)?.padding ?? pad;
  // Cross = across the flow (where the band goes), along = with it.
  const cLo = (b: Box) => (horizontal ? b.y : b.x);
  const cSize = (b: Box) => (horizontal ? b.height : b.width);
  const aLo = (b: Box) => (horizontal ? b.x : b.y);
  const aSize = (b: Box) => (horizontal ? b.width : b.height);
  const setC = (b: Box, v: number) => (horizontal ? (b.y = v) : (b.x = v));
  const setA = (b: Box, v: number) => (horizontal ? (b.x = v) : (b.y = v));
  const setCSize = (b: Box, v: number) => (horizontal ? (b.height = v) : (b.width = v));
  const setASize = (b: Box, v: number) => (horizontal ? (b.width = v) : (b.height = v));
  const boxOf = (id: string) => nodes.get(id) ?? zones.get(id);
  /** Children of a container (undefined = top level) present in the layout. */
  const children = (c: string | undefined) => [...[...nodes.keys()].filter((id) => nodeIn.get(id)?.zone === c), ...[...zones.keys()].filter((id) => zoneIn.get(id)?.parent === c)];
  const shift = (id: string, da: number, dc: number) => {
    const b = boxOf(id)!;
    setA(b, aLo(b) + da);
    setC(b, cLo(b) + dc);
    if (zones.has(id)) for (const k of children(id)) shift(k, da, dc);
  };
  /** Zone z must reach `end` across (or along) the flow: it grows, things beyond it move out, its parent grows too. */
  const grow = (z: string | undefined, end: number, cross: boolean) => {
    if (!z) return;
    const b = zones.get(z);
    if (!b) return;
    const lo = cross ? cLo(b) : aLo(b);
    const size = cross ? cSize(b) : aSize(b);
    const old = lo + size;
    if (end <= old + 0.5) return;
    const d = end - old;
    if (cross) setCSize(b, size + d);
    else setASize(b, size + d);
    const p = zoneIn.get(z)?.parent;
    for (const s of children(p)) {
      if (s === z) continue;
      const sb = boxOf(s)!;
      if ((cross ? cLo(sb) : aLo(sb)) >= old - 0.5) shift(s, cross ? 0 : d, cross ? d : 0);
    }
    if (p) {
      const pb = zones.get(p)!;
      const need = Math.max(...children(p).map((k) => (cross ? cLo(boxOf(k)!) + cSize(boxOf(k)!) : aLo(boxOf(k)!) + aSize(boxOf(k)!)))) + padOf(p);
      grow(p, Math.max(need, cross ? cLo(pb) + cSize(pb) : aLo(pb) + aSize(pb)), cross);
    }
  };

  // Each container's band starts beyond what it holds; items in one band sit side by side.
  const bands = new Map<string, { at: number; placed: { lo: number; hi: number }[] }>();
  const items = [...split.zones.map((id) => ({ id, zone: true })), ...split.nodes.map((id) => ({ id, zone: false }))];
  const allEdges = input.edges ?? [];
  const inside = (id: string, z: string) => {
    for (let p: string | undefined = id; p; p = parentOf(p)) if (p === z) return true;
    return false;
  };
  for (const it of items) {
    const c = parentOf(it.id);
    // The item's size, and (for a zone) its own layout to move into place.
    let size: Box;
    const block = it.zone ? blocks.get(it.id) : undefined;
    if (it.zone) {
      if (!block?.zones.get(it.id)) continue;
      size = { ...block.zones.get(it.id)! };
    } else {
      const n = nodeIn.get(it.id)!;
      size = { x: 0, y: 0, width: n.width, height: n.height };
    }
    // Level with what it is tied to (the middle of their spread along the flow).
    const others = allEdges
      .filter((e) => inside(e.from, it.id) !== inside(e.to, it.id) && (inside(e.from, it.id) || inside(e.to, it.id)))
      .map((e) => (inside(e.from, it.id) ? e.to : e.from))
      .map(boxOf)
      .filter((b): b is Box => !!b);
    const key = c ?? "";
    const area = (() => {
      const kids = children(c).filter((k) => boxOf(k));
      const cb = c ? zones.get(c) : undefined;
      if (cb) {
        const t = zoneIn.get(c!)?.titleHeight ?? 0;
        const p = padOf(c!);
        // Zone titles take the top: in a left-to-right flow they push the start of the cross axis.
        return { aLo: aLo(cb) + p + (horizontal ? 0 : t), aHi: aLo(cb) + aSize(cb) - p, cEnd: Math.max(cLo(cb) + (horizontal ? t : 0) + p - gap, ...kids.map((k) => cLo(boxOf(k)!) + cSize(boxOf(k)!))) };
      }
      const all = [...nodes.values(), ...zones.values()];
      return { aLo: Math.min(...all.map(aLo)), aHi: Math.max(...all.map((b) => aLo(b) + aSize(b))), cEnd: Math.max(...all.map((b) => cLo(b) + cSize(b))) };
    })();
    if (!bands.has(key)) bands.set(key, { at: area.cEnd + gap, placed: [] });
    const band = bands.get(key)!;
    const mid = others.length ? others.reduce((s, b) => s + aLo(b) + aSize(b) / 2, 0) / others.length : (area.aLo + area.aHi) / 2;
    let a = Math.max(area.aLo, Math.min(mid - aSize(size) / 2, area.aHi - aSize(size)));
    // Clear of the band's earlier items: the nearer free side.
    for (let i = 0; i < band.placed.length * 2 + 1; i++) {
      const hit = band.placed.find((p) => a < p.hi + gap / 2 && a + aSize(size) > p.lo - gap / 2);
      if (!hit) break;
      const right = hit.hi + gap / 2;
      const left = hit.lo - gap / 2 - aSize(size);
      a = left >= area.aLo && Math.abs(left - a) < Math.abs(right - a) ? left : right;
    }
    band.placed.push({ lo: a, hi: a + aSize(size) });
    const target = { ...size };
    setA(target, a);
    setC(target, band.at);
    if (it.zone) {
      const da = a - aLo(size);
      const dc = band.at - cLo(size);
      for (const [id, b] of block!.zones) zones.set(id, { ...b, x: b.x + (horizontal ? da : dc), y: b.y + (horizontal ? dc : da) });
      for (const [id, b] of block!.nodes) nodes.set(id, { ...b, x: b.x + (horizontal ? da : dc), y: b.y + (horizontal ? dc : da) });
    } else nodes.set(it.id, target);
    if (c) {
      grow(c, cLo(target) + cSize(target) + padOf(c), true);
      grow(c, aLo(target) + aSize(target) + padOf(c), false);
    }
  }
  const all = [...nodes.values(), ...zones.values()];
  const x1 = Math.min(...all.map((b) => b.x));
  const y1 = Math.min(...all.map((b) => b.y));
  return { ...layout, nodes, zones, edges: new Map(), bounds: { x: x1, y: y1, width: Math.max(...all.map((b) => b.x + b.width)) - x1, height: Math.max(...all.map((b) => b.y + b.height)) - y1 } };
}
