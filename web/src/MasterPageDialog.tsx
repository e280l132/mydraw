// Master page… (Diagram menu, palette; plan-upgrades item 21): pick a starter title block or turn the
// selection into the master, choose its corner and offset, fill {title} / {author}, switch it off or
// per page, edit it (Edit component mode) or remove it. Model: shared/master.ts; scene: masterSync.ts.
import { useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { CORNERS, MASTER_TEMPLATES, NO_MASTER_KEY, pageFrames, type Corner, type MasterPlanEl, type MasterTemplate } from "../../shared/master";
import { editMaster, masterState, removeMaster, setFrameMaster, setMaster } from "./masterSync";

interface Props {
  tabId: string;
  api: ExcalidrawImperativeAPI;
  onClose(): void;
  onDone(message: string, error?: boolean): void;
}

const CORNER_LABEL: Record<Corner, string> = { tl: "Top left", tr: "Top right", bl: "Bottom left", br: "Bottom right" };
const TEMPLATE_LABEL: Record<MasterTemplate, [string, string]> = {
  simple: ["Simple", "Title, date, page n of m"],
  engineering: ["Engineering", "Title, drawn by, date, revision, sheet, file"],
  network: ["Network", "Title bar, owner, updated, version, page"],
};
export const FIELD_HELP: Array<[string, string]> = [
  ["{title}", "Title below (else the file name)"],
  ["{page}", "This page's number (frames in reading order)"],
  ["{pages}", "Number of pages (frames)"],
  ["{date}", "Today (YYYY-MM-DD)"],
  ["{file}", "File name"],
  ["{version}", "Latest named version (File → Save named version)"],
  ["{author}", "Author below"],
];

export function MasterPageDialog({ tabId, api, onClose, onDone }: Props) {
  const [tick, setTick] = useState(0);
  const s = masterState(api);
  const spec = s.spec;
  const [title, setTitle] = useState(spec?.fields?.title ?? "");
  const [author, setAuthor] = useState(spec?.fields?.author ?? "");
  const [dx, setDx] = useState(String(spec?.anchor.dx ?? 20));
  const [dy, setDy] = useState(String(spec?.anchor.dy ?? 20));
  const frames = pageFrames(api.getSceneElements() as unknown as MasterPlanEl[]);
  const selected = Object.keys(api.getAppState().selectedElementIds).filter((id) => api.getAppState().selectedElementIds[id]);
  void tick;

  const run = (fn: () => string) => {
    try {
      const msg = fn();
      setTick((t) => t + 1);
      onDone(msg);
    } catch (e) {
      onDone(e instanceof Error ? e.message : String(e), true);
    }
  };
  const fields = () => ({ title, author });
  const offset = () => ({ dx: Number(dx) || 0, dy: Number(dy) || 0 });
  const pages = (n: number) => `${n} page${n === 1 ? "" : "s"}`;

  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="md-modal md-master"
        role="dialog"
        aria-label="Master page"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onClose();
        }}
      >
        <h2>Master page</h2>
        <p className="md-import-hint">
          A title block drawn once and shown on every page (frame) and in every export, with fields filled in per page. Drawings without frames show it in exports only.
        </p>
        <div className="md-master-status" data-master={s.def?.id ?? ""} data-enabled={spec?.enabled ? "1" : "0"}>
          {s.def ? `“${s.def.name}” v${s.def.version} · ${spec?.enabled ? `on ${s.instances} of ${pages(s.frames)}` : "switched off"}` : "No master page yet: start from a title block or the selection."}
        </div>

        <h3>Start from</h3>
        <div className="md-master-templates">
          {MASTER_TEMPLATES.map((t) => (
            <button key={t} type="button" className="md-master-template" data-template={t} title={TEMPLATE_LABEL[t][1]} onClick={() => run(() => `Master page: ${setMaster(api, { template: t, anchor: { corner: spec?.anchor.corner ?? "br", ...offset() }, fields: fields() }).def.name}`)}>
              <strong>{TEMPLATE_LABEL[t][0]}</strong>
              <span>{TEMPLATE_LABEL[t][1]}</span>
            </button>
          ))}
          <button
            type="button"
            className="md-master-template md-master-selection"
            disabled={!selected.length}
            title="The selected shapes become the master; where they sit in their frame becomes the anchor"
            onClick={() => run(() => `Master page: ${setMaster(api, { ids: selected, fields: fields() }).def.name}`)}
          >
            <strong>Selection</strong>
            <span>{selected.length ? `${selected.length} selected` : "Select shapes first"}</span>
          </button>
        </div>

        {s.def && spec && (
          <>
            <label className="md-master-row">
              <input type="checkbox" className="md-master-enabled" checked={spec.enabled} onChange={(e) => run(() => (setMaster(api, { enabled: e.target.checked }), e.target.checked ? "Master page on" : "Master page off"))} />
              Show the master page
            </label>
            <h3>Where</h3>
            <div className="md-master-anchor">
              <div className="md-master-corners">
                {CORNERS.map((c) => (
                  <button key={c} type="button" className={`md-master-corner${spec.anchor.corner === c ? " on" : ""}`} data-corner={c} title={CORNER_LABEL[c]} aria-label={CORNER_LABEL[c]} onClick={() => run(() => (setMaster(api, { anchor: { corner: c, ...offset() } }), `Master page: ${CORNER_LABEL[c].toLowerCase()}`))} />
                ))}
              </div>
              <label>
                In from the side <input className="md-master-dx" type="number" value={dx} onChange={(e) => setDx(e.target.value)} /> px
              </label>
              <label>
                In from top / bottom <input className="md-master-dy" type="number" value={dy} onChange={(e) => setDy(e.target.value)} /> px
              </label>
            </div>
            <h3>Fields</h3>
            <div className="md-master-fields">
              <label>
                Title <input className="md-master-title" value={title} placeholder="(file name)" onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label>
                Author <input className="md-master-author" value={author} onChange={(e) => setAuthor(e.target.value)} />
              </label>
            </div>
            <details className="md-master-help">
              <summary>Fields you can type in the master's texts</summary>
              <table>
                <tbody>
                  {FIELD_HELP.map(([k, v]) => (
                    <tr key={k}>
                      <td>
                        <code>{k}</code>
                      </td>
                      <td>{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
            {frames.length > 0 && (
              <>
                <h3>Pages</h3>
                <div className="md-master-pages">
                  {frames.map((f, i) => (
                    <label key={f.id}>
                      <input type="checkbox" className="md-master-frame" data-frame={f.id} checked={!f.customData?.[NO_MASTER_KEY]} onChange={(e) => run(() => (setFrameMaster(api, f.id, e.target.checked), e.target.checked ? `Page ${i + 1} shows the master` : `Page ${i + 1} without the master`))} />
                      {(f as MasterPlanEl & { name?: string | null }).name?.trim() || `Frame ${i + 1}`}
                    </label>
                  ))}
                </div>
              </>
            )}
          </>
        )}

        <div className="md-modal-actions">
          {s.def && (
            <button className="md-master-remove" onClick={() => run(() => (removeMaster(api), "Master page removed (the component stays in This drawing)"))}>
              Remove master
            </button>
          )}
          {s.def && (
            <button
              className="md-master-edit"
              onClick={() => {
                const err = editMaster(tabId, api);
                if (err) return onDone(err, true);
                onClose();
              }}
            >
              Edit master…
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button onClick={onClose}>Close</button>
          {s.def && (
            <button className="primary md-master-apply" onClick={() => run(() => (setMaster(api, { anchor: offset(), fields: fields() }), "Master page updated"))}>
              Apply
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
