// The layouts the user can pick (Diagram menu → Layout, command palette "Layout: …"): each is an
// algorithm and a direction for `autoLayout` (web/src/agent/diagram.ts). Unlike Re-layout they are
// always applied (the user asked for that shape), and pinned elements still stay put (shared/pin.ts).
// Pure; read by the menu bar (main), the in-app menu and the palette.
import type { LayoutAlgorithm, LayoutDirection } from "./layout";
import type { Routing } from "./routing";

export interface LayoutKind {
  id: string;
  label: string;
  algorithm: LayoutAlgorithm;
  direction?: LayoutDirection;
  /** Arrows switched to this routing (an org chart reads best with right angles). */
  routing?: Routing;
  /** For the palette search. */
  keywords: string;
}

export const LAYOUT_KINDS = [
  { id: "flow-down", label: "Flow down", algorithm: "layered", direction: "down", keywords: "layered top down vertical flowchart steps pipeline" },
  { id: "flow-right", label: "Flow right", algorithm: "layered", direction: "right", keywords: "layered left to right horizontal flowchart pipeline" },
  { id: "tree-down", label: "Tree down", algorithm: "tree", direction: "down", keywords: "hierarchy top down children parent" },
  { id: "tree-right", label: "Tree right", algorithm: "tree", direction: "right", keywords: "hierarchy left to right mind map children parent" },
  { id: "radial", label: "Radial", algorithm: "radial", keywords: "rings around centre center hub spoke star" },
  { id: "circle", label: "Circle", algorithm: "circle", keywords: "ring round cycle loop peers mesh" },
  { id: "organic", label: "Organic", algorithm: "force", keywords: "force directed natural spring network mesh" },
  { id: "orgchart", label: "Org chart", algorithm: "orgchart", direction: "down", routing: "elbow", keywords: "organisation organization hierarchy reports team people boss" },
  { id: "mindmap", label: "Mind map", algorithm: "mindmap", routing: "curved", keywords: "mind map brainstorm centre center branches ideas topics" },
  { id: "timeline", label: "Timeline", algorithm: "timeline", routing: "straight", keywords: "timeline roadmap milestones history events order" },
  { id: "grid", label: "Grid", algorithm: "grid", keywords: "rows columns pack tiles matrix" },
] as const satisfies readonly LayoutKind[];

export type LayoutKindId = (typeof LAYOUT_KINDS)[number]["id"];

export function layoutKind(id: string): LayoutKind | undefined {
  return (LAYOUT_KINDS as readonly LayoutKind[]).find((k) => k.id === id);
}
