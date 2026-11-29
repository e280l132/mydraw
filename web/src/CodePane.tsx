// Diagram-as-code pane (⌥⌘E, View menu, palette; plan-upgrades item 14), docked right like the lint
// panel. It shows a built diagram as YAML (the import_diagram spec, exact ids) or a Mermaid flowchart.
// Typing rebuilds the diagram 600 ms after you stop (set_diagram_code: what is still there keeps its
// place; one undo step per settle); a parse error shows with its line and leaves the canvas alone. Hand
// edits on the canvas are read back into the code while you are not typing (shared/specFromScene.ts).
// The line of the selected node is marked; putting the caret on a node's line selects it.
// Without a diagram: "Make diagram from selection" turns loose shapes into one, in place.
import { useEffect, useRef, useState } from "react";
import type { CodeEditor } from "./codeEditor";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { normalizeSpec, type DiagramSpec } from "../../shared/diagram";
import { yamlToSpec } from "../../shared/importers";
import { parseMermaidFlowchart } from "../../shared/mermaid";
import { specFromScene } from "../../shared/specFromScene";
import { specToMermaid, specToYaml } from "../../shared/specWriter";
import { extractGraph, type SceneEl } from "../../shared/sceneGraph";
import { diagramsIn } from "./agent/diagram";

interface Props {
  api: ExcalidrawImperativeAPI;
  tabId: string;
  onClose(): void;
  onToast(text: string, error?: boolean): void;
}

type Format = "yaml" | "mermaid";

const clean = (msg: string) => msg.replace(/^Error invoking remote method '[^']*': (Error: )?/, "");

/** The diagram the selection belongs to, else `keep` when it still exists, else the only one. */
function pickDiagram(api: ExcalidrawImperativeAPI, keep: string | null): string | null {
  const all = diagramsIn(api.getSceneElements() as never);
  const sel = api.getAppState().selectedElementIds;
  for (const [id, d] of all) if (d.spec && d.elements.some((e) => sel[e.id])) return id;
  if (keep && all.get(keep)?.spec) return keep;
  const withSpec = [...all].filter(([, d]) => d.spec);
  return withSpec.length === 1 ? withSpec[0][0] : null;
}

function codeOf(api: ExcalidrawImperativeAPI, id: string, format: Format): { code: string; spec: DiagramSpec } | null {
  const d = diagramsIn(api.getSceneElements() as never).get(id);
  if (!d?.spec) return null;
  const spec = specFromScene(api.getSceneElements() as unknown as SceneEl[], d.spec, id);
  return { code: format === "mermaid" ? specToMermaid(spec) : specToYaml(spec), spec };
}

/** Parse locally (fast feedback); returns an error with a line number when it can. */
function check(code: string, format: Format): { line: number | null; message: string } | null {
  try {
    const raw = format === "mermaid" ? (parseMermaidFlowchart(code) as unknown) : yamlToSpec(code, { exactIds: true }).spec;
    normalizeSpec(raw);
    return null;
  } catch (e) {
    const message = (e as Error).message;
    const at = /line (\d+)/i.exec(message);
    let line = at ? Number(at[1]) : null;
    if (line === null) {
      // normalizeSpec names ids: point at the first line that mentions one.
      const id = /"([^"]+)"/.exec(message)?.[1];
      if (id) {
        const i = code.split("\n").findIndex((l) => l.includes(id));
        if (i >= 0) line = i + 1;
      }
    }
    return { line, message };
  }
}

/** The node id a code line is about (YAML: a key under nodes; Mermaid: the first id on the line). */
function nodeOnLine(lines: string[], i: number, format: Format, ids: Set<string>): string | null {
  const l = lines[i] ?? "";
  if (format === "yaml") {
    const m = /^ {2}("?)([^":\s][^":]*|[^"]+)\1:/.exec(l);
    if (m && ids.has(m[2])) return m[2];
    return [...ids].find((id) => new RegExp(`(^|[\\s{,"'])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([\\s:,}"']|$)`).test(l)) ?? null;
  }
  const m = /^\s*([A-Za-z0-9_]+)/.exec(l);
  return m && ids.has(m[1]) ? m[1] : null;
}

