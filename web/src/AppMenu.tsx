import { useState, type ReactElement, type ReactNode } from "react";
import { MainMenu } from "@excalidraw/excalidraw";
import type { MenuCommand, Settings } from "../../shared/types";
import { sc } from "../../shared/shortcuts";
import { command, isChecked, needMet, type CommandDef, type UiState } from "../../shared/commands";
import { MENU_BAR, type MenuNode } from "../../shared/menuTree";
import { APP_VERSION, APP_VERSION_LABEL } from "../../shared/appVersion";
import { useUiState } from "./uiStateStore";
import {
  CheckOffIcon,
  CheckOnIcon,
  ChevronIcon,
  CloseTabIcon,
  ArrangeIcon,
  DiagramIcon,
  EditIcon,
  ExportIcon,
  HelpIcon,
  HistoryIcon,
  NewIcon,
  OpenIcon,
  RecentIcon,
  SaveAsIcon,
  SaveIcon,
  SettingsIcon,
  SparkleIcon,
  ViewIcon,
} from "./icons";

const MAX_RECENT_IN_MENU = 5;
/** Which collapsible section is open (one at a time); "" = none. */
const OPEN_SECTION_KEY = "mydraw.menuSection";

interface SegProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange(v: T): void;
}

/** A labelled row of segmented buttons inside the menu (like Excalidraw's "Canvas background"). */
function SegmentRow<T extends string>({ label, value, options, onChange }: SegProps<T>) {
  return (
    <MainMenu.ItemCustom className="md-menu-row">
      <div className="md-menu-row-label">{label}</div>
      <div className="md-seg md-seg-compact" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} role="radio" aria-checked={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </MainMenu.ItemCustom>
  );
}

/** A label with a row of action chips on one line ("Copy as  PNG  SVG  Mermaid"); a chip with a check mark shows as on. */
function ChipRow({ label, chips, settings, ui, run }: { label: string; chips: CommandDef[]; settings: Settings | null; ui: UiState; run(c: CommandDef): void }) {
  const radio = chips.every((c) => c.check);
  return (
    <MainMenu.ItemCustom className="md-menu-row md-menu-row-inline">
      <div className="md-menu-row-label">{label}</div>
      <div className="md-seg md-seg-compact" role={radio ? "radiogroup" : "group"} aria-label={label}>
        {chips.map((c) => {
          const on = !!c.check && isChecked(c.check, settings, ui);
          return (
            <button
              key={c.id}
              data-cmd={c.id}
              title={c.description}
              disabled={!needMet(c.needs, ui.selection)}
              className={on ? "on" : ""}
              {...(radio ? { role: "radio", "aria-checked": on } : {})}
              onClick={() => run(c)}
            >
              {c.short ?? c.title}
            </button>
          );
        })}
      </div>
    </MainMenu.ItemCustom>
  );
}

/** A small muted title over a group of rows inside a section ("Panels", "Zone"), with a hint when none of them applies. */
function GroupLabel({ children, hint }: { children: string; hint?: string }) {
  return (
    <MainMenu.ItemCustom className="md-menu-group-label">
      <div role="presentation">
        {children}
        {hint && <span className="md-menu-group-hint"> · {hint}</span>}
      </div>
    </MainMenu.ItemCustom>
  );
}

/** A menu row with a check mark that keeps the menu open (so the change is visible). */
function CheckItem({ checked, shortcut, onToggle, children, title, disabled }: { checked: boolean; shortcut?: string; onToggle(): void; children: string; title?: string; disabled?: boolean }) {
  return (
    <MainMenu.Item
      icon={checked ? <CheckOnIcon /> : <CheckOffIcon />}
      aria-checked={checked}
      role="menuitemcheckbox"
      shortcut={shortcut}
      title={title}
      disabled={disabled}
      onSelect={(e) => {
        e.preventDefault();
        onToggle();
      }}
    >
      {children}
    </MainMenu.Item>
  );
}

/**
 * A collapsible menu section: a header row with a chevron, its rows indented below it when open.
 * Excalidraw 0.18's MainMenu has no submenus, so this stands in for them. Only one section is
 * open at a time, which keeps the menu short.
 */
