// Settings (⌘,; mydraw menu on a Mac, Edit menu elsewhere, main menu → Preferences): every
// app-wide setting in one window. Each change is saved at once (no OK button).
import { useEffect, useRef, type ReactNode } from "react";
import type { MenuCommand, Settings } from "../../shared/types";
import { ASK_MODEL_LABELS, ASK_MODELS, HIGHLIGHT_LABELS, HIGHLIGHTS } from "../../shared/askClaude";
import { BRIEF_LABELS, BRIEF_SETTINGS } from "../../shared/brief";
import { toggledSetting } from "../../shared/commands";

interface Props {
  settings: Settings;
  onSettings(patch: Partial<Settings>): void;
  onCommand(cmd: MenuCommand): void;
  onClose(): void;
}

function Seg<T extends string>({ label, value, options, onChange, hint }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange(v: T): void; hint?: string }) {
  return (
    <div className="md-settings-row">
      <div className="md-settings-label">
        {label}
        {hint && <div className="md-settings-hint">{hint}</div>}
      </div>
      <div className="md-seg md-seg-compact" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Check({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange(): void; hint?: string }) {
  return (
    <label className="md-settings-row md-settings-check">
      <input type="checkbox" checked={checked} onChange={onChange} />
      <span className="md-settings-label">
        {label}
        {hint && <span className="md-settings-hint">{hint}</span>}
      </span>
    </label>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="md-settings-group" data-settings={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function SettingsDialog({ settings: s, onSettings, onCommand, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  const toggle = (key: Parameters<typeof toggledSetting>[0]) => () => onSettings(toggledSetting(key, s));
  const open = (cmd: MenuCommand) => () => {
    onClose();
    setTimeout(() => onCommand(cmd), 0);
  };
  return (
    <div className="md-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        tabIndex={-1}
        className="md-modal md-settings"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          onClose();
        }}
      >
        <h2>Settings</h2>
        <Group title="Appearance">
          <Seg
            label="App theme"
            value={s.theme}
            options={[
              { value: "system", label: "System" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
            onChange={(theme) => onSettings({ theme })}
          />
          <Seg
            label="Drawing style"
            hint="How new shapes look; existing ones don't change"
            value={s.drawingStyle}
            options={[
              { value: "clean", label: "Clean" },
              { value: "sketch", label: "Sketch" },
            ]}
            onChange={(drawingStyle) => onSettings({ drawingStyle })}
          />
          <Seg
            label="New icons"
            value={s.iconStyle}
            options={[
              { value: "auto", label: "Follow drawing style" },
              { value: "original", label: "Original" },
              { value: "hand-drawn", label: "Hand-drawn" },
            ]}
            onChange={(iconStyle) => onSettings({ iconStyle })}
          />
          <Seg
            label="Names under icons"
            value={s.captionFont}
            options={[
              { value: "match", label: "Match the icon" },
              { value: "hand", label: "Handwritten" },
              { value: "drawing", label: "Drawing font" },
            ]}
            onChange={(captionFont) => onSettings({ captionFont })}
          />
          <div className="md-settings-row">
            <div className="md-settings-label">Fonts</div>
            <button type="button" onClick={open({ type: "fonts" })}>
              Fonts…
            </button>
          </div>
        </Group>
        <Group title="Editing">
          <Check label="Autosave" hint="Save drawings that have a file a moment after each change" checked={s.autosave} onChange={toggle("autosave")} />
          <Check label="Check spelling" checked={s.spellcheck.enabled} onChange={toggle("spellcheck")} />
          <Check label="Recognize shapes while drawing" hint="Pen strokes become shapes when you lift the pen" checked={s.recognizeShapes} onChange={toggle("recognizeShapes")} />
          <div className="md-settings-row">
            <div className="md-settings-label">
              Quick connect
              <div className="md-settings-hint">Which keys and clicks the + handles use</div>
            </div>
            <button type="button" onClick={open({ type: "quickConnectSettings" })}>
              Shortcuts…
            </button>
          </div>
        </Group>
        <Group title="Claude">
          <Seg label="Model" value={s.askClaude.model} options={ASK_MODELS.map((m) => ({ value: m, label: ASK_MODEL_LABELS[m] }))} onChange={(model) => onSettings({ askClaude: { ...s.askClaude, model } })} />
          <Seg label="Ask before drawing" value={s.askClaude.brief} options={BRIEF_SETTINGS.map((b) => ({ value: b, label: BRIEF_LABELS[b] }))} onChange={(brief) => onSettings({ askClaude: { ...s.askClaude, brief } })} />
          <Check label="Show what Claude changes" checked={s.askClaude.showActivity} onChange={toggle("claudeActivity")} />
          {s.askClaude.showActivity && (
            <Seg label="Highlight changes for" value={s.askClaude.highlight} options={HIGHLIGHTS.map((h) => ({ value: h, label: HIGHLIGHT_LABELS[h] }))} onChange={(highlight) => onSettings({ askClaude: { ...s.askClaude, highlight } })} />
          )}
          <Check label="Follow Claude's changes" hint="Scroll to what Claude is changing" checked={s.askClaude.follow} onChange={toggle("claudeFollow")} />
          <div className="md-settings-row">
            <div className="md-settings-label">Command line & Claude Code</div>
            <button type="button" onClick={open({ type: "setup" })}>
              Set up…
            </button>
          </div>
        </Group>
        <Group title="Help">
          <Check label="Show tips" hint="Now and then, a short tip about a feature that fits what you're doing" checked={s.help.tips} onChange={toggle("tips")} />
          <div className="md-settings-row">
            <div className="md-settings-label">Tips already shown</div>
            <button type="button" disabled={!s.help.seenTips.length} onClick={() => onSettings({ help: { ...s.help, seenTips: [] } })}>
              Show them again
            </button>
          </div>
          <div className="md-settings-row">
            <div className="md-settings-label">Getting started tour</div>
            <button type="button" onClick={open({ type: "tour" })}>
              Take the tour
            </button>
          </div>
        </Group>
        <Group title="Updates">
          <Check label="Check for updates automatically" checked={s.updates.check} onChange={toggle("updates")} />
          <div className="md-settings-row">
            <div className="md-settings-label" />
            <button type="button" onClick={open({ type: "checkUpdates" })}>
              Check now
            </button>
          </div>
        </Group>
        <div className="md-modal-actions">
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
