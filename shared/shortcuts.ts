// mydraw's own keyboard shortcuts, written once. The main menu, the command palette and the help
// dialog all read from here (and tests/shortcuts.test.ts checks the README table against it), so a
// key never has to be changed in four places.
//
// Written the Mac way: ⌃ Control, ⌥ Option, ⇧ Shift, ⌘ Command, then the key. `formatShortcut`
// turns them into "Ctrl+Alt+P" style on other platforms.
import { IS_MAC_PLATFORM } from "./quickBindings";

export const SHORTCUTS = {
  newDrawing: "⌘N",
  openFile: "⌘O",
  save: "⌘S",
  saveAs: "⇧⌘S",
  closeTab: "⌘W",
  export: "⇧⌘E",
  print: "⌘P",
  switchTab: "⌘1–9",
  palette: "⌘K",
  paletteAlways: "⇧⌘P",
  pages: "⌥⌘P",
  minimap: "⇧⌥⌘O",
  layers: "⇧⌥⌘L",
  codePane: "⌥⌘E",
  lint: "⌥⌘L",
  grid: "⌘'",
  present: "⌥⌘↵",
  versionHistory: "⌥⌘V",
  saveNamedVersion: "⇧⌥⌘S",
  importText: "⌥⌘U",
  inventory: "⌥⌘T",
  findReplace: "⌥⌘F",
  askClaude: "⌥⌘J",
  stencils: "⇧⌘Y",
  quickSaveStencil: "⌥⌘S",
  copyLook: "⌥⌘C",
  pasteLook: "⇧⌥⌘V",
  pin: "⇧⌥⌘P",
  trace: "⇧⌥⌘T",
  swimlanes: "⇧⌥⌘W",
  drafts: "⇧⌥⌘D",
  imageToDiagram: "⇧⌥⌘I",
  cleanUpSketch: "⇧⌥⌘K",
  align: "⇧⌘←/→/↑/↓",
  quickAdd: "⌥⌘←/→/↑/↓",
  quickAddCopy: "⇧⌥⌘←/→/↑/↓",
  quickNext: "⇥",
  bold: "⌘B",
  italic: "⌘I",
  help: "F1",
  settings: "⌘,",
} as const;

export type ShortcutId = keyof typeof SHORTCUTS;

const NON_MAC_MODIFIER: Record<string, string> = { "⌃": "Ctrl", "⌘": "Ctrl", "⌥": "Alt", "⇧": "Shift" };
const NON_MAC_KEY: Record<string, string> = { "↵": "Enter" };
// Shown in this order on other platforms.
const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift"];

/** "⌥⌘P" as shown on this platform: unchanged on a Mac, "Ctrl+Alt+P" elsewhere. */
export function formatShortcut(shortcut: string, mac: boolean = IS_MAC_PLATFORM): string {
  if (mac) return shortcut;
  const mods = new Set<string>();
  let i = 0;
  while (i < shortcut.length && NON_MAC_MODIFIER[shortcut[i]]) mods.add(NON_MAC_MODIFIER[shortcut[i++]]);
  if (!mods.size) return shortcut;
  const key = shortcut.slice(i);
  const ordered = MODIFIER_ORDER.filter((m) => mods.has(m));
  return [...ordered, NON_MAC_KEY[key] ?? key].join("+");
}

/** The label of one of mydraw's shortcuts for this platform. */
export const sc = (id: ShortcutId, mac: boolean = IS_MAC_PLATFORM): string => formatShortcut(SHORTCUTS[id], mac);

/** Names of the keys the quick connect text uses ("⌘-click" on a Mac, "Ctrl-click" elsewhere). */
export const keyNames = (mac: boolean = IS_MAC_PLATFORM) => ({ cmd: mac ? "⌘" : "Ctrl", option: mac ? "Option" : "Alt" });

/**
 * Off the Mac, AltGr is Ctrl+Alt: on many layouts AltGr+key types a character (German AltGr+E = €,
 * Polish AltGr+L = ł, AltGr+Q = @). Such a key event is typing, never a Ctrl+Alt shortcut. A real
 * Ctrl+Alt shortcut still reports the plain letter or digit (`e.key` "e"), so it keeps working on
 * layouts where that key types nothing with AltGr.
 */
export function typesCharacter(e: { ctrlKey: boolean; altKey: boolean; metaKey: boolean; key: string }, mac: boolean = IS_MAC_PLATFORM): boolean {
  if (mac || !e.ctrlKey || !e.altKey || e.metaKey) return false;
  return [...e.key].length === 1 && !/^[a-z0-9]$/i.test(e.key);
}

/** May the menu register this accelerator? Off the Mac a Ctrl+Alt one would swallow AltGr typing: the renderer handles those keys. */
export const menuMayRegister = (accelerator: string, mac: boolean = IS_MAC_PLATFORM): boolean => mac || !(/\b(CmdOrCtrl|Ctrl)\b/.test(accelerator) && /\bAlt\b/.test(accelerator));

const KEY_CODES: Record<string, string> = { "'": "Quote", "↵": "Enter", ",": "Comma" };

/**
 * Does a key event press one of the SHORTCUTS (a single key after its modifiers, like "⇧⌥⌘P")? ⌘ is
 * Command on a Mac and Ctrl elsewhere (either is accepted); ⌥ and ⇧ must match exactly. Matched by
 * physical key (`code`), so ⌥ changing the typed character on a Mac does not matter.
 */
export function shortcutMatches(e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; code: string }, shortcut: string): boolean {
  let i = 0;
  const mods = new Set<string>();
  while (i < shortcut.length && NON_MAC_MODIFIER[shortcut[i]]) mods.add(shortcut[i++]);
  const key = shortcut.slice(i);
  if ([...key].length !== 1) return false; // ranges like "⌘1–9" or arrows: handled by their own code
  const code = KEY_CODES[key] ?? (/^[A-Z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : null);
  if (!code || e.code !== code) return false;
  return mods.has("⌘") === (e.metaKey || e.ctrlKey) && mods.has("⌥") === e.altKey && mods.has("⇧") === e.shiftKey;
}
