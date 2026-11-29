// Spellcheck in labels and text (Settings.spellcheck): Chromium's spellchecker (the macOS one on a
// Mac) plus a right-click menu in editable fields with suggestions, "Add to Dictionary" and the
// usual Cut / Copy / Paste. Canvas right-clicks never reach this: Excalidraw shows its own menu there.
import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import type { SpellcheckSettings } from "../../shared/types";

export function applySpellcheck(win: BrowserWindow, s: SpellcheckSettings): void {
  const ses = win.webContents.session;
  ses.setSpellCheckerEnabled(s.enabled);
  // macOS uses the system's languages; elsewhere Chromium's dictionaries can be chosen.
  if (process.platform !== "darwin" && s.languages.length) {
    const ok = s.languages.filter((l) => ses.availableSpellCheckerLanguages.includes(l));
    if (ok.length) ses.setSpellCheckerLanguages(ok);
  }
}

export function installEditMenu(win: BrowserWindow): void {
  win.webContents.on("context-menu", (_e, params) => {
    if (!params.isEditable) return;
    const items: MenuItemConstructorOptions[] = [];
    if (params.misspelledWord) {
      for (const w of params.dictionarySuggestions.slice(0, 6)) items.push({ label: w, click: () => win.webContents.replaceMisspelling(w) });
      if (!params.dictionarySuggestions.length) items.push({ label: "No suggestions", enabled: false });
      items.push({ label: "Add to Dictionary", click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) }, { type: "separator" });
    }
    items.push(
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
      { type: "separator" },
      { role: "selectAll" },
    );
    Menu.buildFromTemplate(items).popup({ window: win });
  });
}
