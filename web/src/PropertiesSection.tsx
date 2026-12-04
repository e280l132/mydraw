// Properties section (hostname, IP, VLAN, role, owner, URL, notes) shown in Excalidraw's properties
// panel next to the Colors & styles section, for one selected shape or icon node. Values live in the
// element's customData (shared/properties.ts) and feed the inventory table, CSV and `get_inventory`.
// Note: Excalidraw's undo does not track customData, so property edits are not undoable.
import { normalizeTags, tagsOf } from "../../shared/layers";
import { setTags } from "./layerOps";
import { placeholderKeys } from "../../shared/placeholders";
import { badgesOf, BADGE_POSITIONS, type BadgeKind, type BadgePosition } from "../../shared/badges";
import { setBadges } from "./badgeOps";
import { linkedKeys } from "./dataLinkSync";
import { useEffect, useMemo, useRef, useState } from "react";
import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { applyProperties, PROPERTY_FIELDS, readProperties, type PropertyKey } from "../../shared/properties";
import { applyUpdates, typedText, type El } from "./agent/sceneOps";
import { endLabelsOf } from "../../shared/endLabels";
import { commitElements, linkOwners } from "./uiActions";
import { pinStateOf, pinUnits, setPinnedUnits } from "./pinOps";
import { PinIcon } from "./PinMarks";
import { instanceInfo, instancesOfIds, selectedIds } from "./componentOps";
import { mainKey, instanceRef, type CompEl } from "../../shared/components";
import { ACTION_KIND_LABELS, ACTION_KINDS, actionOf, linkProblem, type ActionKind, type ActionMode, type ClickAction } from "../../shared/actions";
import { actionTargets, resolveActionTarget, setActions } from "./actionOps";

interface Props {
  api: ExcalidrawImperativeAPI | undefined;
  /** Bumped by App when the selection or a selected element changes (any edit, also from MCP). */
  tick: number;
}

const NODE_TYPES = new Set(["rectangle", "ellipse", "diamond"]);
const COLLAPSED_KEY = "mydraw.propertiesCollapsed";

/** The one element whose properties the panel shows: a single selected shape or icon node. */
export function propertyTarget(api: ExcalidrawImperativeAPI): El | null {
  const owners = linkOwners(api);
  let only = owners.length === 1 ? owners[0] : null;
  // One component instance selected (item 19): its main member.
  if (!only && owners.length > 1) {
    const insts = instancesOfIds(api, selectedIds(api));
    const info = insts.length === 1 ? instanceInfo(api, insts[0].members[0].id) : null;
    if (info?.def && insts[0].members.length >= selectedIds(api).length) {
      const key = mainKey(info.def);
      only = (insts[0].members.find((m) => instanceRef(m as CompEl)?.key === key) as unknown as El | undefined) ?? null;
    }
  }
  if (!only || only.customData?.mydrawZone || only.customData?.mydrawLegend) return null;
  return NODE_TYPES.has(only.type) ? only : null;
}

