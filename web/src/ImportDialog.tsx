// Import a diagram from text (⌥⌘U): paste CSV, YAML or Mermaid, or pick a file. The text is
// laid out and built like `build_diagram` (see shared/importers.ts), as one undo step.
import { useState } from "react";
import type { ImportSummary } from "../../shared/types";

type Format = "csv" | "yaml" | "mermaid" | "d2" | "structurizr";

const EXAMPLES: Record<Format, { label: string; hint: string; sample: string }> = {
  csv: {
    label: "CSV",
    hint: "One row per device. Columns: name, type (icon search text), zone (\"Prod / DMZ\" nests), connects_to (names separated by ;), and any other column as a property (ip, hostname, vlan, role, owner, url, notes). Or a list of connections with from, to, label columns.",
    sample: "name,type,zone,ip,connects_to\nfirewall,Firewall,Edge,10.0.0.1,core\ncore,Switch,Prod,10.0.1.1,web-1;web-2\nweb-1,Server,Prod,10.0.1.10,\nweb-2,Server,Prod,10.0.1.11,",
  },
  yaml: {
    label: "YAML",
    hint: "The build_diagram spec as YAML. Nodes can be a list or a map; an edge can be written \"web -> db: SQL\" (also <-> and --). Options: direction (right/down), zones, per-node icon, zone, data.",
    sample: "direction: right\nzones:\n  prod: Production\nnodes:\n  users: Users\n  lb: { label: Load balancer, icon: load balancer, zone: prod }\n  web: { label: Web server, zone: prod, data: { ip: 10.0.0.5 } }\n  db: Database\nedges:\n  - users -> lb: HTTPS\n  - lb -> web\n  - web -> db: SQL",
  },
  mermaid: {
    label: "Mermaid",
    hint: "Flowcharts (flowchart / graph, subgraphs become zones) get the same layout as the other formats; other Mermaid diagram types are converted by Mermaid itself.",
    sample: "flowchart LR\n  A[Users] --> B[Load balancer]\n  subgraph Prod\n    B --> C[Web]\n    C --> D[(Database)]\n  end",
  },
  d2: {
    label: "D2",
    hint: "A D2 subset: shapes (a: Label), connections (a -> b: label, chains), containers (net: Network { ... }) as zones, shape: and label: in blocks, direction. Styles and icons are skipped.",
    sample: "direction: right\nusers: Users { shape: person }\naws: AWS {\n  lb: Load balancer\n  web: Web\n  db: { shape: cylinder; label: Postgres }\n  lb -> web -> db: SQL\n}\nusers -> aws.lb: HTTPS",
  },
  structurizr: {
    label: "Structurizr",
    hint: "The model of a Structurizr DSL workspace: people, software systems (with containers as zones), containers and relationships. Views are not read.",
    sample: 'workspace {\n  model {\n    u = person "Customer"\n    shop = softwareSystem "Shop" {\n      web = container "Web app" "" "React"\n      db = container "Database" "" "PostgreSQL" "Database"\n      web -> db "Reads"\n    }\n    u -> web "Uses"\n  }\n}',
  },
};

interface Props {
  /** Open on the Infrastructure tab. */
  initialTab?: "infra";
  onClose(): void;
  onDone(message: string, error?: boolean): void;
  /** From image (item 17): pick a picture, put it in the drawing and have Claude rebuild it; `focus` = what matters. */
  onImage?(focus: string): void;
}