function Section({ id, label, icon, open, onToggle, children }: { id: string; label: string; icon: ReactElement; open: boolean; onToggle(id: string): void; children: ReactNode }) {
  return (
    <>
      <MainMenu.Item
        icon={icon}
        className={`md-menu-section${open ? " open" : ""}`}
        data-section={id}
        aria-expanded={open}
        onSelect={(e) => {
          e.preventDefault(); // expand in place, keep the menu open
          onToggle(id);
        }}
      >
        <span className="md-menu-section-label">
          {label}
          <ChevronIcon />
        </span>
      </MainMenu.Item>
      {open && (
        <div className="md-menu-section-body" data-section-body={id}>
          {children}
        </div>
      )}
    </>
  );
}

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Which of mydraw's side panels are open (App.tsx turns them into UiState check marks). */
export interface MenuPanels {
  stencils: boolean;
  pages: boolean;
  lint: boolean;
  pinned: boolean;
  minimap: boolean;
  layers?: boolean;
  /** The active drawing has line jumps at every crossing on. */
  jumps?: boolean;
  code: boolean;
}

interface Props {
  settings: Settings | null;
  onCommand(cmd: MenuCommand): void;
  /** Not read here: a new value re-renders Excalidraw's UI around the menu (see DrawingView). */
  pinned?: boolean;
}

const SECTION_ICON: Record<string, ReactElement> = {
  edit: <EditIcon />,
  insert: <DiagramIcon />,
  format: <SparkleIcon />,
  arrange: <ArrangeIcon />,
  diagram: <DiagramIcon />,
  view: <ViewIcon />,
  claude: <SparkleIcon />,
};

const FILE_ICON: Record<string, ReactElement> = {
  "file.new": <NewIcon />,
  "file.open": <OpenIcon />,
  "file.save": <SaveIcon />,
  "file.saveAs": <SaveAsIcon />,
  "file.versionHistory": <HistoryIcon />,
  "file.export": <ExportIcon />,
  "file.closeTab": <CloseTabIcon />,
};

// Rows the in-app menu leaves out: the menu bar has them, and here they'd only make the File rows longer.
const FILE_SKIP = new Set(["file.newDraft", "file.applyDraft", "file.discardDraft", "file.saveNamedVersion", "file.importInfra", "file.importPicture"]);