export function CodePane({ api, tabId, onClose, onToast }: Props) {
  const [format, setFormat] = useState<Format>(() => (localStorage.getItem("mydraw.codeFormat") === "mermaid" ? "mermaid" : "yaml"));
  const [diagram, setDiagram] = useState<string | null>(() => pickDiagram(api, null));
  const [code, setCode] = useState("");
  const [error, setError] = useState<{ line: number | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [selLine, setSelLine] = useState<number | null>(null);
  const dirty = useRef(false);
  const timer = useRef(0);
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<CodeEditor | null>(null);
  const nodeIds = useRef(new Set<string>());
  // The editor is created once; its callbacks reach the current render through these.
  const onTypeRef = useRef<(text: string) => void>(() => undefined);
  const onCaretRef = useRef<() => void>(() => undefined);
  const latest = useRef({ code: "", format: "yaml" as Format });
  latest.current = { code, format };

  // CodeMirror (own chunk, loaded when the pane first opens).
  useEffect(() => {
    let live = true;
    void import("./codeEditor").then(({ createCodeEditor }) => {
      if (!live || !host.current) return;
      // The chunk may arrive after the first code: start from what the pane shows now.
      editor.current = createCodeEditor(host.current, {
        text: latest.current.code,
        lang: latest.current.format,
        onChange: (t) => onTypeRef.current(t),
        onCaret: () => onCaretRef.current(),
      });
    });
    return () => {
      live = false;
      editor.current?.destroy();
      editor.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => editor.current?.setText(code), [code]);
  useEffect(() => editor.current?.setLanguage(format), [format]);
  useEffect(() => editor.current?.mark(selLine === null ? null : selLine + 1, error?.line ?? null), [selLine, error]);

  // Canvas -> code, and which diagram, while the user is not typing.
  useEffect(() => {
    let last = "";
    const tick = () => {
      const id = pickDiagram(api, diagram);
      if (id !== diagram && !dirty.current) setDiagram(id);
      if (!id) return;
      const c = codeOf(api, id, format);
      if (!c) return;
      nodeIds.current = new Set(format === "mermaid" ? [] : c.spec.nodes.map((n) => n.id));
      if (!dirty.current && c.code !== last) {
        last = c.code;
        setCode(c.code);
        setError(null);
      }
      // The selected node's line.
      const sel = api.getAppState().selectedElementIds;
      const ls = c.code.split("\n");
      let at: number | null = null;
      if (format === "yaml") {
        const picked = c.spec.nodes.find((n) => sel[n.id]);
        if (picked) {
          const i = ls.findIndex((l) => new RegExp(`^ {2}"?${picked.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"?:`).test(l));
          if (i >= 0) at = i;
        }
      }
      setSelLine(at);
    };
    tick();
    const iv = window.setInterval(tick, 500);
    return () => window.clearInterval(iv);
  }, [api, diagram, format]);

  const apply = async (text: string, relayout = false) => {
    const err = check(text, format);
    setError(err);
    if (err) return;
    setBusy(true);
    try {
      const r = await window.mydraw.setDiagramCode({ code: text, format, drawing: tabId, ...(diagram ? { diagram } : {}), ...(relayout ? { relayout: true } : {}) });
      if (typeof r.diagram === "string") setDiagram(r.diagram);
      dirty.current = false;
    } catch (e) {
      setError({ line: null, message: clean((e as Error).message) });
    } finally {
      setBusy(false);
    }
  };

  const onType = (text: string) => {
    setCode(text);
    dirty.current = true;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void apply(text), 600);
  };

  const caretSelect = () => {
    const ed = editor.current;
    if (!ed || !diagram) return;
    const id = nodeOnLine(ed.text().split("\n"), ed.caretLine() - 1, format, nodeIds.current);
    if (!id) return;
    api.updateScene({ appState: { selectedElementIds: { [id]: true } } as Partial<AppState> as AppState, captureUpdate: CaptureUpdateAction.NEVER });
  };

  onTypeRef.current = (t: string) => {
    if (diagram) onType(t);
    else {
      setCode(t);
      dirty.current = true;
    }
  };
  onCaretRef.current = caretSelect;

  const fromSelection = async () => {
    const sel = api.getAppState().selectedElementIds;
    const all = api.getSceneElements() as unknown as SceneEl[];
    const g = extractGraph(all.filter((e) => sel[e.id] || (e.containerId && sel[e.containerId]) || (e.type === "arrow" && sel[e.startBinding?.elementId ?? ""] && sel[e.endBinding?.elementId ?? ""])));
    if (!g.nodes.length) return onToast("Select the shapes (and arrows) to turn into a diagram", true);
    const raw = {
      nodes: g.nodes.map((n) => ({ id: n.id, label: n.label || n.id, ...(n.shape !== "rectangle" ? { shape: n.shape } : {}) })),
      edges: g.edges.map((e) => ({ from: e.from, to: e.to, ...(e.label ? { label: e.label } : {}) })),
    };
    const text = specToYaml(normalizeSpec(raw));
    setBusy(true);
    try {
      const r = await window.mydraw.setDiagramCode({ code: text, format: "yaml", drawing: tabId, adopt: g.nodes.map((n) => n.id) });
      if (typeof r.diagram === "string") setDiagram(r.diagram);
      setFormat("yaml");
      onToast(`Made a diagram of ${g.nodes.length} shape${g.nodes.length === 1 ? "" : "s"}: edit it as code`);
    } catch (e) {
      onToast(clean((e as Error).message), true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="md-code" data-format={format} data-diagram={diagram ?? ""} aria-label="Diagram as code">
      <div className="md-code-bar">
        <strong>Code</strong>
        <div className="md-seg md-code-format" role="tablist">
          {(["yaml", "mermaid"] as Format[]).map((f) => (
            <button
              key={f}
              role="tab"
              data-format={f}
              aria-selected={format === f}
              className={format === f ? "on" : ""}
              onClick={() => {
                localStorage.setItem("mydraw.codeFormat", f);
                dirty.current = false;
                setFormat(f);
              }}
            >
              {f === "yaml" ? "YAML" : "Mermaid"}
            </button>
          ))}
        </div>
        <span style={{ flex: 1 }} />
        {diagram && (
          <button type="button" className="md-code-relayout" disabled={busy} title="Lay the whole diagram out again" onClick={() => void apply(code, true)}>
            Re-layout
          </button>
        )}
        <button type="button" className="md-code-close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      {!diagram && (
        <div className="md-code-empty">
          <p>No diagram selected. Select a diagram built with Import, Templates or Claude, write one below and press Build, or turn the selected shapes into one.</p>
          <button type="button" className="md-code-adopt" disabled={busy} onClick={() => void fromSelection()}>
            Make diagram from selection
          </button>
        </div>
      )}
      <div className="md-code-editor">
        <div className="md-code-text" ref={host} onKeyDown={(e) => e.stopPropagation()} data-placeholder={format === "yaml" ? "nodes:\n  web: Web server\nedges:\n  - web -> db: SQL" : "flowchart LR\n  web[Web] --> db[(Database)]"} />
      </div>
      {error && (
        <div className="md-code-error" role="alert">
          {error.line ? `Line ${error.line}: ` : ""}
          {error.message}
        </div>
      )}
      {!diagram && (
        <div className="md-modal-actions">
          <button type="button" className="primary md-code-build" disabled={!code.trim() || busy} onClick={() => void apply(code)}>
            Build
          </button>
        </div>
      )}
    </aside>
  );
}
