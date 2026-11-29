// Version history (⌥⌘V): the snapshots made when the drawing was saved, plus named versions.
//  - Pick one to preview it; Restore puts it into the open drawing as one undo step (the current
//    state is snapshotted first, so a restore can itself be taken back).
//  - Name a version (✎), star it (never pruned), or save the drawing as a named version (⇧⌥⌘S).
//  - Scrubber: slide or Play through every version; "Show changes" marks what changed from the one before.
//  - Compare with the current drawing or another version: added green, changed amber, removed red,
//    listed below; "Restore" puts one element back as it was in the older version.
import { useEffect, useMemo, useRef, useState } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { describeSnapshotTime, type SnapshotInfo } from "../../shared/snapshots";
import { diffSummary, type SceneDiff } from "../../shared/sceneDiff";
import { parseDrawing, prepareSerialize, serializeScene } from "./scene";
import { currentVersion, diffVersions, elementName, renderVersion, restoreElement, type Version } from "./historyRender";
import type { El } from "./agent/sceneOps";

interface Props {
  api: ExcalidrawImperativeAPI;
  filePath: string;
  title: string;
  /** Opened by "Save named version…": focus the name field. */
  nameFirst?: boolean;
  onClose(): void;
  onDone(message: string, error?: boolean): void;
}

const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);
const CURRENT = "current";
const PLAY_MS = 800;