export function PropertiesSection({ api, tick }: Props) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const target = useMemo(() => (api ? propertyTarget(api) : null), [api, tick]);
  const stored = useMemo(() => readProperties(target?.customData), [target]);
  // Pinned (shared/pin.ts): the node's unit (its group) carries the flag.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pinned = useMemo(() => !!api && !!target && pinStateOf(pinUnits([target.id], api.getSceneElements() as El[])) === "pinned", [api, target, tick]);
  const [draft, setDraft] = useState<Record<PropertyKey, string>>(stored);
  const cancelled = useRef(false);
  // A new shape resets every field. The same shape changed elsewhere (MCP, inventory table, undo)
  // updates only the fields whose stored value changed, so text being typed in another field stays.
  const shown = useRef<{ id: string | undefined; stored: Record<PropertyKey, string> }>({ id: target?.id, stored });
  useEffect(() => {
    const prev = shown.current;
    shown.current = { id: target?.id, stored };
    if (prev.id !== target?.id) return setDraft(stored);
    const changed = PROPERTY_FIELDS.filter((f) => stored[f.key] !== prev.stored[f.key]).map((f) => f.key);
    if (changed.length) setDraft((d) => ({ ...d, ...Object.fromEntries(changed.map((k) => [k, stored[k]])) }));
  }, [stored, target?.id]);
  // Collapsed state is a UI preference: kept across restarts. Collapsed until first opened: most
  // shapes carry no inventory data, and the fields are long.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) !== "0");
  const toggle = () =>
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSED_KEY, c ? "0" : "1");
      return !c;
    });

  if (!api) return null;
  if (!target) {
    // One arrow or line selected: its start / middle / end labels (item 25).
    const arrow = selectedArrow(api);
    return arrow ? <ArrowLabels key={arrow.id} api={api} arrow={arrow} tick={tick} /> : null;
  }
  const setCount = PROPERTY_FIELDS.filter((f) => stored[f.key]).length;
  // Label placeholders (shared/placeholders.ts): which properties the label shows.
  const labelEl = (api.getSceneElements() as El[]).find((e) => e.type === "text" && (e as El & { containerId?: string | null }).containerId === target.id);
  const labelTemplate = labelEl?.customData?.mydrawTemplate;
  const inLabel = typeof labelTemplate === "string" ? placeholderKeys(labelTemplate) : [];
  // Live data (item 12): properties a data source sets are read-only here.
  const linked = linkedKeys(target);
  // Components (item 19): "Instance of Server (v3)".
  const inst = instanceInfo(api, target.id);

  const commit = (key: PropertyKey) => {
    // Escape blurs the field, which lands here with the typed text still in `draft`: skip it then.
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const text = draft[key].trim();
    if (text === stored[key]) return;
    // Re-read the element: it may have changed since the panel rendered.
    const live = api.getSceneElements().find((e) => e.id === target.id);
    if (!live) return;
    commitElements(api, [newElementWith(live, { customData: applyProperties(live.customData, { [key]: text }) } as never)]);
  };

  return (
    <fieldset className={`md-style md-props${collapsed ? " md-collapsed" : ""}`} data-md-section="properties" onMouseDown={(e) => e.stopPropagation()}>
      <legend onClick={toggle}>
        <span className="md-legend-text">Properties</span>
        {collapsed && setCount > 0 && <span className="md-props-count">{setCount} set</span>}
        {pinned && (
          <span className="md-props-pinned" title="Pinned: Tidy, Auto layout, align, snap and Claude keep it in place">
            <PinIcon size={11} /> Pinned
          </span>
        )}
        <button
          type="button"
          className="md-collapse-btn"
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Show properties" : "Hide properties"}
          title={collapsed ? "Show properties" : "Hide properties"}
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
        >
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
            <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </legend>
      {inst && (
        <div className="md-props-instance" data-component={inst.ref.component} title="Double-click the instance to edit the component (every instance follows); right-click → Component for Detach / Select all instances">
          {inst.def ? `Instance of ${inst.def.name} (v${inst.def.version})` : "Instance of a component not in this drawing"}
        </div>
      )}
      {!collapsed && pinned && (
        <div className="md-props-pin">
          <span>Layout, tidy, align and snap keep it in place.</span>
          <button type="button" className="md-props-unpin" onClick={() => setPinnedUnits(api, pinUnits([target.id], api.getSceneElements() as El[]), false)}>
            Unpin
          </button>
        </div>
      )}
      {!collapsed && <BadgeRow api={api} target={target} />}
      {!collapsed && <TagRow api={api} target={target} />}
      {!collapsed && <ActionRow key={target.id} api={api} target={target} />}
      {!collapsed && inLabel.length > 0 && (
        <div className="md-props-inlabel" title="The label shows these values and updates when they change">
          Used in label: {inLabel.map((k) => PROPERTY_FIELDS.find((f) => f.key === k)?.label ?? k).join(", ")}
        </div>
      )}
      {!collapsed && PROPERTY_FIELDS.map((f) => {
        const multiline = "multiline" in f && f.multiline;
        const from = linked.get(f.key);
        const common = {
          className: `md-props-input${from ? " linked" : ""}`,
          "data-prop": f.key,
          readOnly: !!from,
          title: from ? `${f.label} from ${from} (live data)` : undefined,
          value: draft[f.key] ?? "",
          "aria-label": f.label,
          placeholder: f.label,
          onChange: (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [f.key]: e.target.value })),
          onBlur: () => commit(f.key),
          onKeyDown: (e: React.KeyboardEvent) => {
            e.stopPropagation(); // typing must not trigger Excalidraw shortcuts
            if (e.key === "Enter" && !(multiline && e.shiftKey)) {
              e.preventDefault();
              (e.target as HTMLElement).blur();
            } else if (e.key === "Escape") {
              cancelled.current = true;
              setDraft((d) => ({ ...d, [f.key]: stored[f.key] }));
              (e.target as HTMLElement).blur();
            }
          },
        };
        return multiline ? <textarea key={f.key} rows={2} {...common} /> : <input key={f.key} type="text" spellCheck={false} {...common} />;
      })}
    </fieldset>
  );
}

/**
 * On click (item 32): what a click on the shape does in presentation mode and the HTML export
 * (⌘-click in the editor): go to a page, show / hide a layer, switch a rule set, play a flow, open a link.
 */
