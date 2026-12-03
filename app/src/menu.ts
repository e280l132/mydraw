import { SELECT_PICKS } from "../../shared/selectWhere";
import { HAND_ZONE_KINDS } from "../../shared/zoneMembership";
import { LAYOUT_KINDS } from "../../shared/layoutKinds";
import { ASK_MODEL_LABELS, ASK_MODELS } from "../../shared/askClaude";
import { Menu, app, type MenuItemConstructorOptions } from "electron";
import path from "node:path";
import type { MenuCommand, Settings } from "../../shared/types";

export interface MenuHandlers {
  send(cmd: MenuCommand): void;
  openRecent(filePath: string): void;
  clearRecent(): void;
  updateSettings(patch: Partial<Settings>): void;
}

export function buildMenu(settings: Settings, h: MenuHandlers): void {
  const isMac = process.platform === "darwin";
  const cmd = (c: MenuCommand) => () => h.send(c);

  const recent: MenuItemConstructorOptions[] = settings.recentFiles.length
    ? [
        ...settings.recentFiles.map((p) => ({ label: path.basename(p), sublabel: p, click: () => h.openRecent(p) })),
        { type: "separator" as const },
        { label: "Clear Recent", click: h.clearRecent },
      ]
    : [{ label: "No Recent Files", enabled: false }];

  // Keys the renderer already handles in its capture keydown (App.tsx): shown in the menu, but
  // not registered, so they keep reaching the page and never fire twice.
  const shown = (accelerator: string) => ({ accelerator, registerAccelerator: false });

  // Same grouping as the in-app menu (web/src/AppMenu.tsx): File, Edit, View, Arrange, Diagram,
  // Claude, Window, Help.
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" as const },
              { label: "Check for Updates…", click: cmd({ type: "checkUpdates" }) },
              { label: "Command Line & Claude Code…", click: cmd({ type: "setup" }) },
              { type: "separator" as const },
              { label: "Quick Connect Shortcuts…", click: cmd({ type: "quickConnectSettings" }) },
              { label: "Fonts…", click: cmd({ type: "fonts" }) },
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "File",
      submenu: [
        { label: "New Drawing", accelerator: "CmdOrCtrl+N", click: cmd({ type: "new" }) },
        { label: "Open…", accelerator: "CmdOrCtrl+O", click: cmd({ type: "open" }) },
        { label: "Open Recent", submenu: recent },
        { type: "separator" },
        { label: "Save", accelerator: "CmdOrCtrl+S", click: cmd({ type: "save" }) },
        { label: "Save As…", accelerator: "CmdOrCtrl+Shift+S", click: cmd({ type: "saveAs" }) },
        {
          label: "Autosave",
          type: "checkbox",
          checked: settings.autosave,
          click: (item) => h.updateSettings({ autosave: item.checked }),
        },
        { label: "Save Named Version…", ...shown("Alt+CmdOrCtrl+Shift+S"), click: cmd({ type: "saveNamedVersion" }) },
        { label: "Drafts…", ...shown("Alt+CmdOrCtrl+Shift+D"), click: cmd({ type: "drafts" }) },
        { label: "New Draft", click: cmd({ type: "newDraft" }) },
        { label: "Apply Draft", click: cmd({ type: "applyDraft" }) },
        { label: "Discard Draft", click: cmd({ type: "discardDraft" }) },
        { label: "Version History…", ...shown("Alt+CmdOrCtrl+V"), click: cmd({ type: "versionHistory" }) },
        { type: "separator" },
        { label: "Export…", accelerator: "CmdOrCtrl+Shift+E", click: cmd({ type: "export" }) },
        {
          label: "Copy As",
          submenu: [
            { label: "PNG Image", click: cmd({ type: "copyAs", format: "png" }) },
            { label: "SVG", click: cmd({ type: "copyAs", format: "svg" }) },
            { label: "Mermaid", click: cmd({ type: "copyAs", format: "mermaid" }) },
          ],
        },
        { type: "separator" },
        { label: "Close Tab", accelerator: "CmdOrCtrl+W", click: cmd({ type: "closeTab" }) },
        ...(isMac ? [] : [{ type: "separator" as const }, { role: "quit" as const }]),
      ],
    },
    {
      label: "Edit",
      // Undo/redo/select-all must reach Excalidraw as key events, so their accelerators are
      // shown but not registered. Cut/copy/paste roles fire DOM clipboard events Excalidraw handles.
      submenu: [
        { role: "undo", registerAccelerator: false },
        { role: "redo", registerAccelerator: false },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll", registerAccelerator: false },
        { label: "Select", submenu: SELECT_PICKS.map((p) => ({ label: p.label.replace(/^Select /, "").replace(/^./, (c) => c.toUpperCase()), click: cmd({ type: "selectWhere", pick: p.id }) })) },
        { type: "separator" },
        { label: "Copy Look", ...shown("Alt+CmdOrCtrl+C"), click: cmd({ type: "copyLook" }) },
        { label: "Paste Look", click: cmd({ type: "pasteLook" }) },
        { type: "separator" },
        { label: "Find and Replace…", ...shown("Alt+CmdOrCtrl+F"), click: cmd({ type: "findReplace" }) },
        { label: "Command Palette…", ...shown("CmdOrCtrl+Shift+P"), click: cmd({ type: "commandPalette" }) },
      ],
    },
    {
      label: "View",
      submenu: [
        { label: "Stencils Panel", accelerator: "CmdOrCtrl+Shift+Y", click: cmd({ type: "toggleStencils" }) },
        { label: "Pages Panel", ...shown("Alt+CmdOrCtrl+P"), click: cmd({ type: "togglePages" }) },
        { label: "Diagram Lint", ...shown("Alt+CmdOrCtrl+L"), click: cmd({ type: "toggleLint" }) },
        { label: "Minimap", ...shown("Alt+CmdOrCtrl+Shift+O"), click: cmd({ type: "toggleMinimap" }) },
        { label: "Layers", ...shown("Alt+CmdOrCtrl+Shift+L"), click: cmd({ type: "toggleLayers" }) },
        { label: "Diagram as Code", ...shown("Alt+CmdOrCtrl+E"), click: cmd({ type: "toggleCodePane" }) },
        { label: "Page View", type: "checkbox", checked: settings.pageView.enabled, click: cmd({ type: "togglePageView" }) },
        { label: "Rulers", type: "checkbox", checked: settings.rulers, click: cmd({ type: "toggleRulers" }) },
        { label: "Keep Style Panel Open", click: cmd({ type: "togglePinPanel" }) },
        { type: "separator" },
        {
          label: "Grid",
          type: "checkbox",
          checked: settings.grid.enabled,
          ...shown("CmdOrCtrl+'"),
          click: cmd({ type: "toggleGrid" }),
        },
        { label: "Grid Settings…", click: cmd({ type: "gridSettings" }) },
        { type: "separator" },
        { label: "Start Presentation", ...shown("Alt+CmdOrCtrl+Enter"), click: cmd({ type: "present" }) },
        { type: "separator" },
        {
          label: "Theme",
          submenu: (["system", "light", "dark"] as const).map((t) => ({
            label: t[0].toUpperCase() + t.slice(1),
            type: "radio" as const,
            checked: settings.theme === t,
            click: () => h.updateSettings({ theme: t }),
          })),
        },
        {
          label: "Drawing Style",
          submenu: [
            {
              label: "Clean (sharp, no roughness)",
              type: "radio",
              checked: settings.drawingStyle === "clean",
              click: () => h.updateSettings({ drawingStyle: "clean" }),
            },
            {
              label: "Sketch (hand-drawn)",
              type: "radio",
              checked: settings.drawingStyle === "sketch",
              click: () => h.updateSettings({ drawingStyle: "sketch" }),
            },
          ],
        },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(app.isPackaged ? [] : [{ role: "reload" as const }, { role: "toggleDevTools" as const }]),
      ],
    },
    {
      label: "Arrange",
      submenu: [
        { label: "Tidy", click: cmd({ type: "tidyLayout" }) },
        { label: "Re-layout", click: cmd({ type: "relayout" }) },
        { label: "Lay Out As", submenu: LAYOUT_KINDS.map((k) => ({ label: k.label, click: cmd({ type: "layoutAs", kind: k.id }) })) },
        { type: "separator" },
        { label: "Pin / Unpin Selection", ...shown("Alt+CmdOrCtrl+Shift+P"), click: cmd({ type: "togglePin" }) },
        { label: "Snap Selection to Grid", click: cmd({ type: "snapToGrid" }) },
        { label: "Clean Up Sketch", ...shown("Alt+CmdOrCtrl+Shift+K"), click: cmd({ type: "cleanUpSketch" }) },
        {
          label: "Recognise Shapes While Drawing",
          type: "checkbox",
          checked: settings.recognizeShapes,
          click: (item) => h.updateSettings({ recognizeShapes: item.checked }),
        },
        {
          label: "Make Same Size",
          submenu: [
            { label: "Same Width", click: cmd({ type: "matchSize", dimension: "width" }) },
            { label: "Same Height", click: cmd({ type: "matchSize", dimension: "height" }) },
            { label: "Same Size", click: cmd({ type: "matchSize", dimension: "both" }) },
          ],
        },
      ],
    },
    {
      label: "Diagram",
      submenu: [
        { label: "Inventory Table…", ...shown("Alt+CmdOrCtrl+T"), click: cmd({ type: "inventory" }) },
        { label: "Import Diagram from Text…", ...shown("Alt+CmdOrCtrl+U"), click: cmd({ type: "importText" }) },
        { label: "Data Sources…", click: cmd({ type: "dataSources" }) },
        { label: "Conditional Formatting…", click: cmd({ type: "conditionalFormatting" }) },
        { label: "Refresh Imported Infrastructure", click: cmd({ type: "refreshInfra" }) },
        { type: "separator" },
        { label: "Trace Dependencies", ...shown("Alt+CmdOrCtrl+Shift+T"), click: cmd({ type: "trace" }) },
        { label: "Trace Path Between Two Nodes", click: cmd({ type: "tracePath" }) },
        { label: "Save Trace as Flow", click: cmd({ type: "saveTraceAsFlow" }) },
        { label: "Flows…", click: cmd({ type: "toggleFlows" }) },
        { label: "Play Flow", click: cmd({ type: "playFlow" }) },
        { label: "Show Flow as Sequence Diagram", click: cmd({ type: "sequenceFromFlow" }) },
        { label: "Click Action…", click: cmd({ type: "clickAction" }) },
        { label: "Run Click Action", click: cmd({ type: "runClickAction" }) },
        { type: "separator" },
        { label: "Create Component from Selection…", click: cmd({ type: "createComponent" }) },
        { label: "Edit Component", click: cmd({ type: "editComponent" }) },
        { label: "Detach Instance", click: cmd({ type: "detachInstance" }) },
        { label: "Select All Instances", click: cmd({ type: "selectInstances" }) },
        { label: "Master Page…", click: cmd({ type: "masterPage" }) },
        { type: "separator" },
        { label: "Insert Table", click: cmd({ type: "insertTable" }) },
        { type: "separator" },
        { label: "Draw Zone", submenu: HAND_ZONE_KINDS.map((k) => ({ label: k.label, click: cmd({ type: "drawZone", kind: k.kind }) })) },
        { label: "Put Selection in a Zone", submenu: HAND_ZONE_KINDS.map((k) => ({ label: k.label, click: cmd({ type: "zoneAround", kind: k.kind }) })) },
        { label: "Rename Zone", click: cmd({ type: "zoneOp", op: "rename" }) },
        { label: "Fit Zone to Contents", click: cmd({ type: "zoneOp", op: "fit" }) },
        { label: "Select Zone Contents", click: cmd({ type: "zoneOp", op: "selectContents" }) },
        { label: "Fold / Unfold Zone", click: cmd({ type: "zoneOp", op: "fold" }) },
        { label: "Unfold All Zones", click: cmd({ type: "unfoldZones" }) },
        { label: "Remove Zone (Keep Contents)", click: cmd({ type: "zoneOp", op: "remove" }) },
        {
          label: "Swimlanes",
          submenu: [
            { label: "Insert Swimlanes (3 Rows)", ...shown("Alt+CmdOrCtrl+Shift+W"), click: cmd({ type: "insertSwimlanes", orientation: "horizontal", lanes: 3 }) },
            { label: "Insert Swimlanes (3 Columns)", click: cmd({ type: "insertSwimlanes", orientation: "vertical", lanes: 3 }) },
            { type: "separator" },
            { label: "Add Lane Before", click: cmd({ type: "laneOp", op: "addBefore" }) },
            { label: "Add Lane After", click: cmd({ type: "laneOp", op: "addAfter" }) },
            { label: "Move Lane Back", click: cmd({ type: "laneOp", op: "moveBack" }) },
            { label: "Move Lane Forward", click: cmd({ type: "laneOp", op: "moveForward" }) },
            { label: "Rename Lane", click: cmd({ type: "laneOp", op: "rename" }) },
            { label: "Delete Lane (and Its Contents)", click: cmd({ type: "laneOp", op: "delete" }) },
          ],
        },
        { type: "separator" },
        { label: "Drawing Scale…", click: cmd({ type: "drawingScale" }) },
        { label: "Dimension Line", click: cmd({ type: "dimensionLine" }) },
        { label: "Measure Selected Lines", click: cmd({ type: "measureLines" }) },
        { type: "separator" },
        // Per drawing (its meta), so no check mark here; the in-app menu shows the state.
        { label: "Line Jumps at Every Crossing (On / Off)", click: cmd({ type: "toggleJumpsEverywhere" }) },        { type: "separator" },
        { label: "Save Selection as Stencil…", click: cmd({ type: "saveStencil" }) },
        { label: "Quick Save as Stencil", accelerator: "Alt+CmdOrCtrl+S", click: cmd({ type: "quickSaveStencil" }) },
        ...(isMac
          ? []
          : [
              { type: "separator" as const },
              { label: "Quick Connect Shortcuts…", click: cmd({ type: "quickConnectSettings" }) },
              { label: "Fonts…", click: cmd({ type: "fonts" }) },
            ]),
      ],
    },
    {
      label: "Claude",
      submenu: [
        { label: "Ask Claude…", ...shown("Alt+CmdOrCtrl+J"), click: cmd({ type: "askClaude" }) },
        { label: "Tidy with Claude", click: cmd({ type: "tidyWithClaude" }) },
        { label: "Polish with Claude", click: cmd({ type: "polishWithClaude" }) },
        { label: "Document This Diagram…", click: cmd({ type: "documentDiagram" }) },
        { label: "Document Without Claude", click: cmd({ type: "exportDoc" }) },
        { label: "Rebuild Picture as Diagram…", ...shown("Alt+CmdOrCtrl+Shift+I"), click: cmd({ type: "imageToDiagram" }) },
        { type: "separator" },
        {
          label: "Model",
          submenu: ASK_MODELS.map((m) => ({
            label: ASK_MODEL_LABELS[m],
            type: "radio" as const,
            checked: settings.askClaude.model === m,
            click: () => h.updateSettings({ askClaude: { ...settings.askClaude, model: m } }),
          })),
        },
        {
          label: "Show What Claude Changes",
          type: "checkbox",
          checked: settings.askClaude.showActivity,
          click: (item) => h.updateSettings({ askClaude: { ...settings.askClaude, showActivity: item.checked } }),
        },
        {
          label: "Follow Claude's Changes",
          type: "checkbox",
          checked: settings.askClaude.follow,
          click: (item) => h.updateSettings({ askClaude: { ...settings.askClaude, follow: item.checked } }),
        },
        { type: "separator" },
        { label: "Command Line & Claude Code…", click: cmd({ type: "setup" }) },
      ],
    },
    {
      label: "Window",
      submenu: [
        { label: "Next Tab", accelerator: "Ctrl+Tab", click: cmd({ type: "nextTab" }) },
        { label: "Previous Tab", accelerator: "Ctrl+Shift+Tab", click: cmd({ type: "prevTab" }) },
        ...Array.from({ length: 9 }, (_, i) => ({
          label: `Tab ${i + 1}`,
          accelerator: `CmdOrCtrl+${i + 1}`,
          click: cmd({ type: "selectTab", index: i }),
          visible: false,
        })),
        { type: "separator" },
        { role: "minimize" },
        ...(isMac ? [{ role: "front" as const }] : []),
      ],
    },
    {
      role: "help",
      submenu: [
        { label: "mydraw Features and Shortcuts…", click: cmd({ type: "help" }) },
        { label: "Check for Updates…", click: cmd({ type: "checkUpdates" }) },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
