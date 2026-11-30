// Conditional formatting… (Diagram menu, palette; plan-upgrades item 10): the drawing's rules, edited
// live: each change is applied at once (App re-applies on RULES_EVENT). Rules: shared/rules.ts.
import { useEffect, useMemo, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { normalizeRuleStyle, RULE_OPS, RULE_STYLE_FIELDS, type Condition, type Rule, type RuleOp } from "../../shared/rules";
import { BUILTIN_PRESETS } from "../../shared/styles";
import { PROPERTY_FIELDS } from "../../shared/properties";
import type { BadgeKind } from "../../shared/badges";
import { getRules, RULES_EVENT, setRules } from "./drawingMeta";
import { matchCount, propertyKeysIn } from "./rulesSync";

interface Props {
  api: ExcalidrawImperativeAPI;
  onClose(): void;
}

const OP_LABELS: Record<RuleOp, string> = { "=": "is", "!=": "is not", ">": ">", "<": "<", ">=": "≥", "<=": "≤", contains: "contains", empty: "is empty", notEmpty: "is set" };
const newId = () => `rule-${Math.random().toString(36).slice(2, 8)}`;

export function RulesDialog({ api, onClose }: Props) {
  const [rules, setList] = useState<Rule[]>(() => getRules(api));
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((n) => n + 1);
    window.addEventListener(RULES_EVENT, on);
    const iv = window.setInterval(on, 1000); // match counts follow property changes
    return () => {
      window.removeEventListener(RULES_EVENT, on);
      window.clearInterval(iv);
    };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const scene = useMemo(() => api.getSceneElements(), [api, tick]);
  const keys = useMemo(() => [...new Set([...PROPERTY_FIELDS.map((f) => f.key as string), ...propertyKeysIn(scene), "status"])].sort(), [scene]);
  const sets = [...new Set(rules.map((r) => r.set).filter((s): s is string => !!s))];

  // The dialog keeps what is being typed (a condition without a key yet); the drawing gets the valid rules.
  const save = (next: Rule[]) => {
    setList(next);
    setRules(api, next);
  };
  const update = (i: number, patch: Partial<Rule>) => save(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const updateCond = (i: number, c: number, patch: Partial<Condition>) => update(i, { when: rules[i].when.map((x, k) => (k === c ? { ...x, ...patch } : x)) });
  const add = () => save([...rules, { id: newId(), name: "", enabled: true, when: [{ key: "status", op: "=", value: "down" }], match: "all", style: { backgroundColor: "#ffc9c9", fillStyle: "solid" } }]);
  const badgeKind = (r: Rule): BadgeKind | "" => r.badges?.[0]?.kind ?? "";

  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="md-modal md-rules"
        tabIndex={-1}
        ref={(n) => {
          // Focus once on open so Escape closes it (keys stay out of Excalidraw).
          if (n && !n.contains(document.activeElement)) n.focus();
        }}
        role="dialog"
        aria-label="Conditional formatting"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onClose();
        }}
      >
        <h2>Conditional formatting</h2>
        <p className="md-import-hint">Rules restyle shapes from their properties (Properties, set_properties, live data). Later rules win. A shape's own look comes back when no rule matches. Saved in the drawing.</p>
        {sets.length > 0 && (
          <div className="md-rules-sets">
            {sets.map((s) => {
              const on = rules.filter((r) => r.set === s).every((r) => r.enabled);
              return (
                <button key={s} type="button" className={`md-rules-set${on ? " on" : ""}`} data-set={s} onClick={() => save(rules.map((r) => (r.set === s ? { ...r, enabled: !on } : r)))}>
                  {on ? "✓ " : ""}
                  {s}
                </button>
              );
            })}
          </div>
        )}
        <datalist id="md-rule-keys">
          {keys.map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
        <div className="md-rules-list">
          {!rules.length && <p className="md-rules-empty">No rules yet.</p>}
          {rules.map((r, i) => (
            <div key={r.id} className={`md-rule${r.enabled ? "" : " off"}`} data-rule={r.id}>
              <div className="md-rule-head">
                <input type="checkbox" className="md-rule-on" checked={r.enabled} onChange={(e) => update(i, { enabled: e.target.checked })} title="On / off" />
                <input className="md-rule-name" value={r.name} placeholder="Name" onChange={(e) => update(i, { name: e.target.value })} />
                <input className="md-rule-setname" value={r.set ?? ""} placeholder="Set" title="Rules with the same set switch on and off together" onChange={(e) => update(i, { set: e.target.value || undefined })} />
                <span className="md-rule-count" data-count={matchCount(scene, r)}>{matchCount(scene, r)} match</span>
                <button type="button" className="md-rule-del" aria-label="Delete rule" onClick={() => save(rules.filter((_, j) => j !== i))}>
                  ×
                </button>
              </div>
              {r.when.map((c, ci) => (
                <div key={ci} className="md-rule-cond">
                  <span>{ci === 0 ? "When" : r.match === "any" ? "or" : "and"}</span>
                  <input className="md-rule-key" list="md-rule-keys" value={c.key} onChange={(e) => updateCond(i, ci, { key: e.target.value })} />
                  <select className="md-rule-op" value={c.op} onChange={(e) => updateCond(i, ci, { op: e.target.value as RuleOp })}>
                    {RULE_OPS.map((o) => (
                      <option key={o} value={o}>
                        {OP_LABELS[o]}
                      </option>
                    ))}
                  </select>
                  {c.op !== "empty" && c.op !== "notEmpty" && <input className="md-rule-value" value={c.value ?? ""} onChange={(e) => updateCond(i, ci, { value: e.target.value })} />}
                  {r.when.length > 1 && (
                    <button type="button" className="md-rule-cond-del" aria-label="Remove condition" onClick={() => update(i, { when: r.when.filter((_, k) => k !== ci) })}>
                      −
                    </button>
                  )}
                </div>
              ))}
              <div className="md-rule-then">
                <button type="button" className="md-rule-add-cond" onClick={() => update(i, { when: [...r.when, { key: "", op: "=", value: "" }] })}>
                  + condition
                </button>
                {r.when.length > 1 && (
                  <select className="md-rule-match" value={r.match} onChange={(e) => update(i, { match: e.target.value as Rule["match"] })}>
                    <option value="all">all match</option>
                    <option value="any">any matches</option>
                  </select>
                )}
                <label title="Fill">
                  Fill <input type="color" className="md-rule-fill" value={r.style?.backgroundColor ?? "#ffffff"} onChange={(e) => update(i, { style: { ...r.style, backgroundColor: e.target.value, fillStyle: "solid" } })} />
                </label>
                <label title="Outline">
                  Outline <input type="color" className="md-rule-stroke" value={r.style?.strokeColor ?? "#1e1e1e"} onChange={(e) => update(i, { style: { ...r.style, strokeColor: e.target.value } })} />
                </label>
                <select
                  className="md-rule-preset"
                  value=""
                  title="Take the colours and dash style of a built-in look"
                  onChange={(e) => {
                    const preset = BUILTIN_PRESETS.find((x) => x.id === e.target.value);
                    if (!preset) return;
                    const picked = Object.fromEntries(RULE_STYLE_FIELDS.filter((k) => k in preset.style).map((k) => [k, preset.style[k as keyof typeof preset.style]]));
                    update(i, { style: normalizeRuleStyle(picked) });
                  }}
                >
                  <option value="">Look…</option>
                  {BUILTIN_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.category}: {p.title}
                    </option>
                  ))}
                </select>
                <button type="button" className="md-rule-nostyle" onClick={() => update(i, { style: undefined })} title="This rule changes no colours">
                  No colours
                </button>
                <select
                  className="md-rule-badge"
                  value={badgeKind(r)}
                  title="Badge"
                  onChange={(e) => {
                    const k = e.target.value as BadgeKind | "";
                    update(i, { badges: k ? [{ kind: k, ...(k === "icon" ? { icon: "⚠" } : { key: r.when[0]?.key || "status" }) }] : undefined });
                  }}
                >
                  <option value="">No badge</option>
                  <option value="dot">Status dot</option>
                  <option value="text">Value pill</option>
                  <option value="progress">Progress bar</option>
                  <option value="icon">⚠ icon</option>
                </select>
              </div>
            </div>
          ))}
        </div>
        <div className="md-modal-actions">
          <button type="button" className="md-rules-add" onClick={add}>
            Add rule
          </button>
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