function ActionRow({ api, target }: { api: ExcalidrawImperativeAPI; target: El }) {
  const action = actionOf(target.customData);
  const targets = actionTargets(api);
  const [kind, setKind] = useState<ActionKind | "">(action?.kind ?? "");
  const [link, setLink] = useState(action?.kind === "link" ? action.target : "");
  const list = kind === "page" ? targets.pages : kind === "layer" ? targets.layers : kind === "rules" ? targets.rules : kind === "flow" ? targets.flows : [];
  const current = action && action.kind === kind ? resolveActionTarget(api, action, targets) : null;
  const save = (a: ClickAction | null) => setActions(api, [target.id], a);
  const pickKind = (k: ActionKind | "") => {
    setKind(k);
    if (!k) return save(null);
    if (k === "link") return;
    const first = (k === "page" ? targets.pages : k === "layer" ? targets.layers : k === "rules" ? targets.rules : targets.flows)[0];
    if (first) save({ kind: k, target: first.id, ...(k === "layer" || k === "rules" ? { mode: "toggle" as const } : {}) });
  };
  const commitLink = () => {
    const t = link.trim();
    if (!t) return;
    if (linkProblem(t)) return;
    save({ kind: "link", target: t });
  };
  const none: Record<ActionKind, string> = { page: "no frames yet", layer: "no layers yet", rules: "no rule sets yet", flow: "no flows yet", link: "" };
  return (
    <div className="md-props-badges md-props-action" data-action={action?.kind ?? ""} title="What a click on this shape does in presentation mode and in the HTML export (⌘-click here)">
      <span className="md-props-badges-title">On click</span>
      <select className="md-props-action-kind" aria-label="On click" value={kind} onChange={(e) => pickKind(e.target.value as ActionKind | "")}>
        <option value="">nothing</option>
        {ACTION_KINDS.map((k) => (
          <option key={k} value={k}>
            {ACTION_KIND_LABELS[k]}
          </option>
        ))}
      </select>
      {kind && kind !== "link" && (
        list.length ? (
          <select className="md-props-action-target" aria-label="Target" value={current?.id ?? ""} onChange={(e) => save({ kind, target: e.target.value, ...(kind === "layer" || kind === "rules" ? { mode: action?.mode ?? "toggle" } : {}) })}>
            {!current && <option value="">choose…</option>}
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="md-props-action-none">{none[kind]}</span>
        )
      )}
      {(kind === "layer" || kind === "rules") && current && action && (
        <select className="md-props-action-mode" aria-label="Show, hide or toggle" value={action.mode ?? "toggle"} onChange={(e) => save({ ...action, mode: e.target.value as ActionMode })}>
          <option value="toggle">toggle</option>
          <option value="show">{kind === "rules" ? "turn on" : "show"}</option>
          <option value="hide">{kind === "rules" ? "turn off" : "hide"}</option>
        </select>
      )}
      {kind === "link" && (
        <input
          className={`md-props-action-link${link.trim() && linkProblem(link) ? " bad" : ""}`}
          value={link}
          placeholder="https://… or other.excalidraw"
          aria-label="Link"
          spellCheck={false}
          title={link.trim() ? (linkProblem(link) ?? "") : ""}
          onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              commitLink();
            }
          }}
          onBlur={commitLink}
        />
      )}
    </div>
  );
}

/** Data badges (shared/badges.ts) of the node: chips with ×, and a small adder. */
/** Tags (item 22): chips with ×, type and Enter (or comma) to add. The Layers panel filters by them. */
function TagRow({ api, target }: { api: ExcalidrawImperativeAPI; target: El }) {
  const tags = tagsOf(target);
  const [draft, setDraft] = useState("");
  const add = () => {
    const t = normalizeTags(draft);
    if (t.length) setTags(api, [target.id], t, "add");
    setDraft("");
  };
  return (
    <div className="md-props-badges md-props-tags">
      <span className="md-props-badges-title">Tags</span>
      {tags.map((t) => (
        <span key={t} className="md-tag-chip md-props-tag" data-tag={t}>
          {t}
          <button type="button" className="md-props-tag-x" aria-label={`Remove tag ${t}`} onClick={() => setTags(api, [target.id], [t], "remove")}>
            ×
          </button>
        </span>
      ))}
      <input
        className="md-props-tag-input"
        value={draft}
        placeholder="add tag"
        aria-label="Add a tag"
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
      />
    </div>
  );
}