export function ImportDialog({ initialTab, onClose, onDone, onImage }: Props) {
  const [format, setFormat] = useState<Format | "infra" | "image">(initialTab ?? "csv");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ex = EXAMPLES[format === "infra" || format === "image" ? "csv" : format];

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (format === "infra" || format === "image") return;
      const r: ImportSummary = await window.mydraw.importDiagram({ format, text });
      const counts = [r.nodes !== undefined ? `${r.nodes} node${r.nodes === 1 ? "" : "s"}` : null, r.edges !== undefined ? `${r.edges} connection${r.edges === 1 ? "" : "s"}` : null].filter(Boolean).join(", ");
      onDone(`Imported ${counts || "the diagram"}${r.warnings.length ? `. ${r.warnings[0]}${r.warnings.length > 1 ? ` (+${r.warnings.length - 1} more)` : ""}` : ""}`, false);
      onClose();
    } catch (e) {
      // Electron wraps errors from main as "Error invoking remote method '...': Error: <message>".
      setError((e as Error).message.replace(/^Error invoking remote method '[^']*': (Error: )?/, ""));
      setBusy(false);
    }
  };

  const pick = async () => {
    try {
      const f = await window.mydraw.pickImportFile();
      if (!f) return;
      setText(f.text);
      if (f.format) setFormat(f.format);
      setError(null);
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']*': (Error: )?/, ""));
    }
  };

  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="md-modal md-import"
        role="dialog"
        aria-label="Import diagram"
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim() && !busy) void run();
        }}
      >
        <h2>Import diagram</h2>
        <div className="md-seg" role="tablist">
          {(Object.keys(EXAMPLES) as Format[]).map((f) => (
            <button key={f} role="tab" aria-selected={format === f} className={format === f ? "on" : ""} onClick={() => setFormat(f)}>
              {EXAMPLES[f].label}
            </button>
          ))}
          <button role="tab" data-tab="infra" aria-selected={format === "infra"} className={format === "infra" ? "on" : ""} onClick={() => setFormat("infra")}>
            Infrastructure
          </button>
          {onImage && (
            <button role="tab" data-tab="image" aria-selected={format === "image"} className={format === "image" ? "on" : ""} onClick={() => setFormat("image")}>
              From image
            </button>
          )}
        </div>
        {format === "image" && onImage ? <ImageImport onClose={onClose} onImage={onImage} /> : format === "infra" ? <InfraImport onClose={onClose} onDone={onDone} /> : <>
        <p className="md-import-hint">{ex.hint}</p>
        <textarea
          className="md-import-text"
          autoFocus
          spellCheck={false}
          placeholder={ex.sample}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {error && <div className="md-import-error">{error}</div>}
        <div className="md-modal-actions">
          <button onClick={pick}>Choose file…</button>
          <button onClick={() => setText(ex.sample)}>Insert example</button>
          <span style={{ flex: 1 }} />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!text.trim() || busy} onClick={() => void run()} title="⌘Enter">
            {busy ? "Importing…" : "Import"}
          </button>
        </div>
        </>}
      </div>
    </div>
  );
}

/** "From image" tab (item 17): Claude rebuilds a whiteboard photo, sketch or diagram screenshot. */
function ImageImport({ onClose, onImage }: { onClose(): void; onImage(focus: string): void }) {
  const [focus, setFocus] = useState("");
  const go = () => {
    onClose();
    onImage(focus.trim());
  };
  return (
    <>
      <p className="md-import-hint">
        Pick a whiteboard photo, a hand sketch or a screenshot of an old Visio / draw.io diagram. It is put into the drawing and Claude rebuilds it beside it as an editable diagram: nodes with their labels, icons from the stencil library, zones and arrows in about the same arrangement. Keep or delete the picture afterwards. Runs Claude Code with your Claude account (the Ask Claude box shows the steps).
      </p>
      <textarea
        className="md-import-text md-import-image-focus"
        rows={3}
        spellCheck={false}
        placeholder={'Optional: what matters, e.g. "use AWS icons" or "only the network part"'}
        value={focus}
        onChange={(e) => setFocus(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.stopPropagation();
            go();
          }
        }}
      />
      <div className="md-modal-actions">
        <span style={{ flex: 1 }} />
        <button onClick={onClose}>Cancel</button>
        <button className="primary md-import-image-pick" onClick={go} title="⌘Enter">
          Choose picture…
        </button>
      </div>
    </>
  );
}

const INFRA_SOURCES = [
  ["auto", "Detect from file"],
  ["compose", "docker-compose file"],
  ["docker", "Docker on this Mac"],
  ["portainer", "Portainer"],
  ["kubernetes", "Kubernetes (kubectl)"],
  ["terraform", "Terraform (show -json / state)"],
  ["proxmox", "Proxmox VE"],
] as const;

