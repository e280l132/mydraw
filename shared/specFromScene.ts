// Diagram-as-code: read a built diagram back from the canvas into its spec, so
// hand edits show in the code pane: renamed nodes and zones, deleted nodes / arrows / zones, nodes moved
// into another zone, arrows drawn between nodes, shapes added next to the diagram (connected to it by an
// arrow, or drawn inside one of its zones). Positions are not part of the spec: a rebuild with
// keepPositions keeps them. Pure.
import type { DiagramSpec } from "./diagram";
import { extractGraph, type SceneEl } from "./sceneGraph";

type Loose = Record<string, unknown>;

export function specFromScene(elements: readonly SceneEl[], spec: DiagramSpec, diagramId: string): DiagramSpec {
  const live = elements.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  const g = extractGraph(live);
  const inDiagram = (id: string) => byId.get(id)?.customData?.mydrawDiagram === diagramId;
  const textOf = (ownerId: string) => {
    const t = live.find((e) => e.type === "text" && e.containerId === ownerId);
    if (!t) return undefined;
    const tpl = t.customData?.mydrawTemplate;
    return typeof tpl === "string" ? tpl : (t.originalText ?? t.text ?? "");
  };

  // Zones: those of the spec still on the canvas, with their title as label.
  const gz = new Map(g.zones.map((z) => [z.id, z]));
  const zones = (spec.zones ?? []).filter((z) => (z as unknown as Loose).grid || gz.has(z.id)).map((z) => {
    const now = gz.get(z.id);
    if (!now) return z;
    const parent = now.parent && gz.has(now.parent) ? now.parent : undefined;
    return { ...z, label: now.label || z.label, ...(parent ? { parent } : { parent: undefined }) };
  });
  const zoneIds = new Set(zones.map((z) => z.id));

  // Nodes: the spec's that still exist, plus new shapes attached to the diagram.
  const gn = new Map(g.nodes.map((n) => [n.id, n]));
  const nodes: DiagramSpec["nodes"] = [];
  for (const n of spec.nodes) {
    const now = gn.get(n.id);
    if (!now) continue;
    // Icon nodes show their subtitle as the caption's second line: that line is not the label.
    const shown = textOf(n.id);
    const label = (n.subtitle && shown?.endsWith(`\n${n.subtitle}`) ? shown.slice(0, -n.subtitle.length - 1) : shown) ?? now.label;
    const zone = now.zone && zoneIds.has(now.zone) ? now.zone : undefined;
    const el = byId.get(n.id) as (SceneEl & Loose) | undefined;
    const out = { ...n, label: label || n.label, zone };
    if (n.fill && el?.backgroundColor && el.backgroundColor !== "transparent") out.fill = String(el.backgroundColor);
    if (n.color && el?.strokeColor) out.color = String(el.strokeColor);
    nodes.push(out);
  }
  const known = new Set([...nodes.map((n) => n.id), ...zoneIds]);
  const arrows = live.filter((e) => e.type === "arrow" && e.startBinding?.elementId && e.endBinding?.elementId);
  const fresh = g.nodes.filter((n) => !known.has(n.id) && !byId.get(n.id)?.customData?.mydrawDiagram);
  for (let changed = true; changed; ) {
    changed = false;
    for (const n of fresh) {
      if (known.has(n.id)) continue;
      const touches = arrows.some((a) => (a.startBinding!.elementId === n.id && known.has(a.endBinding!.elementId)) || (a.endBinding!.elementId === n.id && known.has(a.startBinding!.elementId)));
      if (!touches && !(n.zone && zoneIds.has(n.zone))) continue;
      nodes.push({ id: n.id, label: textOf(n.id) ?? n.label, ...(n.zone && zoneIds.has(n.zone) ? { zone: n.zone } : {}), ...(n.shape !== "rectangle" ? { shape: n.shape } : {}) } as DiagramSpec["nodes"][number]);
      known.add(n.id);
      changed = true;
    }
  }

  // Edges: the spec's arrows still bound at both ends (label read back), plus new arrows between nodes.
  const edges: NonNullable<DiagramSpec["edges"]> = [];
  const specEdges = new Map((spec.edges ?? []).map((e) => [e.id ?? `${e.from}->${e.to}`, e]));
  for (const a of arrows) {
    const from = a.startBinding!.elementId;
    const to = a.endBinding!.elementId;
    if (!known.has(from) || !known.has(to)) continue;
    const old = specEdges.get(a.id);
    if (old) {
      const label = textOf(a.id);
      const { label: _l, ...rest } = old;
      void _l;
      edges.push({ ...rest, from, to, ...(label ? { label } : {}) });
    } else if (!inDiagram(a.id)) {
      const label = textOf(a.id);
      edges.push({ id: a.id, from, to, ...(label ? { label } : {}) });
    }
  }
  return { ...spec, nodes, edges, zones };
}
