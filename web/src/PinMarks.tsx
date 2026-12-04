// A small pin mark at the top-right corner of each selected pinned unit (shared/pin.ts), so it is
// clear why Tidy, Auto layout, align or snap left it alone. A DOM overlay over the active tab's
// canvas (like QuickConnect's outline), never part of the scene or of exports.
import { useEffect, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { Box } from "../../shared/geometry";
import { selectedPinnedBoxes } from "./pinOps";

interface Props {
  getApi(): ExcalidrawImperativeAPI | undefined;
}

interface Mark {
  x: number;
  y: number;
}

export function PinIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </svg>
  );
}

export function PinMarks({ getApi }: Props) {
  const [marks, setMarks] = useState<Mark[]>([]);
  const last = useRef("");
  useEffect(() => {
    let raf = 0;
    let scene: unknown = null;
    let sel = "";
    let boxes: Box[] = [];
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const api = getApi();
      if (!api) return;
      const st = api.getAppState();
      const els = api.getSceneElements();
      const ids = Object.keys(st.selectedElementIds).sort().join(",");
      // Re-read the pinned boxes only when the selection or the scene changed.
      if (els !== scene || ids !== sel) {
        scene = els;
        sel = ids;
        boxes = ids ? selectedPinnedBoxes(api) : [];
      }
      const busy = !!st.editingTextElement || !!st.newElement || !!st.resizingElement;
      const z = st.zoom.value;
      const next = busy ? [] : boxes.map((b) => ({ x: (b.x + b.width + st.scrollX) * z + st.offsetLeft, y: (b.y + st.scrollY) * z + st.offsetTop }));
      const key = next.map((m) => `${Math.round(m.x)}:${Math.round(m.y)}`).join("|");
      if (key !== last.current) {
        last.current = key;
        setMarks(next);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getApi]);
  return (
    <>
      {marks.map((m, i) => (
        <div key={i} className="md-pin-mark" style={{ left: m.x + 6, top: m.y - 26 }} title="Pinned: Tidy, Auto layout, align, snap and Claude keep it in place">
          <PinIcon />
        </div>
      ))}
    </>
  );
}
