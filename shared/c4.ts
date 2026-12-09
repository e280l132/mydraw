// C4 model styling (context / container / component diagrams) for build_diagram: node `c4` sets the
// standard C4 colours, node `tech` adds a "[Technology]" line, zone `c4` makes a dashed boundary with a
// "[Software System]" / "[Container]" suffix. Fills only what the spec leaves open. Pure; tests/c4.test.ts.

import type { DiagramNode, DiagramSpec, DiagramZone } from "./diagram";

export const C4_NODE_KINDS = ["person", "system", "container", "component", "external", "database"] as const;
export type C4NodeKind = (typeof C4_NODE_KINDS)[number];
export const C4_ZONE_KINDS = ["system", "container", "enterprise"] as const;
export type C4ZoneKind = (typeof C4_ZONE_KINDS)[number];

/** The usual C4 palette (fill, stroke); text is chosen for contrast by the renderer. */
export const C4_COLORS: Record<C4NodeKind, { fill: string; color: string }> = {
  person: { fill: "#08427b", color: "#073b6f" },
  system: { fill: "#1168bd", color: "#0b4884" },
  container: { fill: "#438dd5", color: "#3c7fc0" },
  component: { fill: "#85bbf0", color: "#5d82a8" },
  database: { fill: "#438dd5", color: "#3c7fc0" },
  external: { fill: "#999999", color: "#8a8a8a" },
};

const ZONE_SUFFIX: Record<C4ZoneKind, string> = {
  system: "[Software System]",
  container: "[Container]",
  enterprise: "[Enterprise]",
};

/** The label and second line a C4 node shows: "[tech]" then the description (subtitle). */
export function c4Subtitle(n: Pick<DiagramNode, "tech" | "subtitle">): string | undefined {
  const tech = n.tech?.trim();
  if (!tech) return n.subtitle;
  const t = tech.startsWith("[") ? tech : `[${tech}]`;
  return n.subtitle ? `${t}\n${n.subtitle}` : t;
}

/** The spec with C4 colours, shapes, tech lines and boundaries filled in (spec values win). */
export function applyC4(spec: DiagramSpec): DiagramSpec {
  const anyC4 = spec.nodes.some((n) => n.c4 || n.tech) || spec.zones?.some((z) => z.c4);
  if (!anyC4) return spec;
  const nodes = spec.nodes.map((n): DiagramNode => {
    const k = n.c4;
    const out: DiagramNode = { ...n, subtitle: c4Subtitle(n) };
    if (!k) return out;
    const c = C4_COLORS[k];
    return {
      ...out,
      fill: n.fill ?? c.fill,
      color: n.color ?? c.color,
      shape: n.shape ?? (k === "person" ? "actor" : k === "database" ? "cylinder" : n.shape),
      // White on the C4 blues and grey; a person's caption sits under the figure, on the canvas.
      textColor: n.textColor ?? (k === "person" ? undefined : k === "component" ? "#0b2540" : "#ffffff"),
      ...(k === "external" && !n.strokeStyle ? { strokeStyle: "dashed" as const } : {}),
    };
  });
  const zones = spec.zones?.map((z): DiagramZone => {
    if (!z.c4) return z;
    const suffix = ZONE_SUFFIX[z.c4];
    const label = z.label && !z.label.includes(suffix) ? `${z.label} ${suffix}` : (z.label ?? suffix);
    return {
      ...z,
      label,
      color: z.color ?? "#666666",
      fill: z.fill ?? "#ffffff",
      style: z.style ?? "dashed",
    };
  });
  return { ...spec, nodes, ...(zones ? { zones } : {}) };
}

const NODE_KEYS = ["fill", "color", "shape", "subtitle", "strokeStyle", "textColor"] as const;
const ZONE_KEYS = ["label", "color", "fill", "style"] as const;

/** The spec to store: what applyC4 filled in goes back to what the caller wrote, so a rebuild re-applies it. */
export function withoutC4(spec: DiagramSpec, authored: DiagramSpec): DiagramSpec {
  const nodeOf = new Map(authored.nodes.map((n) => [n.id, n]));
  const zoneOf = new Map((authored.zones ?? []).map((z) => [z.id, z]));
  const nodes = spec.nodes.map((n) => {
    const a = nodeOf.get(n.id);
    if (!a || !(a.c4 || a.tech)) return n;
    const out: Record<string, unknown> = { ...n };
    for (const k of NODE_KEYS) {
      if (a[k] === undefined) delete out[k];
      else out[k] = a[k];
    }
    return out as unknown as DiagramNode;
  });
  const zones = spec.zones?.map((z) => {
    const a = zoneOf.get(z.id);
    if (!a?.c4) return z;
    const out: Record<string, unknown> = { ...z };
    for (const k of ZONE_KEYS) {
      if (a[k] === undefined) delete out[k];
      else out[k] = a[k];
    }
    return out as unknown as DiagramZone;
  });
  return { ...spec, nodes, ...(zones ? { zones } : {}) };
}
