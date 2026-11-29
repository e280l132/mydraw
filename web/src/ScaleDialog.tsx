// Drawing scale… (Diagram menu, palette): "100 px = 1 m". Saved in the drawing (its meta); rulers
// count in the unit, dimension lines show real lengths, Measure sums in it (shared/scale.ts).
import { useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { formatNumber, SCALE_UNITS, scaleFrom, type ScaleUnit } from "../../shared/scale";
import { getScale, setScale } from "./drawingMeta";
import { syncDimensions } from "./dimensionOps";

interface Props {
  api: ExcalidrawImperativeAPI;
  onClose(): void;
  onDone(message: string, error?: boolean): void;
}

export function ScaleDialog({ api, onClose, onDone }: Props) {
  const cur = getScale(api);
  const [px, setPx] = useState(cur ? formatNumber(cur.pxPerUnit) : "100");
  const [units, setUnits] = useState("1");
  const [unit, setUnit] = useState<ScaleUnit>(cur?.unit ?? "m");
  const apply = (clear = false) => {
    const s = clear ? null : scaleFrom(Number(px), Number(units), unit);
    if (!clear && !s) return onDone("Give a positive number of px and units", true);
    setScale(api, s);
    syncDimensions(api, api.getSceneElements(), api.getAppState());
    onDone(s ? `Drawing scale: ${formatNumber(s.pxPerUnit)} px = 1 ${s.unit}` : "Drawing scale removed: lengths in px");
    onClose();
  };
  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="md-modal md-scale" role="dialog" aria-label="Drawing scale" onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
        else if (e.key === "Enter") apply();
      }}>
        <h2>Drawing scale</h2>
        <p className="md-import-hint">How long is a distance on the drawing in real life? Dimension lines, the rulers and "Measure selected lines" use it (floor plans, Wi-Fi coverage, cable runs). Saved in the drawing.</p>
        <div className="md-scale-row">
          <input className="md-scale-px" type="number" min="0" step="any" value={px} onChange={(e) => setPx(e.target.value)} autoFocus />
          <span>px on the drawing =</span>
          <input className="md-scale-units" type="number" min="0" step="any" value={units} onChange={(e) => setUnits(e.target.value)} />
          <select className="md-scale-unit" value={unit} onChange={(e) => setUnit(e.target.value as ScaleUnit)}>
            {SCALE_UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>
        <div className="md-modal-actions">
          {cur && <button onClick={() => apply(true)}>No scale</button>}
          <span style={{ flex: 1 }} />
          <button onClick={onClose}>Cancel</button>
          <button className="primary md-scale-apply" onClick={() => apply()}>
            Set scale
          </button>
        </div>
      </div>
    </div>
  );
}