// The same menus as the menu bar (shared/menuTree.ts): File rows at the top level, the other menus
// as collapsed sections, then Preferences, Help and Reset canvas last.
export function AppMenu({ settings, onCommand }: Props) {
  const ui = useUiState();
  const recent = settings?.recentFiles.slice(0, MAX_RECENT_IN_MENU) ?? [];
  const [openSection, setOpenSection] = useState<string>(() => localStorage.getItem(OPEN_SECTION_KEY) ?? "");
  const toggle = (id: string) =>
    setOpenSection((cur) => {
      const next = cur === id ? "" : id;
      localStorage.setItem(OPEN_SECTION_KEY, next);
      return next;
    });
  const run = (c: CommandDef) => onCommand(c.command);

  const row = (c: CommandDef, short: boolean, key: string, icon?: ReactElement) => {
    const label = short && c.short ? c.short : c.title;
    const shortcut = c.shortcut ? sc(c.shortcut) : undefined;
    const enabled = needMet(c.needs, ui.selection);
    const data = {
      "data-cmd": c.id,
      ...(c.id.startsWith("layout.") ? { "data-layout": c.id.slice(7) } : {}),
      ...(c.id.startsWith("select.") ? { "data-select": c.id.slice(7) } : {}),
    };
    if (c.check) {
      return (
        <CheckItem key={key} checked={isChecked(c.check, settings, ui)} shortcut={shortcut} title={c.description} disabled={!enabled} onToggle={() => run(c)}>
          {label}
        </CheckItem>
      );
    }
    return (
      <MainMenu.Item key={key} icon={icon} title={c.description} shortcut={shortcut} disabled={!enabled} onSelect={() => run(c)} {...data}>
        {label}
      </MainMenu.Item>
    );
  };

  /** Rows of a menu: submenus become a heading with their rows (or one row of chips); deeper submenus are left out. */
  const rows = (nodes: readonly MenuNode[], depth: number, prefix: string): ReactNode[] =>
    nodes.flatMap((n, i): ReactNode[] => {
      const key = `${prefix}-${i}`;
      if ("sep" in n) return depth === 0 ? [<MainMenu.Separator key={key} />] : [];
      if ("role" in n || "special" in n) return [];
      if ("cmd" in n) return [row(command(n.cmd), !!n.short, key)];
      if (n.app === "skip" || depth > 0) return [];
      const cmds = n.items.filter((x): x is { cmd: string; short?: boolean } => "cmd" in x).map((x) => command(x.cmd));
      if (n.app === "chips") return [<ChipRow key={key} label={n.submenu} chips={cmds} settings={settings} ui={ui} run={run} />];
      const any = cmds.some((c) => needMet(c.needs, ui.selection));
      // A group where nothing applies (no zone selected…) shows just its heading and what it is for.
      if (!any) return [<GroupLabel key={key} hint={n.hint}>{n.submenu}</GroupLabel>];
      return [<GroupLabel key={key}>{n.submenu}</GroupLabel>, ...rows(n.items, depth + 1, key)];
    });

  const file = MENU_BAR.find((m) => m.id === "file")!;
  const fileRows = file.items.flatMap((n, i): ReactNode[] => {
    const key = `file-${i}`;
    if ("special" in n) {
      return recent.length
        ? [
            <Section key={key} id="recent" label="Open recent" icon={<RecentIcon />} open={openSection === "recent"} onToggle={toggle}>
              {recent.map((p) => (
                <MainMenu.Item key={p} title={p} onSelect={() => onCommand({ type: "openRecent", path: p })}>
                  {fileName(p).replace(/\.excalidraw$/i, "")}
                </MainMenu.Item>
              ))}
              <MainMenu.Item className="md-menu-muted" onSelect={() => onCommand({ type: "clearRecent" })}>
                Clear recent
              </MainMenu.Item>
            </Section>,
          ]
        : [];
    }
    if ("sep" in n || "role" in n) return [];
    if ("cmd" in n) return FILE_SKIP.has(n.cmd) ? [] : [row(command(n.cmd), false, key, FILE_ICON[n.cmd])];
    if (n.app === "chips") return rows([n], 0, key);
    // Versions, Drafts, Import: their main rows inline, without a heading.
    return n.items.flatMap((x, j) => ("cmd" in x && !FILE_SKIP.has(x.cmd) ? [row(command(x.cmd), false, `${key}-${j}`, FILE_ICON[x.cmd])] : []));
  });

  return (
    <MainMenu>
      {fileRows}

      <MainMenu.Separator />
      {MENU_BAR.filter((m) => m.id !== "file" && m.id !== "help").map((m) => (
        <Section key={m.id} id={m.id} label={m.label} icon={SECTION_ICON[m.id] ?? <DiagramIcon />} open={openSection === m.id} onToggle={toggle}>
          {rows(m.items, 0, m.id)}
        </Section>
      ))}
      {settings && (
        <Section id="preferences" label="Preferences" icon={<SettingsIcon />} open={openSection === "preferences"} onToggle={toggle}>
          <SegmentRow
            label="Theme"
            value={settings.theme}
            options={[
              { value: "system", label: "System" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
            onChange={(theme) => onCommand({ type: "setSetting", patch: { theme } })}
          />
          <SegmentRow
            label="Drawing style"
            value={settings.drawingStyle}
            options={[
              { value: "clean", label: "Clean" },
              { value: "sketch", label: "Sketch" },
            ]}
            onChange={(drawingStyle) => onCommand({ type: "setSetting", patch: { drawingStyle } })}
          />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          {row(command("settings.open"), false, "settings")}
          {row(command("settings.fonts"), false, "fonts")}
          {row(command("settings.quickConnect"), false, "qc")}
        </Section>
      )}

      <MainMenu.Separator />
      {row(command("help.palette"), false, "palette")}
      {row(command("help.center"), false, "help", <HelpIcon />)}
      {row(command("help.tour"), false, "tour")}
      <MainMenu.Item onSelect={() => onCommand({ type: "checkUpdates" })}>
        <span className="md-menu-version" data-md-version={APP_VERSION}>
          mydraw {APP_VERSION_LABEL} · Check for updates…
        </span>
      </MainMenu.Item>

      <MainMenu.Separator />
      <MainMenu.DefaultItems.ClearCanvas />
    </MainMenu>
  );
}
