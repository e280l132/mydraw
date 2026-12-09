// Layout section of the style panel: lay out the selection in a chosen shape (the Layout commands,
// shared/layoutKinds.ts) without going through the menu. Shown only when there is something to lay
// out: two or more units (shapes, icon nodes, groups) or a zone. Its row follows the panel rules:
// three common layouts + the sliders button, which opens every layout plus Tidy and Re-layout.
import { useMemo, useRef, useState, type ReactElement } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { LAYOUT_KINDS, type LayoutKindId } from "../../shared/layoutKinds";
import type { MenuCommand } from "../../shared/types";
import { isZone, type El } from "./agent/sceneOps";
import { MorePopover } from "./MorePopover";
import { SlidersIcon } from "./FineTune";
import { pinUnits } from "./pinOps";
import { selectedIds } from "./uiActions";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  /** App's tick: bumped when the selection changes. */
  tick: number;
  onCommand(cmd: MenuCommand): void;
}

/** Layouts in the section's own row; all of them are in the popover. */
const ROW: readonly LayoutKindId[] = ["flow-right", "flow-down", "grid"];

/** The built diagram (build_diagram) the selection belongs to, if any. */
export function diagramOf(api: ExcalidrawImperativeAPI | undefined): string | null {
  if (!api) return null;
  const ids = new Set(selectedIds(api));
  for (const e of api.getSceneElements() as El[]) if (ids.has(e.id) && typeof e.customData?.mydrawDiagram === "string") return e.customData.mydrawDiagram as string;
  return null;
}

/** Something to lay out: two or more units, or a zone (its contents are laid out). */
export function canLayout(api: ExcalidrawImperativeAPI): boolean {
  const units = pinUnits(selectedIds(api), api.getSceneElements() as El[]);
  return units.length >= 2 || units.some((u) => isZone(u.main));
}