function BadgeRow({ api, target }: { api: ExcalidrawImperativeAPI; target: El }) {
  const own = badgesOf(target.customData);
  const ruled = Array.isArray(target.customData?.mydrawRuleBadges) ? (target.customData.mydrawRuleBadges as unknown[]).length : 0;
  const [kind, setKind] = useState<BadgeKind>("dot");
  const [key, setKey] = useState("status");
  const [position, setPosition] = useState<BadgePosition | "">("");
  return (
    <div className="md-props-badges">
      <span className="md-props-badges-title">Badges</span>
      {own.map((b, i) => (
        <span key={i} className="md-props-badge" data-badge-kind={b.kind}>
          {b.kind}: {b.key ?? b.value ?? b.stencil ?? b.icon}
          {b.position ? ` · ${b.position}` : ""}
          <button type="button" aria-label="Remove badge" onClick={() => setBadges(api, target.id, own.filter((_, j) => j !== i))}>
            ×
          </button>
        </span>
      ))}
      {ruled > 0 && <span className="md-props-badge ruled" title="Added by conditional formatting rules">+{ruled} from rules</span>}
      <select className="md-props-badge-kind" value={kind} onChange={(e) => setKind(e.target.value as BadgeKind)} aria-label="Badge kind">
        <option value="dot">dot</option>
        <option value="text">pill</option>
        <option value="progress">bar</option>
        <option value="icon">icon</option>
      </select>
      <input className="md-props-badge-key" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder={kind === "icon" ? "icon search" : "property"} aria-label={kind === "icon" ? "Badge icon (stencil search)" : "Badge property"} spellCheck={false} />
      <select className="md-props-badge-pos" value={position} onChange={(e) => setPosition(e.target.value as BadgePosition | "")} aria-label="Badge position">
        <option value="">default place</option>
        {BADGE_POSITIONS.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="md-props-badge-add"
        disabled={!key.trim()}
        onClick={() => {
          const pos = position ? { position } : {};
          setBadges(api, target.id, [...own, kind === "icon" ? { kind, stencil: key.trim(), icon: "★", ...pos } : { kind, key: key.trim(), ...pos }]);
        }}
      >
        +
      </button>
    </div>
  );
}

/** The one selected arrow or line (its own label may be selected with it), else null. */
export function selectedArrow(api: ExcalidrawImperativeAPI): El | null {
  const sel = api.getAppState().selectedElementIds;
  const els = (api.getSceneElements() as El[]).filter((e) => sel[e.id] && !e.isDeleted);
  const main = els.filter((e) => !(e.type === "text" && (e as El & { containerId?: string | null }).containerId && sel[(e as El & { containerId: string }).containerId]));
  return main.length === 1 && (main[0].type === "arrow" || main[0].type === "line") ? main[0] : null;
}

type ArrowLabelKey = "startLabel" | "label" | "endLabel";
const ARROW_LABEL_FIELDS: { key: ArrowLabelKey; label: string; hint: string }[] = [
  { key: "startLabel", label: "Start label", hint: "Beside the start, e.g. eth0" },
  { key: "label", label: "Middle label", hint: "On the arrow" },
  { key: "endLabel", label: "End label", hint: "Beside the end, e.g. port 12" },
];

/** Start / Middle / End label fields for one selected arrow (labels at both ends, item 25). */
function ArrowLabels({ api, arrow, tick }: { api: ExcalidrawImperativeAPI; arrow: El; tick: number }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stored = useMemo(() => {
    const els = api.getSceneElements() as El[];
    const ends = endLabelsOf(arrow.id, els as never);
    const mid = els.find((e) => e.type === "text" && (e as El & { containerId?: string | null }).containerId === arrow.id);
    return { startLabel: ends.start?.text ?? "", label: mid ? typedText(mid as never) : "", endLabel: ends.end?.text ?? "" } as Record<ArrowLabelKey, string>;
  }, [api, arrow.id, tick]);
  const [draft, setDraft] = useState(stored);
  useEffect(() => setDraft(stored), [stored]);
  const cancelled = useRef(false);
  const commit = (key: ArrowLabelKey) => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const text = draft[key].trim();
    if (text === stored[key]) return;
    const r = applyUpdates([{ id: arrow.id, [key]: text || null }], api.getSceneElementsIncludingDeleted() as El[], api.getAppState());
    commitElements(api, r.changed, r.added);
  };
  return (
    <fieldset className="md-style md-props md-arrow-labels" data-md-section="properties" onMouseDown={(e) => e.stopPropagation()}>
      <legend>
        <span className="md-legend-text">Arrow labels</span>
      </legend>
      {ARROW_LABEL_FIELDS.map((f) => (
        <input
          key={f.key}
          type="text"
          spellCheck={false}
          className="md-props-input md-arrow-label"
          data-arrow-label={f.key === "startLabel" ? "start" : f.key === "endLabel" ? "end" : "middle"}
          aria-label={f.label}
          placeholder={f.label}
          title={f.hint}
          value={draft[f.key]}
          onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
          onBlur={() => commit(f.key)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLElement).blur();
            } else if (e.key === "Escape") {
              cancelled.current = true;
              setDraft((d) => ({ ...d, [f.key]: stored[f.key] }));
              (e.target as HTMLElement).blur();
            }
          }}
        />
      ))}
    </fieldset>
  );
}
