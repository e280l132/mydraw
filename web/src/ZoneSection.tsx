// Zone section of the style panel: shown when a zone is selected (a click on its title selects the
// zone rectangle alone, and Excalidraw's own text controls only show for text, so the title's font
// size is set here). Title size S / M / L / XL, "Title text" (selects the title alone: then the
// panel's font, size and colour controls apply to it), kind, fit to contents, select contents.
// One undo step per change. See docs/notes/zones.md.
import { useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { HAND_ZONE_KINDS } from "../../shared/zoneMembership";
import { isZoneKind } from "../../shared/zoneKinds";
import { foldZone } from "./zoneFoldOps";
import { fitZone, selectedZone, selectZoneContents, selectZoneTitle, setZoneKind, setZoneTitleSize, ZONE_TITLE_SIZES, zoneTitle } from "./zoneOps";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  tick: number;
  onToast(msg: string, isError?: boolean): void;
}

export function ZoneSection({ api, tick, onToast }: Props) {
  const [, force] = useState(0);
  if (!api) return null;
  void tick;
  const z = selectedZone(api);
  if (!z) return null;
  // The title itself selected: Excalidraw's text controls already apply to it.
  const st = api.getAppState();
  const sel = Object.keys(st.selectedElementIds).filter((k) => st.selectedElementIds[k]);
  if (sel.length === 1 && sel[0] !== z.id) return null;
  const t = zoneTitle(api, z.id);
  const kind = typeof z.customData?.mydrawZoneKind === "string" ? z.customData.mydrawZoneKind : "";
  const run = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), true);
    }
    force((n) => n + 1);
  };
  return (
    <fieldset className="md-style md-zone-section" data-md-section="zone" onMouseDown={(e) => e.stopPropagation()}>
      <legend>
        <span className="md-legend-text">Zone</span>
      </legend>
      {t && (
        <>
          <div className="md-zone-row-label">Title size</div>
          <div className="buttonList md-zone-row" role="group" aria-label="Zone title size">
            {ZONE_TITLE_SIZES.map((s) => (
              <button
                type="button"
                key={s.id}
                className={`md-zone-size${t.fontSize === s.size ? " on" : ""}`}
                data-zone-title-size={s.id}
                title={`Title ${s.size} px`}
                aria-pressed={t.fontSize === s.size}
                onClick={() => run(() => setZoneTitleSize(api, z.id, s.size))}
              >
                {s.label}
              </button>
            ))}
            <button type="button" className="md-zone-btn" data-zone-action="title" title="Select the title alone: the panel's font, size and colour then apply to it" onClick={() => run(() => selectZoneTitle(api, z.id))}>
              Title text…
            </button>
          </div>
        </>
      )}
      <div className="md-zone-row-label">Kind</div>
      <select
        className="md-zone-kind"
        value={kind}
        aria-label="Zone kind"
        onChange={(e) => {
          const k = e.target.value;
          if (isZoneKind(k)) run(() => setZoneKind(api, z.id, k));
        }}
      >
        {!kind && <option value="">Custom</option>}
        {HAND_ZONE_KINDS.map((k) => (
          <option key={k.kind} value={k.kind}>
            {k.label}
          </option>
        ))}
      </select>
      <div className="buttonList md-zone-row">
        <button type="button" className="md-zone-btn" data-zone-action="fit" onClick={() => run(() => fitZone(api, z.id) || onToast("The zone is empty: nothing to fit around", true))}>
          Fit to contents
        </button>
        <button
          type="button"
          className="md-zone-btn"
          data-zone-action="contents"
          onClick={() =>
            run(() => {
              const n = selectZoneContents(api, z.id);
              if (!n) onToast("The zone is empty", true);
            })
          }
        >
          Select contents
        </button>
        <button type="button" className="md-zone-btn" data-zone-action="fold" title="Fold the zone to its title bar (contents hidden) or open it again" onClick={() => run(() => void foldZone(api, z.id))}>
          {z.customData?.mydrawFolded ? "Unfold" : "Fold"}
        </button>
      </div>
    </fieldset>
  );
}