const Svg = ({ children }: { children: ReactElement | ReactElement[] }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

/** Small pictures of each layout. */
export const LAYOUT_ICONS: Record<LayoutKindId, ReactElement> = {
  "flow-right": (
    <Svg>
      <rect x="1.5" y="9" width="5" height="6" rx="1" />
      <rect x="9.5" y="9" width="5" height="6" rx="1" />
      <rect x="17.5" y="9" width="5" height="6" rx="1" />
      <path d="M6.5 12h3M14.5 12h3" />
    </Svg>
  ),
  "flow-down": (
    <Svg>
      <rect x="9" y="1.5" width="6" height="5" rx="1" />
      <rect x="9" y="9.5" width="6" height="5" rx="1" />
      <rect x="9" y="17.5" width="6" height="5" rx="1" />
      <path d="M12 6.5v3M12 14.5v3" />
    </Svg>
  ),
  "tree-down": (
    <Svg>
      <rect x="9" y="2" width="6" height="5" rx="1" />
      <rect x="2" y="17" width="6" height="5" rx="1" />
      <rect x="16" y="17" width="6" height="5" rx="1" />
      <path d="M12 7l-7 10M12 7l7 10" />
    </Svg>
  ),
  "tree-right": (
    <Svg>
      <rect x="2" y="9" width="5" height="6" rx="1" />
      <rect x="17" y="2" width="5" height="6" rx="1" />
      <rect x="17" y="16" width="5" height="6" rx="1" />
      <path d="M7 12l10-7M7 12l10 7" />
    </Svg>
  ),
  radial: (
    <Svg>
      <circle cx="12" cy="12" r="2.5" />
      <circle cx="4" cy="4" r="2" />
      <circle cx="20" cy="4" r="2" />
      <circle cx="4" cy="20" r="2" />
      <circle cx="20" cy="20" r="2" />
      <path d="M10.2 10.2 5.5 5.5M13.8 10.2l4.7-4.7M10.2 13.8l-4.7 4.7M13.8 13.8l4.7 4.7" />
    </Svg>
  ),
  circle: (
    <Svg>
      <circle cx="12" cy="12" r="8" strokeDasharray="2 3" />
      <circle cx="12" cy="4" r="2.2" fill="currentColor" />
      <circle cx="19.6" cy="9.5" r="2.2" fill="currentColor" />
      <circle cx="16.7" cy="18.5" r="2.2" fill="currentColor" />
      <circle cx="7.3" cy="18.5" r="2.2" fill="currentColor" />
      <circle cx="4.4" cy="9.5" r="2.2" fill="currentColor" />
    </Svg>
  ),
  organic: (
    <Svg>
      <circle cx="5" cy="7" r="2.2" />
      <circle cx="15" cy="4" r="2.2" />
      <circle cx="11" cy="13" r="2.2" />
      <circle cx="20" cy="15" r="2.2" />
      <circle cx="6" cy="20" r="2.2" />
      <path d="M7 8.2l2.4 3M13.6 5.6l-1.8 5.4M13 13.6l5 1M9.6 14.8l-2.4 3.4M7.1 6.3l5.8-1.6" />
    </Svg>
  ),
  orgchart: (
    <Svg>
      <rect x="9" y="2" width="6" height="4.5" rx="1" />
      <rect x="1.5" y="17.5" width="5" height="4.5" rx="1" />
      <rect x="9.5" y="17.5" width="5" height="4.5" rx="1" />
      <rect x="17.5" y="17.5" width="5" height="4.5" rx="1" />
      <path d="M12 6.5V12M4 17.5V12h16v5.5M12 12v5.5" />
    </Svg>
  ),
  mindmap: (
    <Svg>
      <rect x="8.5" y="10" width="7" height="4" rx="2" />
      <path d="M15.5 12c2 0 2-5 4-5M15.5 12c2 0 2 5 4 5M8.5 12c-2 0-2-5-4-5M8.5 12c-2 0-2 5-4 5" />
      <path d="M19.5 7h2M19.5 17h2M2.5 7h2M2.5 17h2" />
    </Svg>
  ),
  timeline: (
    <Svg>
      <path d="M1.5 12h21" />
      <circle cx="5" cy="12" r="1.2" fill="currentColor" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
      <circle cx="19" cy="12" r="1.2" fill="currentColor" />
      <rect x="2" y="3" width="6" height="4" rx="1" />
      <rect x="9" y="17" width="6" height="4" rx="1" />
      <rect x="16" y="3" width="6" height="4" rx="1" />
      <path d="M5 7v4M12 13v4M19 7v4" />
    </Svg>
  ),
  grid: (
    <Svg>
      <rect x="3" y="3" width="7.5" height="7.5" rx="1" />
      <rect x="13.5" y="3" width="7.5" height="7.5" rx="1" />
      <rect x="3" y="13.5" width="7.5" height="7.5" rx="1" />
      <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1" />
    </Svg>
  ),
};

export function LayoutSection({ api, tick, onCommand }: Props) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const show = useMemo(() => !!api && canLayout(api), [api, tick]);
  const [open, setOpen] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  if (!api || !show) return null;
  const run = (kind: LayoutKindId) => onCommand({ type: "layoutAs", kind });
  const label = (id: LayoutKindId) => LAYOUT_KINDS.find((k) => k.id === id)!.label;

  return (
    <fieldset className="md-style md-layout" data-md-section="layout" onMouseDown={(e) => e.stopPropagation()}>
      <legend>
        <span className="md-legend-text">Layout</span>
      </legend>
      <div className="buttonList md-layout-row" role="group" aria-label="Layout">
        {ROW.map((id) => (
          <button type="button" key={id} className="md-layout-btn" data-layout={id} title={`Lay out the selection: ${label(id).toLowerCase()}`} aria-label={`Layout: ${label(id)}`} onClick={() => run(id)}>
            {LAYOUT_ICONS[id]}
          </button>
        ))}
        <button
          type="button"
          ref={moreBtn}
          className={`md-ft-btn md-more-btn md-layout-open${open ? " open" : ""}`}
          data-more-kind="layout"
          title="All layouts, Tidy and Auto layout…"
          aria-label="All layouts"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <SlidersIcon />
        </button>
      </div>
      {open && (
        <MorePopover title="Layout" kind="layout" anchor={moreBtn.current} onClose={() => setOpen(false)}>
          <div className="md-more-grid md-layout-all" role="group" aria-label="All layouts">
            {LAYOUT_KINDS.map((k) => (
              <button type="button" key={k.id} className="md-more-tile md-layout-tile" data-layout={k.id} title={`Lay out the selection: ${k.label.toLowerCase()} (pinned elements stay put; one undo step)`} onClick={() => run(k.id)}>
                {LAYOUT_ICONS[k.id]}
                <span>{k.label}</span>
              </button>
            ))}
          </div>
          <div className="md-layout-actions">
            <button type="button" className="md-chip md-layout-tidy" title="Keep the arrangement: line up rows and columns, even gaps, fix overlaps" onClick={() => onCommand({ type: "tidyLayout" })}>
              Tidy
            </button>
            <button type="button" className="md-chip md-layout-relayout" title="A fresh automatic layout, applied only if it is cleaner" onClick={() => onCommand({ type: "relayout" })}>
              Auto layout
            </button>
            {diagramOf(api) && (
              <button type="button" className="md-chip md-layout-other" title="This diagram with the next of its scored layouts (click again for more; the first one comes back after the last)" onClick={() => onCommand({ type: "nextLayout" })}>
                Other layout
              </button>
            )}
          </div>
        </MorePopover>
      )}
    </fieldset>
  );
}