export function VersionHistoryDialog({ api, filePath, title, nameFirst, onClose, onDone }: Props) {
  const [list, setList] = useState<SnapshotInfo[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url?: string; empty?: boolean; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [compareWith, setCompareWith] = useState<string>("");
  const [showChanges, setShowChanges] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [diff, setDiff] = useState<{ d: SceneDiff; older: Version; newer: Version } | null>(null);
  const versions = useRef(new Map<string, Version>());
  const urls = useRef(new Map<string, string>());
  const now = Date.now();

  const reload = async (keep?: string | null) => {
    try {
      const l = await window.mydraw.listSnapshots(filePath);
      setList(l);
      setSelected((s) => keep ?? s ?? l[0]?.id ?? null);
    } catch {
      setList([]);
    }
  };
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath]);

  /** Oldest first, for the scrubber and "the version before". */
  const chrono = useMemo(() => [...(list ?? [])].sort((a, b) => a.time - b.time), [list]);

  const versionOf = async (id: string): Promise<Version> => {
    if (id === CURRENT) return currentVersion(api);
    const cached = versions.current.get(id);
    if (cached) return cached;
    const loaded = await parseDrawing(await window.mydraw.readSnapshot(filePath, id));
    const v: Version = { elements: loaded.elements as El[], files: loaded.files, background: loaded.appState.viewBackgroundColor ?? "#ffffff" };
    versions.current.set(id, v);
    return v;
  };
  const timeOf = (id: string) => (id === CURRENT ? Infinity : Number(id));

  // Preview: the selected version, marked up against the compared one or the version before it.
  useEffect(() => {
    if (!selected) return;
    let live = true;
    const prevIdx = chrono.findIndex((s) => s.id === selected) - 1;
    const against = compareWith || (showChanges && prevIdx >= 0 ? chrono[prevIdx].id : "");
    const key = `${selected}|${against}`;
    (async () => {
      try {
        const v = await versionOf(selected);
        const other = against ? await versionOf(against) : null;
        const [older, newer] = other && timeOf(against) > timeOf(selected) ? [v, other] : [other, v];
        if (!live) return;
        setDiff(other && older ? { d: diffVersions(older, newer), older, newer } : null);
        const cached = against === CURRENT ? undefined : urls.current.get(key);
        if (cached) return setPreview({ url: cached });
        setPreview(null);
        const blob = await renderVersion(newer, older ?? undefined);
        if (!live) return;
        if (!blob) return setPreview({ empty: true });
        const url = URL.createObjectURL(blob);
        urls.current.set(key, url);
        setPreview({ url });
        // Prefetch the neighbours so the scrubber feels instant.
        const i = chrono.findIndex((s) => s.id === selected);
        for (const n of [chrono[i - 1], chrono[i + 1]]) if (n && !versions.current.has(n.id)) void versionOf(n.id).catch(() => undefined);
      } catch (e) {
        if (live) setPreview({ error: (e as Error).message });
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, selected, compareWith, showChanges, chrono]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  // Play: step forward through the versions.
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setSelected((s) => {
        const i = chrono.findIndex((x) => x.id === s);
        if (i < 0 || i >= chrono.length - 1) {
          setPlaying(false);
          return s;
        }
        return chrono[i + 1].id;
      });
    }, PLAY_MS);
    return () => clearInterval(t);
  }, [playing, chrono]);

  // Esc closes from anywhere (focus may have left the dialog after a click), but not while renaming.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || renaming) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [renaming, onClose]);

  const restore = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const loaded = await parseDrawing(await window.mydraw.readSnapshot(filePath, selected));
      await prepareSerialize(api);
      await window.mydraw.addSnapshot(filePath, serializeScene(api)); // keep what is open now
      api.updateScene({ elements: loaded.elements, appState: loaded.appState as never, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
      // Files after the scene update, so Excalidraw starts loading them (see CLAUDE.md).
      const files = Object.values(loaded.files);
      if (files.length) api.addFiles(files);
      api.scrollToContent(loaded.elements.filter((e) => !e.isDeleted), { fitToContent: true, animate: false });
      const info = list?.find((s) => s.id === selected);
      onDone(`Restored ${info?.name ? `"${info.name}"` : `the version from ${info ? describeSnapshotTime(info.time, Date.now()) : "the history"}`}. Undo (⌘Z) brings back the previous state.`);
      onClose();
    } catch (e) {
      onDone(`Could not restore: ${(e as Error).message}`, true);
      setBusy(false);
    }
  };

  const saveNamed = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      await prepareSerialize(api);
      const id = await window.mydraw.addSnapshot(filePath, serializeScene(api), name);
      setNewName("");
      await reload(id);
      onDone(id ? `Saved the drawing as version "${name}"` : "Nothing new to save: the drawing matches a version that is not the newest", !id);
    } catch (e) {
      onDone(`Could not save the version: ${(e as Error).message}`, true);
    }
  };

  const rename = async (id: string, name: string) => {
    setRenaming(null);
    await window.mydraw.renameSnapshot(filePath, id, name.trim() || null);
    await reload(id);
  };
  const star = async (s: SnapshotInfo) => {
    await window.mydraw.pinSnapshot(filePath, s.id, !s.pinned);
    await reload(s.id);
  };
  const label = (s: SnapshotInfo) => s.name ?? describeSnapshotTime(s.time, now);
  const scrubIndex = chrono.findIndex((s) => s.id === selected);
  // Restore one element: only when comparing a version with the current drawing (it goes back into it).
  const restoreFrom = compareWith === CURRENT && diff ? diff.older : null;

  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="md-modal md-hist"
        role="dialog"
        aria-label="Version history"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" && !renaming) onClose();
        }}
      >
        <h2>Version history: {title}</h2>
        <div className="md-hist-named">
          <input
            className="md-hist-name"
            placeholder="Name the drawing as it is now (e.g. before VLAN change)"
            value={newName}
            autoFocus={nameFirst}
            maxLength={80}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void saveNamed()}
          />
          <button className="md-hist-save-named" disabled={!newName.trim()} onClick={() => void saveNamed()}>
            Save named version
          </button>
        </div>
        <div className="md-hist-body">
          <div className="md-hist-list" role="listbox">
            {list === null && <div className="md-hist-empty">Loading…</div>}
            {list?.length === 0 && <div className="md-hist-empty">No versions yet. A version is kept each time you save (autosaves at most every 2 minutes).</div>}
            {list?.map((s) => (
              <div
                key={s.id}
                role="option"
                aria-selected={s.id === selected}
                data-version={s.id}
                className={`md-hist-item${s.id === selected ? " on" : ""}${s.name ? " named" : ""}`}
                title={new Date(s.time).toLocaleString()}
                onClick={() => setSelected(s.id)}
              >
                <button
                  type="button"
                  className={`md-hist-star${s.pinned || s.name ? " on" : ""}`}
                  title={s.name ? "Named versions are always kept" : s.pinned ? "Kept: never deleted (click to let it go)" : "Keep this version (old versions are deleted after 60)"}
                  aria-label={s.pinned ? "Unstar" : "Star"}
                  disabled={!!s.name}
                  onClick={(e) => {
                    e.stopPropagation();
                    void star(s);
                  }}
                >
                  {s.pinned || s.name ? "★" : "☆"}
                </button>
                {renaming === s.id ? (
                  <input
                    className="md-hist-rename"
                    autoFocus
                    defaultValue={s.name ?? ""}
                    maxLength={80}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => void rename(s.id, e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") void rename(s.id, (e.target as HTMLInputElement).value);
                      else if (e.key === "Escape") setRenaming(null);
                    }}
                  />
                ) : (
                  <span className="md-hist-label" onDoubleClick={() => setRenaming(s.id)}>
                    {label(s)}
                    {s.name && <small className="md-hist-when">{describeSnapshotTime(s.time, now)}</small>}
                  </span>
                )}
                <span className="md-hist-size">{kb(s.size)}</span>
                <button
                  type="button"
                  className="md-hist-edit"
                  title="Name this version"
                  aria-label="Name this version"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenaming(s.id);
                  }}
                >
                  ✎
                </button>
              </div>
            ))}
          </div>
          <div className="md-hist-side">
            <div className="md-hist-preview">
              {preview?.url && <img src={preview.url} alt="Preview of the selected version" />}
              {preview?.empty && <span>This version is empty.</span>}
              {preview?.error && <span>Could not read this version: {preview.error}</span>}
              {!preview && selected && <span>Rendering…</span>}
            </div>
            {chrono.length > 1 && (
              <div className="md-hist-scrubber">
                <button type="button" className="md-hist-play" onClick={() => (playing ? setPlaying(false) : (scrubIndex >= chrono.length - 1 && setSelected(chrono[0].id), setPlaying(true)))} aria-label={playing ? "Pause" : "Play"}>
                  {playing ? "❚❚" : "▶"}
                </button>
                <input
                  type="range"
                  className="md-hist-scrub"
                  min={0}
                  max={chrono.length - 1}
                  step={1}
                  value={Math.max(0, scrubIndex)}
                  aria-label="Scrub through versions"
                  onChange={(e) => setSelected(chrono[Number(e.target.value)].id)}
                />
                <label className="md-hist-changes">
                  <input type="checkbox" checked={showChanges} onChange={(e) => setShowChanges(e.target.checked)} /> Show changes
                </label>
              </div>
            )}
            <div className="md-hist-compare-row">
              <label>
                Compare with{" "}
                <select className="md-hist-compare" value={compareWith} onChange={(e) => setCompareWith(e.target.value)}>
                  <option value="">nothing</option>
                  <option value={CURRENT}>the current drawing</option>
                  {list?.filter((s) => s.id !== selected).map((s) => (
                    <option key={s.id} value={s.id}>
                      {label(s)}
                    </option>
                  ))}
                </select>
              </label>
              {diff && <span className="md-hist-summary">{diffSummary(diff.d)}</span>}
            </div>
            {diff && compareWith && (
              <div className="md-hist-diff" role="list">
                {[...diff.d.added.map((id) => ({ id, kind: "added" as const, what: "" })), ...diff.d.changed.map((c) => ({ id: c.id, kind: "changed" as const, what: c.what.join(", ") })), ...diff.d.removed.map((id) => ({ id, kind: "removed" as const, what: "" }))].map((r) => (
                  <div key={`${r.kind}-${r.id}`} className={`md-hist-diff-row ${r.kind}`} role="listitem" data-diff={r.kind} data-id={r.id}>
                    <span className="md-hist-badge">{r.kind}</span>
                    <span className="md-hist-diff-name">{elementName(r.id, r.kind === "removed" ? diff.older : diff.newer)}</span>
                    {r.what && <small>{r.what}</small>}
                    {restoreFrom && r.kind !== "added" && (
                      <button
                        type="button"
                        className="md-hist-restore-el"
                        title="Put this element back as it was in the older version (one undo step)"
                        onClick={() => {
                          const n = restoreElement(api, restoreFrom, r.id);
                          onDone(n ? `Restored "${elementName(r.id, restoreFrom)}". Undo to go back.` : "That element is not in the older version", !n);
                          setCompareWith("");
                          setTimeout(() => setCompareWith(CURRENT), 0);
                        }}
                      >
                        Restore
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="md-modal-actions">
          <button onClick={onClose}>Close</button>
          <button className="primary md-hist-restore" disabled={!selected || busy || !preview?.url} onClick={() => void restore()}>
            {busy ? "Restoring…" : "Restore this version"}
          </button>
        </div>
      </div>
    </div>
  );
}