/** "Infrastructure" tab (item 13): a file, or a live source with its connection and filters. */
function InfraImport({ onClose, onDone }: Props) {
  const [source, setSource] = useState<string>("auto");
  const [file, setFile] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [insecure, setInsecure] = useState(false);
  const [context, setContext] = useState("");
  const [namespace, setNamespace] = useState("");
  const [onlyRunning, setOnlyRunning] = useState(false);
  const [liveStatus, setLiveStatus] = useState(false);
  const [exclude, setExclude] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const server = source === "portainer" || source === "proxmox";
  const live = server || source === "docker" || source === "kubernetes";
  const canRun = !busy && (file !== null || (live && (!server || url.trim() !== "")));
  const [preview, setPreview] = useState<string | null>(null);

  const request = (dryRun: boolean) => ({
    source,
    ...(file ? { path: file } : {}),
    ...(server ? { url: url.trim(), ...(token.trim() ? { token: token.trim() } : {}), insecure } : {}),
    ...(source === "kubernetes" && context.trim() ? { context: context.trim() } : {}),
    filters: { ...(onlyRunning ? { onlyRunning: true } : {}), ...(exclude.trim() ? { exclude: exclude.trim() } : {}), ...(namespace.trim() ? { namespace: namespace.trim() } : {}) },
    ...(dryRun ? { dryRun: true } : {}),
  });

  // Counts of what the import would give, nothing built (item 13: "preview counts").
  const showPreview = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await window.mydraw.importInfra(request(true));
      const removed = (r.removed as string[] | undefined)?.length ?? 0;
      const added = (r.added as string[] | undefined)?.length ?? 0;
      setPreview(`${r.nodes} containers or resources, ${r.zones} zones, ${r.edges} arrows${removed ? `; ${removed} would be greyed out` : ""}${added ? `; ${added} new` : ""}`);
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']*': (Error: )?/, ""));
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const filters: Record<string, unknown> = { ...(onlyRunning ? { onlyRunning: true } : {}), ...(exclude.trim() ? { exclude: exclude.trim() } : {}), ...(namespace.trim() ? { namespace: namespace.trim() } : {}) };
      const r = await window.mydraw.importInfra({
        source,
        ...(file ? { path: file } : {}),
        ...(server ? { url: url.trim(), ...(token.trim() ? { token: token.trim() } : {}), insecure } : {}),
        ...(source === "kubernetes" && context.trim() ? { context: context.trim() } : {}),
        filters,
        ...(liveStatus ? { liveStatus: true } : {}),
      });
      const w = (r.warnings as string[] | undefined) ?? [];
      onDone(`Imported ${r.nodes} node${r.nodes === 1 ? "" : "s"} in ${r.zones} zone${r.zones === 1 ? "" : "s"} from ${r.source}${w.length ? `. ${w[0]}` : ""}`);
      onClose();
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']*': (Error: )?/, ""));
      setBusy(false);
    }
  };

  return (
    <div className="md-infra">
      <p className="md-import-hint">Draw what is really running: containers, networks, workloads, VMs and cloud resources, with their IP, status, image and ports as properties. Import again later to update it: moved shapes keep their place, removed ones are greyed out. Tokens stay in your keychain, never in the drawing.</p>
      <div className="md-infra-row">
        <label>
          Source{" "}
          <select className="md-infra-source" value={source} onChange={(e) => setSource(e.target.value)}>
            {INFRA_SOURCES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="md-infra-file"
          onClick={async () => {
            const f = await window.mydraw.pickInfraFile();
            if (f) setFile(f);
          }}
        >
          {file ? file.split(/[\\/]/).pop() : "Choose file…"}
        </button>
        {file && (
          <button type="button" onClick={() => setFile(null)} aria-label="Forget file">
            ×
          </button>
        )}
      </div>
      {server && !file && (
        <div className="md-infra-row">
          <input className="md-infra-url" placeholder={source === "proxmox" ? "https://pve.lan:8006" : "https://portainer.lan:9443"} value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
          <input className="md-infra-token" type="password" placeholder={source === "proxmox" ? "USER@REALM!ID=SECRET (remembered)" : "API token (remembered)"} value={token} onChange={(e) => setToken(e.target.value)} />
          <label title="Accept a self-signed certificate for this server">
            <input type="checkbox" checked={insecure} onChange={(e) => setInsecure(e.target.checked)} /> self-signed
          </label>
        </div>
      )}
      {source === "kubernetes" && !file && (
        <div className="md-infra-row">
          <input placeholder="context (default: current)" value={context} onChange={(e) => setContext(e.target.value)} spellCheck={false} />
        </div>
      )}
      <div className="md-infra-row">
        {(source === "kubernetes" || source === "auto") && <input placeholder="namespace" value={namespace} onChange={(e) => setNamespace(e.target.value)} spellCheck={false} />}
        <input placeholder="leave out names containing…" value={exclude} onChange={(e) => setExclude(e.target.value)} spellCheck={false} />
        <label>
          <input type="checkbox" checked={onlyRunning} onChange={(e) => setOnlyRunning(e.target.checked)} /> only running
        </label>
        <label title="Read the source again every minute and update each node's status, IP… (no re-layout). Shows under Data sources.">
          <input type="checkbox" className="md-infra-live" checked={liveStatus} onChange={(e) => setLiveStatus(e.target.checked)} /> keep status live
        </label>
      </div>
      {preview && <div className="md-infra-preview">Preview: {preview}</div>}
      {error && <div className="md-import-error">{error}</div>}
      <div className="md-modal-actions">
        <span style={{ flex: 1 }} />
        <button onClick={onClose}>Cancel</button>
        <button className="md-infra-preview-btn" disabled={!canRun} onClick={() => void showPreview()}>
          Preview
        </button>
        <button className="primary md-infra-run" disabled={!canRun} onClick={() => void run()}>
          {busy ? "Importing…" : "Import"}
        </button>
      </div>
    </div>
  );
}
