// Data sources… (Diagram menu, palette; plan-upgrades item 12): link CSV / JSON files or URLs to the
// drawing; rows become node properties, live. Pure rules shared/dataLink.ts; reading web/src/dataLinkSync.ts.
import { useEffect, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { MATCH_ON, REFRESH_MODES, type DataSource, type MatchOn, type RefreshMode } from "../../shared/dataLink";
import { DATA_EVENT, getDataSources, setDataSources } from "./drawingMeta";
import { DATA_STATUS_EVENT, refreshSource, sourceStatus } from "./dataLinkSync";

interface Props {
  api: ExcalidrawImperativeAPI;
  onClose(): void;
  onToast(text: string, error?: boolean): void;
}

const MATCH_LABELS: Record<MatchOn, string> = { auto: "id, hostname, name or label", id: "node id", hostname: "hostname", name: "name property", label: "label" };
const REFRESH_LABELS: Record<RefreshMode, string> = { watch: "when the file changes", interval: "every minute", manual: "only on Refresh" };

export function DataSourcesDialog({ api, onClose, onToast }: Props) {
  const [sources, setSources] = useState<DataSource[]>(() => getDataSources(api));
  const [url, setUrl] = useState("");
  const [, setTick] = useState(0);
  useEffect(() => {
    const on = () => {
      setSources(getDataSources(api));
      setTick((n) => n + 1);
    };
    window.addEventListener(DATA_EVENT, on);
    window.addEventListener(DATA_STATUS_EVENT, on);
    return () => {
      window.removeEventListener(DATA_EVENT, on);
      window.removeEventListener(DATA_STATUS_EVENT, on);
    };
  }, [api]);

  const save = (next: DataSource[]) => setSources(setDataSources(api, next));
  const update = (id: string, patch: Partial<DataSource>) => save(sources.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const add = (ref: string) => {
    let n = sources.length + 1;
    while (sources.some((s) => s.id === `data-${n}`)) n++;
    save([...sources, { id: `data-${n}`, ref } as DataSource]);
  };
  const pick = async () => {
    try {
      const abs = await window.mydraw.pickDataSource();
      if (abs) add(abs);
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e), true);
    }
  };

  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="md-modal md-datasrc"
        tabIndex={-1}
        ref={(n) => {
          // Focus once on open so Escape closes it (keys stay out of Excalidraw).
          if (n && !n.contains(document.activeElement)) n.focus();
        }}
        role="dialog"
        aria-label="Data sources"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onClose();
        }}
      >
        <h2>Data sources</h2>
        <p className="md-import-hint">Rows of a CSV or JSON file become the properties of the shapes they match, and update when the file changes. Use them in labels (%status%), conditional formatting and badges. Saved in the drawing; a path next to the drawing travels with it.</p>
        <div className="md-datasrc-list">
          {!sources.length && <p className="md-rules-empty">No data sources yet.</p>}
          {sources.map((s) => {
            const st = sourceStatus(api, s.id);
            return (
              <div key={s.id} className="md-datasrc-item" data-source={s.id} data-state={st ? (st.ok ? "ok" : "error") : "pending"}>
                <div className="md-rule-head">
                  <strong className="md-datasrc-name" title={s.ref}>
                    {s.name}
                  </strong>
                  <span className="md-datasrc-status">{!st ? "reading…" : st.ok ? `${st.matched} of ${st.rows} rows matched` : st.error}</span>
                  <button type="button" className="md-datasrc-refresh" onClick={() => void refreshSource(api, s)}>
                    Refresh
                  </button>
                  <button type="button" className="md-rule-del md-datasrc-remove" aria-label="Remove data source" onClick={() => save(sources.filter((x) => x.id !== s.id))}>
                    ×
                  </button>
                </div>
                <div className="md-rule-cond">
                  <span>Key column</span>
                  <select className="md-datasrc-key" value={s.key ?? ""} onChange={(e) => update(s.id, { key: e.target.value || undefined })}>
                    <option value="">automatic</option>
                    {(st?.columns ?? []).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <span>matches the shape's</span>
                  <select className="md-datasrc-match" value={s.match} onChange={(e) => update(s.id, { match: e.target.value as MatchOn })}>
                    {MATCH_ON.map((m) => (
                      <option key={m} value={m}>
                        {MATCH_LABELS[m]}
                      </option>
                    ))}
                  </select>
                  <span>Update</span>
                  <select className="md-datasrc-refreshmode" value={s.refresh} onChange={(e) => update(s.id, { refresh: e.target.value as RefreshMode })}>
                    {REFRESH_MODES.map((m) => (
                      <option key={m} value={m}>
                        {REFRESH_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>
                {st?.ok && (st.matches?.length ?? 0) > 0 && (
                  <div className="md-datasrc-matches" title="Shapes that get values from this source">
                    Matches: {(st.matches ?? []).slice(0, 12).join(", ")}
                    {(st.matches?.length ?? 0) > 12 ? ` and ${(st.matches?.length ?? 0) - 12} more` : ""}
                  </div>
                )}
                {st?.ok && st.unmatched.length > 0 && (
                  <div className="md-datasrc-unmatched" title={st.unmatched.join(", ")}>
                    No shape for: {st.unmatched.slice(0, 8).join(", ")}
                    {st.unmatched.length > 8 ? ` and ${st.unmatched.length - 8} more` : ""}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="md-datasrc-add">
          <button type="button" className="md-datasrc-pick" onClick={() => void pick()}>
            Add file…
          </button>
          <input className="md-datasrc-url" placeholder="https://…/status.json" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
          <button
            type="button"
            className="md-datasrc-addurl"
            disabled={!/^https?:\/\/\S+$/i.test(url.trim())}
            onClick={() => {
              add(url.trim());
              setUrl("");
            }}
          >
            Add URL
          </button>
        </div>
        <div className="md-modal-actions">
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
