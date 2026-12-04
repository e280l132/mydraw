// The native menu bar. Its menus and items come from shared/menuTree.ts and shared/commands.ts
// (the in-app menu, web/src/AppMenu.tsx, renders the same tree). Items whose selection need isn't
// met are greyed out; check marks follow the settings and the page's state (UiState, pushed by the
// renderer when the selection or a panel changes).
import { Menu, app, type MenuItemConstructorOptions } from "electron";
import path from "node:path";
import { command, isChecked, needMet, titleCase, toAccelerator, type UiState } from "../../shared/commands";
import { MENU_BAR, type MenuNode } from "../../shared/menuTree";
import { SHORTCUTS, menuMayRegister } from "../../shared/shortcuts";
import type { MenuCommand, Settings } from "../../shared/types";

export interface MenuHandlers {
  send(cmd: MenuCommand): void;
  openRecent(filePath: string): void;
  clearRecent(): void;
  updateSettings(patch: Partial<Settings>): void;
}

export function buildMenu(settings: Settings, ui: UiState, h: MenuHandlers): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(settings, ui, h)));
}

export function menuTemplate(settings: Settings, ui: UiState, h: MenuHandlers): MenuItemConstructorOptions[] {
  const isMac = process.platform === "darwin";
  const send = (c: MenuCommand) => () => h.send(c);

  const recent: MenuItemConstructorOptions[] = settings.recentFiles.length
    ? [
        ...settings.recentFiles.map((p) => ({ label: path.basename(p), sublabel: p, click: () => h.openRecent(p) })),
        { type: "separator" as const },
        { label: "Clear Recent", click: h.clearRecent },
      ]
    : [{ label: "No Recent Files", enabled: false }];

  const item = (n: MenuNode): MenuItemConstructorOptions => {
    if ("sep" in n) return { type: "separator" };
    if ("special" in n) return { label: "Open Recent", submenu: recent };
    if ("role" in n) {
      // Undo / redo / select all must reach Excalidraw as key events: shown, not registered.
      const page = n.role === "undo" || n.role === "redo" || n.role === "selectAll";
      return { role: n.role, ...(page ? { registerAccelerator: false } : {}) };
    }
    if ("submenu" in n) return { label: titleCase(n.submenu), submenu: n.items.map(item), ...(n.hint ? { toolTip: n.hint } : {}) };
    const c = command(n.cmd);
    const accel = c.shortcut ? toAccelerator(SHORTCUTS[c.shortcut]) : undefined;
    return {
      label: titleCase(n.short && c.short ? c.short : c.title),
      toolTip: c.description,
      enabled: needMet(c.needs, ui.selection),
      ...(c.check ? { type: "checkbox" as const, checked: isChecked(c.check, settings, ui) } : {}),
      ...(accel ? { accelerator: accel, registerAccelerator: !!c.registerKey && menuMayRegister(accel) } : {}),
      click: send(c.command),
    };
  };

  const top = MENU_BAR.map((m): MenuItemConstructorOptions => {
    const items = m.items.map(item);
    if (m.id === "file" && !isMac) items.push({ type: "separator" }, { role: "quit" });
    if (m.id === "edit" && !isMac) items.push({ type: "separator" }, item({ cmd: "settings.open" }));
    if (m.id === "view" && !app.isPackaged) items.push({ role: "reload" }, { role: "toggleDevTools" });
    if (m.id === "help") return { role: "help", submenu: isMac ? items : [...items, { type: "separator" }, item({ cmd: "help.checkUpdates" })] };
    return { label: m.label, submenu: items };
  });

  const settingsItem = item({ cmd: "settings.open" });
  const appMenu: MenuItemConstructorOptions[] = isMac
    ? [
        {
          label: app.name,
          submenu: [
            { role: "about" },
            item({ cmd: "help.checkUpdates" }),
            { type: "separator" },
            settingsItem,
            { type: "separator" },
            { role: "services" },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit" },
          ],
        },
      ]
    : [];

  const windowMenu: MenuItemConstructorOptions = {
    label: "Window",
    submenu: [
      { label: "Next Tab", accelerator: "Ctrl+Tab", click: send({ type: "nextTab" }) },
      { label: "Previous Tab", accelerator: "Ctrl+Shift+Tab", click: send({ type: "prevTab" }) },
      // Only for their keys (⌘1–9).
      ...Array.from({ length: 9 }, (_, i) => ({ label: `Tab ${i + 1}`, accelerator: `CmdOrCtrl+${i + 1}`, click: send({ type: "selectTab", index: i }), visible: false })),
      { type: "separator" },
      { role: "minimize" },
      ...(isMac ? [{ role: "front" as const }] : []),
    ],
  };

  const help = top.pop()!;
  return [...appMenu, ...top, windowMenu, help];
}
