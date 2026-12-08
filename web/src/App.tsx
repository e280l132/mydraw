import { CTX_MARK, ctxItem, ctxSeparator, ctxSubmenu, tidySeparators } from "./ctxMenu";
import { forgetFolds, foldZone, isOverChevron, syncFolds, unfoldEverything, zoneFoldDown } from "./zoneFoldOps";
import { refreshSequences, showSequence } from "./sequenceOps";
import { createSwimlanes, forgetSwimlanes, laneOp, selectedLane, syncSwimlanes } from "./swimlaneOps";
import {
  CaptureUpdateAction,
  Excalidraw,
  isElementLink,
  convertToExcalidrawElements,
  getCommonBounds,
  restoreAppState,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types";
import { MY_STENCILS, type LibraryIndex, type LibraryItem } from "../../shared/library";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { safeFileName, titleFromPath } from "../../shared/names";
import { debounceDelay } from "../../shared/debounce";
import type { DrawingStyle, MenuCommand, OpenedFile, Settings } from "../../shared/types";
import { AppMenu, type MenuPanels } from "./AppMenu";
import { getUiState, setUiState } from "./uiStateStore";
import { drawingStyleAppState } from "./drawingStyle";
import { insertSketchOf, lookOfSetting, storedIconSketch } from "../../shared/iconSketch";
import { captionFontId, captionsOf } from "./library/captionFont";
import { fontNameById } from "./fontRegistry";
import { ExportDialog, loadExportOptions } from "./ExportDialog";
import { CommandPalette } from "./CommandPalette";
import { FindReplace } from "./FindReplace";
import { PagesPanel } from "./PagesPanel";
import { GridOverlay, type GridViewRef } from "./GridOverlay";
import { FlowOverlay, type FlowArrow } from "./FlowOverlay";
import { flowOf } from "../../shared/flow";
import { canvasStatusByTab, useCanvasHook, type CanvasHealth } from "./useCanvasHook";
import { GridPanel } from "./GridPanel";
import { darkImageStats } from "./darkImages";
import { attachSizeHost, runArrange, tagArrangeSection } from "./arrange";
import { SameSize } from "./SameSize";
import { matchSelectionSize, selectPick } from "./selectOps";
import { EditStyleDialog } from "./EditStyleDialog";
import { ReplaceDialog } from "./ReplaceDialog";
import { canReplaceSelection, replaceTarget, replaceUnits } from "./replaceShape";
import { editStyleTarget } from "./editStyle";
import type { El } from "./agent/sceneOps";
import { applyPanelOrder, installPanelDrag, setArranging } from "./panelOrder";
import { PanelFooter } from "./PanelFooter";
import { attachFineTuneHosts, FineTune, sameHosts, type FineTuneHosts } from "./FineTune";
import { attachStyleMoreHosts, sameMoreHosts, StyleMore, type StyleMoreHosts } from "./StyleMore";
import { snapSelectionToGrid } from "./gridOps";
import { keptNote } from "../../shared/pin";
import { layoutAs, relayout, tidyLayout } from "./tidyLayout";
import { selectionPinState, togglePinSelection } from "./pinOps";
import { PinMarks } from "./PinMarks";
import { AgentActivity } from "./AgentActivity";
import { TraceHud } from "./TraceHud";
import { FlowPlayer } from "./FlowPlayer";
import { FlowsPanel } from "./FlowsPanel";
import { endFlow, getFlowPlay, playFlow, refreshFlow } from "./flowPlay";
import { flowFromTrace, upsertFlow } from "../../shared/flows";
import { endTrace, getTrace, selectedTraceNodes, startTrace } from "./traceOps";
import { HIGHLIGHT_MS } from "../../shared/askClaude";
import { forgetTab, noteUserTouch, onUnseenChange, unseenTabs } from "./activityBus";
import { guideDataOf, paintGuides } from "./guidePaint";
import { DEFAULT_PAGE_VIEW } from "../../shared/canvasGuides";
import { Minimap } from "./Minimap";
import { Rulers } from "./Rulers";
import { ScaleDialog } from "./ScaleDialog";
import { MasterPageDialog } from "./MasterPageDialog";
import { setMasterInfo, syncMaster } from "./masterSync";
import { LayersPanel } from "./LayersPanel";
import { addLayer, forgetLayers, layerView, moveToLayer, refreshLayers, setActiveLayer, syncLayers } from "./layerOps";
import { DEFAULT_LAYER_ID, LAYER_KEY } from "../../shared/layers";
import { RulesDialog } from "./RulesDialog";
import { DataSourcesDialog } from "./DataSourcesDialog";
import { armDimension, measureSelection, selectionMeasure, syncDimensions } from "./dimensionOps";
import { isHidden, onPipelineChange, registerStage, stageIds, unregisterStage } from "./elementPipeline";
import { deselectHidden, repaint } from "./pipelineSync";
import { addPlaceholderToLabels, showTemplateWhileEditing, syncPlaceholders } from "./placeholderSync";
import { syncRules } from "./rulesSync";
import { addBadgeToNodes, clearBadges } from "./badgeOps";
import { setBadgeStencils } from "./badgeRender";
import { findStencil, libraryFileUrl } from "../../shared/library";
import { DATA_STATUS_EVENT, failedSource, registerDataLinks } from "./dataLinkSync";
import { diagramsIn } from "./agent/diagram";
import { idSetStage } from "../../shared/pipeline";
import { setGuides } from "./drawingMeta";
import { LayoutSection, diagramOf } from "./LayoutSection";
import { sc, typesCharacter } from "../../shared/shortcuts";
import { DEFAULT_GRID, type GridSettings } from "../../shared/grid";
import { InventoryDialog } from "./InventoryDialog";
import { HelpCenter } from "./HelpCenter";
import { SettingsDialog } from "./SettingsDialog";
import { Tour } from "./Tour";
import { Welcome } from "./Welcome";
import { pickTip } from "../../shared/tips";
import { HELP_EVENT } from "./helpEvent";
import { WhatsNew } from "./WhatsNew";
import { PopupMenu, type PopupRow } from "./PopupMenu";
import { APP_VERSION } from "../../shared/appVersion";
import { UpdateBanner } from "./UpdateBanner";
import { SetupDialog } from "./SetupDialog";
import { AskClaude, askRequest } from "./AskClaude";
import { askBusy, onAskFinished, startAsk, useAskState } from "./askRun";
import { insertPicture, pictureForClaude, selectedPicture } from "./imageToDiagram";
import { cleanUpSketch, freehandOf, recognizeNewStroke } from "./sketchCleanup";
import { ImportDialog } from "./ImportDialog";
import { QuickConnectSettingsDialog } from "./QuickConnectSettings";
import { FontsDialog } from "./FontsDialog";
import { DEFAULT_QUICK_CONNECT, IS_MAC_PLATFORM } from "../../shared/quickBindings";
import { VersionHistoryDialog } from "./VersionHistoryDialog";
import { PresentationMode } from "./PresentationMode";
import { LintPanel } from "./LintPanel";
import { CodePane } from "./CodePane";
import { PropertyTip } from "./PropertyTip";
import { QuickConnect } from "./QuickConnect";
import { StyleBrush } from "./StyleBrush";
import { brushParts, loadedLook, paintLook, pickUpSelection, setLoadedLook } from "./styleBrushOps";
import { listFrames } from "./exportImage";
import { fileLink } from "../../shared/links";
import { linkOwners, selectedIds, setSelectionLink } from "./uiActions";
import { buildPaletteItems } from "./paletteItems";
import { PacksDialog, RenameDialog, SaveStencilDialog } from "./library/dialogs";
import { addDrawingColor, LAYERS_EVENT, COMPONENTS_EVENT, DATA_EVENT, DRAFTS_EVENT, FLOWS_EVENT, getComponents, forkHistory, getFlows, getMeta, restoreHistory, RULES_EVENT, setFlows, setMeta } from "./drawingMeta";
import { addDraft, applyDraftTo, draftMetaFor, draftScene, draftSession, draftSessions, draftTabOf, findDraft, forgetDraftSession, removeDraft, startSession, storeDraft } from "./drafts";
import type { Resolution } from "../../shared/drafts";
import { emptyMeta, type DrawingMeta } from "../../shared/drawingMeta";
import { StyleSection } from "./StyleSection";
import { PropertiesSection } from "./PropertiesSection";
import { ToolbarExtras } from "./ToolbarExtras";
import { ZoneSection } from "./ZoneSection";
import { armZoneTool, editZoneTitle, zoneDrawDown } from "./zoneDraw";
import { commitZone, fitZone, kindTitle, removeZone, selectedZone, selectZoneContents, setZoneKind, syncZoneMembership, zoneAroundSelection } from "./zoneOps";
import { HAND_ZONE_KINDS } from "../../shared/zoneMembership";
import { LAYOUT_KINDS } from "../../shared/layoutKinds";
import { isZoneKind } from "../../shared/zoneKinds";
import { followZones, type Positions } from "./zoneFollow";
import { pinDragStats, setPinDragScenes } from "./pinDrag";
import { isOverZoneTitle, relockZones, zoneTitleClick } from "./zoneEdit";
import { ShadowSection } from "./ShadowSection";
import { JumpSection } from "./JumpSection";
import { FlowSection } from "./FlowSection";
import { newAutoJumpTracker, setJumpsEverywhere, syncAutoJumps, jumpsLabel, type AutoJumpTracker } from "./autoJumps";
import { getJumps, JUMPS_EVENT } from "./drawingMeta";
import { IconStyleSection } from "./IconStyleSection";
import { newTracker, stampNewShadows, type NewShadowTracker } from "./shadowOps";
import { newPatternTracker, pinPatterns, type PatternTracker } from "./fillPatternOps";
import { colorOfElement, elementAt } from "./library/pickColor";
import { actionFor, runEditorAction, setActions } from "./actionOps";
import { IconRecolorSession, NO_ICONS, iconSelection, recolorSelectedIcons, type IconSelection } from "./library/iconColor";
import { COMPONENT_DRAG_TYPE, STENCIL_DRAG_TYPE, StencilPanel } from "./library/StencilPanel";
import { ComponentEditBar, ComponentNameDialog } from "./ComponentEdit";
import { DraftBar, DraftsDialog } from "./DraftBar";
import { createComponent, deleteComponent, detachInstances, dropEdit, instancesOfIds, placeComponent, renameComponent, selectAllInstances, selectedIds as selectedIdList, startEdit, stencilCopy } from "./componentOps";
import { findComponent } from "../../shared/components";
import { insertTable, syncTables, tableOp, tableOfElement, tableText, modelOf, selectedCells, type CellTarget } from "./tableOps";
import { cellAtPoint, pasteTable, tableBorderCursor, tableBorderDown, tableDoubleClick, tableEditKey, tableCellDown } from "./tableEdit";
import { inventoryEntries } from "../../shared/inventory";
import { extractGraph } from "../../shared/sceneGraph";
import { applyPanelPinned, loadPanelPinned } from "./panelPin";
import { attachTextStyleHost, TextStyle } from "./TextStyle";
import { toggleTextStyle } from "./textStyleOps";
import {
  insertStencil,
  loadStencil,
  selectionForStencil,
  drawingForTemplate,
  type StencilContent,
} from "./library/stencilContent";
import { saveDocument, savedMessage } from "./docSave";
import { DEFAULT_EXPORT_OPTIONS, renderClipboard, renderExport, type ExportFormat, type ExportOptions } from "./exportImage";
import { customFonts, fontIdByName, fontStatus, usedFontFamilies } from "./fontRegistry";
import { apiSceneHash, parseDrawing, prepareSerialize, sceneHash, serializeScene, type LoadedScene } from "./scene";
import { TabBar, type TabInfo } from "./TabBar";
import { createAgentExecutor } from "./agent/executor";
import { drawioToScene } from "./drawioImport";
import type { AgentReply } from "../../shared/agent";
import { COMMANDS, command, patchedSetting, toggledSetting } from "../../shared/commands";
import { ZONE_KIND_GROUPS } from "../../shared/menuTree";
import { routeArrowsAround } from "./linkOps";
import { addLegend } from "./legendOps";
import { selectionInfo } from "./selectionInfo";

const bridge = window.mydraw;

const AUTOSAVE_DELAY = 1500;
const RECOVERY_DELAY = 2000;
/** Autosave and the recovery copy run at least this often while changes keep coming. */
const SAVE_MAX_WAIT = 10_000;
/** "Keep an image up to date": how long after an autosave the image is rendered (sooner on window blur). */
const IMAGE_DELAY = 15_000;
/** Baseline for tabs restored after a crash: never equal to a real hash, so they stay dirty until saved. */
const RECOVERED = "recovered";

interface Tab extends TabInfo {
  initialData: ExcalidrawInitialDataState;
  /** History id and custom colors read from the file; applied when the tab's Excalidraw API arrives. */
  meta?: DrawingMeta;
  /** Created by an agent: never silently replaced by the next opened file (the agent holds its id). */
  keep?: boolean;
  /** Set when the file changed on disk while this tab had unsaved edits. */
  conflict: OpenedFile | null;
}

const UI_OPTIONS = {
  canvasActions: {
    loadScene: false,
    saveToActiveFile: false,
    export: false as const,
    saveAsImage: false,
    toggleTheme: null,
  },
};

const newId = () => crypto.randomUUID().replace(/-/g, "");

let untitledCount = 0;
function nextUntitled(): string {
  untitledCount += 1;
  return untitledCount === 1 ? "Untitled" : `Untitled ${untitledCount}`;
}

function initialDataFor(scene: Pick<LoadedScene, "elements" | "appState" | "files"> | null, style: DrawingStyle): ExcalidrawInitialDataState {
  return {
    elements: scene?.elements ?? [],
    appState: { viewBackgroundColor: "#ffffff", ...scene?.appState, ...drawingStyleAppState(style) },
    files: scene?.files ?? {},
    scrollToContent: true,
  };
}

function useSystemTheme(): "light" | "dark" {
  const query = "(prefers-color-scheme: dark)";
  const [dark, setDark] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return dark ? "dark" : "light";
}

interface DrawingViewProps {
  tab: Tab;
  /** Style panel pinned: a change must re-render Excalidraw's UI. */
  pinned: boolean;
  hidden: boolean;
  theme: "light" | "dark";
  settings: Settings | null;
  grid: GridSettings;
  onApi(id: string, api: ExcalidrawImperativeAPI): void;
  onChange(id: string, elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles): void;
  onCommand(cmd: MenuCommand): void;
  onResolveConflict(id: string, reload: boolean): void;
  onOpenLink(id: string, link: string): void;
  onGridHealth(id: string, h: CanvasHealth): void;
}

const GRID_OFF = { ...DEFAULT_GRID, enabled: false };

/** At most one contextual tip in this time. */
const TIP_GAP_MS = 3 * 60_000;

const DrawingView = memo(function DrawingView({
  tab,
  hidden,
  theme,
  settings,
  grid,
  onApi,
  onChange,
  onCommand,
  onResolveConflict,
  onOpenLink,
  onGridHealth,
  pinned,
}: DrawingViewProps) {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const layoutGrid = useCanvasHook({
    tabId: tab.id,
    grid,
    pageView: settings?.pageView,
    hidden,
    theme,
    apiRef,
    rootRef,
    onExternalToggle: () => onCommand({ type: "toggleGrid" }),
    onHealth: (h) => onGridHealth(tab.id, h),
  });
  // Scroll/zoom for the fallback grid overlay; written on every change, painted without a React render.
  const gridView: GridViewRef = useRef({ scrollX: 0, scrollY: 0, zoom: 1 });
  const gridRedraw = useRef<() => void>(() => {});
  const registerGridRedraw = useCallback((fn: () => void) => void (gridRedraw.current = fn), []);
  // Flow animation (item 27): the arrows the overlay animates, refreshed on every change.
  const flowArrows = useRef<readonly FlowArrow[]>([]);
  const flowRedraw = useRef<() => void>(() => {});
  const registerFlowRedraw = useCallback((fn: () => void) => void (flowRedraw.current = fn), []);
  // Fallback overlay: page view sheets and guides too (painted over the shapes there).
  const pageViewKey = JSON.stringify(settings?.pageView ?? null);
  const overlayGuides = useCallback(
    (ctx: CanvasRenderingContext2D, view: { scrollX: number; scrollY: number; zoom: number; width: number; height: number }, dpr: number) => {
      const api = apiRef.current;
      if (api) paintGuides(ctx, view, guideDataOf(api, JSON.parse(pageViewKey) ?? DEFAULT_PAGE_VIEW), dpr);
    },
    [pageViewKey],
  );
  useEffect(() => {
    if (!hidden) apiRef.current?.refresh();
  }, [hidden]);

  return (
    <div ref={rootRef} className="md-drawing" data-md-tab={tab.id} style={{ display: hidden ? "none" : undefined }}>
      {tab.conflict && (
        <div className="md-banner">
          <span>“{tab.title}” changed on disk while you had unsaved edits.</span>
          <button onClick={() => onResolveConflict(tab.id, true)}>Reload from disk</button>
          <button onClick={() => onResolveConflict(tab.id, false)}>Keep my version</button>
        </div>
      )}
      <div className="md-canvas">
        <Excalidraw
          excalidrawAPI={(api) => {
            apiRef.current = api;
            onApi(tab.id, api);
          }}
          initialData={tab.initialData}
          onChange={(elements, appState, files) => {
            layoutGrid.onSceneChange(appState);
            const flowing = elements.filter((e) => e.type === "arrow" && !e.isDeleted && flowOf(e) && !isHidden(e as never)) as unknown as FlowArrow[];
            if (flowing.length || flowArrows.current.length) {
              flowArrows.current = flowing;
              flowRedraw.current();
            }
            const v = gridView.current;
            if (v.scrollX !== appState.scrollX || v.scrollY !== appState.scrollY || v.zoom !== appState.zoom.value) {
              gridView.current = { scrollX: appState.scrollX, scrollY: appState.scrollY, zoom: appState.zoom.value };
              gridRedraw.current();
            }
            onChange(tab.id, elements, appState, files);
          }}
          onLinkOpen={(element, event) => {
            // Drill-down links open through the main process (web address -> browser, .excalidraw -> tab).
            // Links to elements inside the drawing stay with Excalidraw.
            if (!element.link || isElementLink(element.link)) return;
            event.preventDefault();
            onOpenLink(tab.id, element.link);
          }}
          theme={theme}
          name={tab.title}
          UIOptions={UI_OPTIONS}
        >
          {/* `pinned` only re-renders Excalidraw's LayerUI (it re-renders on new children), so a
              pinned style panel shows at once (scripts/excalidrawPatch.mjs reads the flag). */}
          <AppMenu settings={settings} onCommand={onCommand} pinned={pinned} />
          <Welcome onCommand={onCommand} />
        </Excalidraw>
        <GridOverlay grid={layoutGrid.overlay ? grid : GRID_OFF} viewRef={gridView} registerRedraw={registerGridRedraw} extras={layoutGrid.overlay ? overlayGuides : undefined} />
        <FlowOverlay arrows={flowArrows} viewRef={gridView} dark={theme === "dark"} active={!hidden} registerRedraw={registerFlowRedraw} />
      </div>
    </div>
  );
});

export function App() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveIdState] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat | undefined>(undefined);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  /** Help Center topic to open at (undefined = the start page). */
  const [helpTopic, setHelpTopic] = useState<string | undefined>(undefined);
  /** Text typed into the palette when it opens ("Template: "). */
  const [paletteQuery, setPaletteQuery] = useState("");
  const [importTab, setImportTab] = useState<"infra" | undefined>(undefined);
  /** Getting-started tour: the step shown (null = closed). */
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Right-click menu of a tab. */
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  /** First launch: the tour waits until the Set up window is closed. */
  const tourPending = useRef(false);
  const [setupOpen, setSetupOpen] = useState(false);
  /** The Set up window shows only the Applications step (first launch from the wrong place). */
  const [setupMoveOnly, setSetupMoveOnly] = useState(false);
  /** Why the app should be moved, when the user closed the Set up window without moving it. */
  const [moveBanner, setMoveBanner] = useState<string | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const askOpenRef = useRef(false);
  askOpenRef.current = askOpen;
  const askStatus = useAskState().status;
  const [importOpen, setImportOpen] = useState(false);
  const [styleEditing, setStyleEditing] = useState<El | null>(null);
  const [replacing, setReplacing] = useState(false);
  /** Components (item 19): the Create component dialog (its suggested name), and a tick when a drawing's components change. */
  const [componentNaming, setComponentNaming] = useState<string | null>(null);
  const [componentsTick, setComponentsTick] = useState(0);
  const [scaleOpen, setScaleOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [masterOpen, setMasterOpen] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  // Show what Claude is changing (item 15): tabs Claude changed while they were not shown get a dot.
  const [agentTabs, setAgentTabs] = useState<string[]>([]);
  useEffect(() => onUnseenChange(() => setAgentTabs(unseenTabs())), []);
  // Live data (item 12): the tabs whose data sources failed, shown as ⚠ on the tab.
  const [dataErrors, setDataErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    const on = () => {
      const next: Record<string, string> = {};
      for (const [id, a] of apis.current) {
        const bad = failedSource(a);
        if (bad) next[id] = bad;
      }
      setDataErrors((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    };
    window.addEventListener(DATA_STATUS_EVENT, on);
    window.addEventListener(DATA_EVENT, on);
    return () => {
      window.removeEventListener(DATA_STATUS_EVENT, on);
      window.removeEventListener(DATA_EVENT, on);
    };
  }, []);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [fontsOpen, setFontsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  /** Drafts dialog (item 31): the drawing tab it lists, or null. */
  const [draftsFor, setDraftsFor] = useState<string | null>(null);
  const [historyNameFirst, setHistoryNameFirst] = useState(false);
  const [presenting, setPresenting] = useState(false);
  /** Style brush (Copy look) is painting on the active tab. */
  const [brushing, setBrushing] = useState(false);
  // The brush paints on the tab it was loaded on: switching tabs puts it down.
  useEffect(() => setBrushing(false), [activeId]);
  // A trace is view state of one drawing: switching tabs ends it.
  useEffect(() => {
    if (getTrace() && getTrace()!.tabId !== activeId) endTrace();
    if (getFlowPlay() && getFlowPlay()!.tabId !== activeId) endFlow(false);
  }, [activeId]);
  // Flows (item 29): the panel, and a flow presented as slides.
  const [flowsOpen, setFlowsOpen] = useState(() => localStorage.getItem("mydraw.flowsPanel") === "1");
  const setFlowsPanel = useCallback((open: boolean) => {
    localStorage.setItem("mydraw.flowsPanel", open ? "1" : "0");
    setFlowsOpen(open);
  }, []);
  const [presentFlow, setPresentFlow] = useState<string | null>(null);
  // Menu commands for handlers set up before onCommand exists (the context menu).
  const onCommandRef = useRef<(cmd: MenuCommand) => unknown>(() => undefined);
  useEffect(() => {
    if (presenting) bridge.setFullScreen(true);
    return () => {
      if (presenting) bridge.setFullScreen(false);
    };
  }, [presenting]);
  useEffect(() => bridge.onPresentationEnded(() => setPresenting(false)), []);
  const [pagesOpen, setPagesOpen] = useState(() => localStorage.getItem("mydraw.pagesOpen") === "1");
  const togglePages = useCallback(() => {
    setPagesOpen((v) => {
      localStorage.setItem("mydraw.pagesOpen", v ? "0" : "1");
      return !v;
    });
  }, []);
  const [lintOpen, setLintOpen] = useState(() => localStorage.getItem("mydraw.lintOpen") === "1");
  const toggleLint = useCallback(() => {
    setLintOpen((v) => {
      localStorage.setItem("mydraw.lintOpen", v ? "0" : "1");
      return !v;
    });
  }, []);
  const [gridHealth, setGridHealth] = useState<Record<string, CanvasHealth>>({});
  const onGridHealth = useCallback((id: string, h: CanvasHealth) => setGridHealth((m) => ({ ...m, [id]: h })), []);
  const [gridPanelOpen, setGridPanelOpen] = useState(() => localStorage.getItem("mydraw.gridPanel") === "1");
  const setGridPanel = useCallback((open: boolean) => {
    localStorage.setItem("mydraw.gridPanel", open ? "1" : "0");
    setGridPanelOpen(open);
  }, []);
  const paletteOpenRef = useRef(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const systemTheme = useSystemTheme();
  const theme = !settings || settings.theme === "system" ? systemTheme : settings.theme;
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [libraryIndex, setLibraryIndex] = useState<LibraryIndex | null>(null);
  const [panelOpen, setPanelOpen] = useState(() => localStorage.getItem("mydraw.panelOpen") !== "0");
  const [panelPinned, setPanelPinned] = useState(loadPanelPinned);
  useEffect(() => {
    globalThis.__mydrawPinPanel = panelPinned;
  }, [panelPinned]);
  const togglePinPanel = useCallback(() => {
    setPanelPinned((v) => {
      applyPanelPinned(!v, apis.current.values());
      return !v;
    });
  }, []);
  const [codeOpen, setCodeOpen] = useState(() => localStorage.getItem("mydraw.codePane") === "1");
  const toggleCodePane = useCallback(() => {
    setCodeOpen((v) => {
      localStorage.setItem("mydraw.codePane", v ? "0" : "1");
      return !v;
    });
  }, []);
  const [minimapOpen, setMinimapOpen] = useState(() => localStorage.getItem("mydraw.minimap") === "1");
  const toggleMinimap = useCallback(() => {
    setMinimapOpen((v) => {
      localStorage.setItem("mydraw.minimap", v ? "0" : "1");
      return !v;
    });
  }, []);
  const [layersOpen, setLayersOpen] = useState(() => localStorage.getItem("mydraw.layersPanel") === "1");
  const toggleLayers = useCallback(() => {
    setLayersOpen((v) => {
      localStorage.setItem("mydraw.layersPanel", v ? "0" : "1");
      return !v;
    });
  }, []);
  const [addLabels, setAddLabels] = useState(() => localStorage.getItem("mydraw.addLabels") !== "0");
  const [saveSelection, setSaveSelection] = useState<(StencilContent & { suggestedName: string; template?: boolean }) | null>(null);
  const [renaming, setRenaming] = useState<LibraryItem | null>(null);
  const [packsOpen, setPacksOpen] = useState(false);
  const [icons, setIcons] = useState<IconSelection>(NO_ICONS);
  // Custom colors of the ACTIVE drawing: they are saved inside its file, so they travel with it.
  const [palette, setPalette] = useState<string[]>([]);
  const customColor = palette[0] ?? null;
  const setCustomColor = useCallback((hex: string) => {
    const api = apis.current.get(activeRef.current);
    if (api) setPalette([...addDrawingColor(api, hex)]);
  }, []);
  const [picking, setPicking] = useState(false);
  const iconsKey = useRef("");
  const selKey = useRef("");
  const zonePositions = useRef(new Map<string, Positions>());
  // Default shadow for shapes the user draws (Shadow section with nothing selected).
  const shadowTrackers = useRef(new Map<string, NewShadowTracker>());
  // Sketch cleanup (item 18): the pen stroke being drawn per tab, recognised once it is finished.
  const penStrokes = useRef(new Map<string, string>());
  const jumpTrackers = useRef(new Map<string, AutoJumpTracker>());
  const patternTrackers = useRef(new Map<string, PatternTracker>());
  const [selTick, setSelTick] = useState(0);
  // Selection + any change to a selected element (version): fine-tune sliders, Properties section.
  const tuneKey = useRef("");
  const [tuneTick, setTuneTick] = useState(0);
  const [ftHosts, setFtHosts] = useState<FineTuneHosts>({});
  const [moreHosts, setMoreHosts] = useState<StyleMoreHosts>({});
  const [textStyleHost, setTextStyleHost] = useState<HTMLElement | null>(null);
  const [sizeHost, setSizeHost] = useState<HTMLElement | null>(null);

  // Refs hold the latest values for callbacks fired by Excalidraw, IPC and timers.
  const tabsRef = useRef<Tab[]>([]);
  const activeRef = useRef("");
  const settingsRef = useRef<Settings | null>(null);
  const apis = useRef(new Map<string, ExcalidrawImperativeAPI>());
  // "Line jumps everywhere" of the active drawing (its meta), for the menu's check row.
  const [jumpsTick, setJumpsTick] = useState(0);
  useEffect(() => {
    const on = () => setJumpsTick((n) => n + 1);
    window.addEventListener(JUMPS_EVENT, on);
    return () => window.removeEventListener(JUMPS_EVENT, on);
  }, []);
  const menuPanels = useMemo<MenuPanels>(
    () => {
      const api = apis.current.get(activeId);
      return { stencils: panelOpen, pages: pagesOpen, lint: lintOpen, pinned: panelPinned, minimap: minimapOpen, layers: layersOpen, code: codeOpen, jumps: !!(api && getJumps(api)) };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [panelOpen, pagesOpen, lintOpen, panelPinned, minimapOpen, layersOpen, codeOpen, activeId, jumpsTick],
  );
  const dataLinks = useRef(new Map<string, () => void>());
  // Pinned units stay put when dragged or nudged (web/src/pinDrag.ts looks the drawing up here).
  useEffect(() => setPinDragScenes(() => apis.current.values()), []);
  const baselines = useRef(new Map<string, string>());
  const timers = useRef(new Map<string, { autosave?: number; recovery?: number; autosaveSince?: number; recoverySince?: number }>());
  const saveChains = useRef(new Map<string, Promise<boolean>>());
  const started = useRef(false);
  const libraryRef = useRef<LibraryIndex | null>(null);
  const addLabelsRef = useRef(addLabels);
  addLabelsRef.current = addLabels;

  const commitTabs = useCallback((update: (prev: Tab[]) => Tab[]) => {
    tabsRef.current = update(tabsRef.current);
    setTabs(tabsRef.current);
  }, []);
  const patchTab = useCallback(
    (id: string, patch: Partial<Tab>) => commitTabs((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t))),
    [commitTabs],
  );
  const getTab = (id: string) => tabsRef.current.find((t) => t.id === id);
  // ---------- drafts (item 31): a draft tab's changes go into its drawing's meta ----------
  const draftTimers = useRef(new Map<string, number>());
  /** Store a draft tab's changes in its drawing now. */
  const flushDraft = (tabId: string) => {
    window.clearTimeout(draftTimers.current.get(tabId));
    draftTimers.current.delete(tabId);
    const s = draftSession(tabId);
    const parent = s && apis.current.get(s.parent);
    const own = apis.current.get(tabId);
    if (s && parent && own && !own.getAppState().isLoading) storeDraft(tabId, parent, own);
  };
  const scheduleDraftStore = (tabId: string) => {
    window.clearTimeout(draftTimers.current.get(tabId));
    draftTimers.current.set(
      tabId,
      window.setTimeout(() => flushDraft(tabId), 600),
    );
  };
  const setActive = useCallback((id: string) => {
    if (activeRef.current !== id && draftSession(activeRef.current)) flushDraft(activeRef.current);
    activeRef.current = id;
    setActiveIdState(id);
    iconsKey.current = "";
    setIcons(NO_ICONS);
    const api = apis.current.get(id);
    setPalette(api ? [...getMeta(api).palette] : []);
  }, []);

  const showToast = useCallback((text: string, error = false) => setToast({ text, error }), []);
  // A Claude run carries on when its box is closed: say when it ends.
  useEffect(
    () =>
      onAskFinished((s) => {
        if (askOpenRef.current) return;
        if (s.status === "done" && s.mode === "document") showToast("Claude: the document is ready. Open the Ask box to save it.");
        else if (s.status === "done") showToast(`Claude: ${s.result.split("\n")[0].slice(0, 160)}`);
        else if (s.status === "failed") showToast(`Claude: ${s.result.slice(0, 160)}`, true);
      }),
    [showToast],
  );
  const getActiveApi = useCallback(() => apis.current.get(activeRef.current), []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.error ? 8000 : 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const clearTimers = (id: string) => {
    const t = timers.current.get(id);
    if (t) {
      window.clearTimeout(t.autosave);
      window.clearTimeout(t.recovery);
    }
    timers.current.delete(id);
  };

  // ---------- saving ----------

  /** Per-file setting: also write a PNG/SVG next to the saved drawing. Never fails the save. */
  const autoExport = useCallback(
    async (api: ExcalidrawImperativeAPI, filePath: string, now?: "png" | "svg") => {
      const format = now ?? settingsRef.current?.autoExport[filePath];
      if (!format || !api.getSceneElements().length) return;
      try {
        const out = await renderExport(api, { ...loadExportOptions(), format, scope: "all" });
        await bridge.autoExportFile({ path: filePath, extension: format, data: out.data });
      } catch (e) {
        showToast(`Auto-export failed: ${(e as Error).message}`, true);
      }
    },
    [showToast],
  );

  // Rendering the image is the heavy part of a save, so an autosave only marks it stale.
  const staleImages = useRef(new Map<string, { path: string; timer: number }>());
  const imageWrites = useRef(new Map<string, Promise<void>>());

  /** Write a tab's stale image now. Resolves once every image write of that tab is done. */
  const flushImage = useCallback(
    (id: string): Promise<void> => {
      const stale = staleImages.current.get(id);
      const api = apis.current.get(id);
      let chain = imageWrites.current.get(id) ?? Promise.resolve();
      if (stale) {
        window.clearTimeout(stale.timer);
        staleImages.current.delete(id);
        if (api) {
          chain = chain.then(() => autoExport(api, stale.path));
          imageWrites.current.set(id, chain);
        }
      }
      return chain;
    },
    [autoExport],
  );

  /**
   * The image renders the live canvas, so it is only written while that matches the file: a tab with
   * unsaved (maybe never-to-be-saved) edits waits; its next save marks the image stale again.
   */
  const flushSavedImage = useCallback(
    (id: string): Promise<void> => (getTab(id)?.dirty ? Promise.resolve() : flushImage(id)),
    [flushImage],
  );

  const markImageStale = useCallback(
    (id: string, path: string) => {
      window.clearTimeout(staleImages.current.get(id)?.timer);
      if (!settingsRef.current?.autoExport[path]) return;
      staleImages.current.set(id, { path, timer: window.setTimeout(() => void flushSavedImage(id), IMAGE_DELAY) });
    },
    [flushSavedImage],
  );

  // Switching to another app is when the image gets looked at.
  useEffect(() => {
    const onBlur = () => {
      for (const id of [...staleImages.current.keys()]) void flushSavedImage(id);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [flushSavedImage]);

  const doSave = useCallback(
    async (id: string, saveAs: boolean, auto: boolean): Promise<boolean> => {
      const tab = getTab(id);
      const api = apis.current.get(id);
      if (!tab || !api) return false;
      const t = timers.current.get(id);
      if (t) {
        window.clearTimeout(t.autosave);
        t.autosaveSince = undefined;
      }
      // An autosave queued before a conflict showed up, or before autosave was turned off, writes nothing.
      if (auto && (tab.conflict || !settingsRef.current?.autosave || !tab.filePath)) return false;
      if (saveAs) await flushImage(id); // the old file's image

      // A copy made by Save As gets its own version history (restored if the user cancels).
      const oldHistory = saveAs && tab.filePath ? forkHistory(api) : undefined;
      const forked = saveAs && !!tab.filePath;
      let filePath = tab.filePath;
      let hash: string;
      try {
        await prepareSerialize(api); // font files the drawing embeds
        const content = serializeScene(api);
        hash = apiSceneHash(api);
        if (!filePath || saveAs) {
          const chosen = await bridge.saveFileAs(safeFileName(tab.title), content);
          if (!chosen) {
            if (forked) restoreHistory(api, oldHistory);
            return false;
          }
          if (tab.filePath && tab.filePath !== chosen) void bridge.unwatchFile(tab.filePath);
          filePath = chosen;
        } else {
          // False: another program changed the file first; main reports it as a conflict.
          if (!(await bridge.saveFile(filePath, content, auto))) return false;
        }
      } catch (e) {
        if (forked) restoreHistory(api, oldHistory);
        showToast(`Save failed: ${(e as Error).message}`, true);
        return false;
      }
      baselines.current.set(id, hash);
      // Edits made while the save was in flight keep the tab dirty.
      const unchanged = apiSceneHash(api) === hash;
      patchTab(id, { filePath, title: titleFromPath(filePath), dirty: !unchanged, conflict: null });
      if (unchanged) void bridge.deleteRecovery(id);
      void bridge.watchFile(filePath);
      markImageStale(id, filePath);
      // Awaited: closing the tab or quitting right after a save must not lose the image.
      if (!auto) await flushImage(id);
      return true;
    },
    [flushImage, markImageStale, patchTab, showToast],
  );

  /** Saves for one tab run one after another, never in parallel. */
  const save = useCallback(
    (id: string, saveAs = false, auto = false): Promise<boolean> => {
      const prev = saveChains.current.get(id) ?? Promise.resolve(true);
      // A save that failed must not block the ones after it.
      const next = prev.catch(() => false).then(() => doSave(id, saveAs, auto));
      saveChains.current.set(id, next);
      return next;
    },
    [doSave],
  );

  const writeRecoveryNow = useCallback((id: string) => {
    const tab = getTab(id);
    const api = apis.current.get(id);
    if (!tab || !api || !tab.dirty) return;
    void prepareSerialize(api).then(() =>
      bridge.writeRecovery({
        tabId: id,
        filePath: tab.filePath,
        title: tab.title,
        content: serializeScene(api),
        savedAt: Date.now(),
      }),
    );
  }, []);

  const scheduleBackground = useCallback(
    (id: string) => {
      const tab = getTab(id);
      if (!tab) return;
      const t = timers.current.get(id) ?? {};
      const now = Date.now();
      window.clearTimeout(t.recovery);
      t.recoverySince ??= now;
      t.recovery = window.setTimeout(
        () => {
          t.recoverySince = undefined;
          writeRecoveryNow(id);
        },
        debounceDelay(t.recoverySince, now, RECOVERY_DELAY, SAVE_MAX_WAIT),
      );
      window.clearTimeout(t.autosave);
      if (settingsRef.current?.autosave && tab.filePath && !tab.conflict) {
        t.autosaveSince ??= now;
        t.autosave = window.setTimeout(() => void save(id, false, true), debounceDelay(t.autosaveSince, now, AUTOSAVE_DELAY, SAVE_MAX_WAIT));
      } else t.autosaveSince = undefined;
      timers.current.set(id, t);
    },
    [save, writeRecoveryNow],
  );

  // ---------- Excalidraw callbacks ----------

  const onApi = useCallback((id: string, api: ExcalidrawImperativeAPI) => {
    apis.current.set(id, api);
    const meta = getTab(id)?.meta;
    if (meta) setMeta(api, meta);
    // Live data sources (item 12): relative paths resolve from the tab's file.
    dataLinks.current.get(id)?.();
    dataLinks.current.set(id, registerDataLinks(api, () => tabsRef.current.find((t) => t.id === id)?.filePath ?? null));
    if (id === activeRef.current) setPalette([...getMeta(api).palette]);
    const t = getTab(id);
    if (t) setMasterInfo(api, { file: t.filePath ? (t.filePath.split(/[\\/]/).pop() ?? t.title) : t.title, version: "" });
  }, []);

  const onChange = useCallback(
    (id: string, elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      if (appState.isLoading) return;
      noteUserTouch(id, appState);
      const zoneApi = apis.current.get(id);
      if (zoneApi) zonePositions.current.set(id, followZones(zoneApi, zonePositions.current.get(id), elements, appState));
      if (zoneApi) relockZones(zoneApi, elements, appState);
      // Zones by hand: shapes dropped into / dragged out of a zone join / leave it.
      if (zoneApi) syncZoneMembership(zoneApi, elements as never, appState);
      if (zoneApi) syncFolds(zoneApi, elements);
      // Swimlanes (item 24): pools stay tiled after a lane is resized, dragged, folded or deleted.
      if (zoneApi) syncSwimlanes(zoneApi, elements, appState);
      if (zoneApi) {
        let tr = shadowTrackers.current.get(id);
        if (!tr) shadowTrackers.current.set(id, (tr = newTracker()));
        stampNewShadows(zoneApi, tr, elements, appState);
        let jt = jumpTrackers.current.get(id);
        if (!jt) jumpTrackers.current.set(id, (jt = newAutoJumpTracker()));
        syncAutoJumps(zoneApi, jt, elements, appState);
        let pt = patternTrackers.current.get(id);
        if (!pt) patternTrackers.current.set(id, (pt = newPatternTracker()));
        pinPatterns(zoneApi, pt, elements);
        syncDimensions(zoneApi, elements, appState);
        syncLayers(zoneApi, elements, appState);
        deselectHidden(zoneApi, elements, appState);
        syncPlaceholders(zoneApi, elements, appState);
        syncTables(zoneApi, elements, appState);
        syncMaster(zoneApi, elements, appState);
        syncRules(zoneApi, elements, appState.cursorButton === "down");
        showTemplateWhileEditing(id, elements, appState);
        // Recognise shapes while drawing: a finished pen stroke that is clearly a shape becomes it
        // (its own undo step after the stroke's, so ⌘Z brings the stroke back).
        const drawing = appState.newElement?.type === "freedraw" ? appState.newElement.id : null;
        const pending = penStrokes.current.get(id);
        if (drawing) penStrokes.current.set(id, drawing);
        else if (pending) {
          penStrokes.current.delete(id);
          if (settingsRef.current?.recognizeShapes) {
            setTimeout(() => {
              const el = zoneApi.getSceneElements().find((e) => e.id === pending && e.type === "freedraw");
              if (el) recognizeNewStroke(zoneApi, el as never);
            }, 0);
          }
        }
      }
      if (id === activeRef.current) {
        const sel = appState.viewModeEnabled ? NO_ICONS : iconSelection(elements, appState, files);
        const sk = Object.keys(appState.selectedElementIds).sort().join(",");
        if (sk !== selKey.current) {
          selKey.current = sk;
          setSelTick((n) => n + 1);
        }
        const editingId = appState.editingTextElement?.id ?? "";
        const tk =
          elements
            // a selected shape's label too: the font size slider reads its size
            .filter((e) => appState.selectedElementIds[e.id] || e.id === editingId || (e.type === "text" && e.containerId && appState.selectedElementIds[e.containerId]))
            .map((e) => `${e.id}:${e.version}`)
            .join(",") + (editingId ? `|edit:${editingId}` : "");
        if (tk !== tuneKey.current) {
          tuneKey.current = tk;
          setTuneTick((n) => n + 1);
        }
        const key = `${sel.count}:${sel.raster}:${sel.color}`;
        if (key !== iconsKey.current) {
          iconsKey.current = key;
          setIcons(sel);
        }
      }
      const hash = sceneHash(elements, appState);
      const base = baselines.current.get(id);
      if (base === undefined) {
        // First change event after the scene loaded: this is the saved state.
        baselines.current.set(id, hash);
        return;
      }
      const dirty = hash !== base;
      const tab = getTab(id);
      if (!tab) return;
      // A draft tab is never unsaved itself: its changes go into its drawing (which then is).
      if (tab.draft) {
        if (dirty) scheduleDraftStore(id);
        return;
      }
      if (tab.dirty !== dirty) patchTab(id, { dirty });
      if (dirty) scheduleBackground(id);
    },
    [patchTab, scheduleBackground],
  );

  // ---------- stencils ----------

  const insertSketchKey = settings ? JSON.stringify(insertSketchOf(settings)) : "null";
  /** What a stencil inserted now looks like (null = original); the panel previews follow it. */
  const insertSketch = useMemo(() => JSON.parse(insertSketchKey) as ReturnType<typeof insertSketchOf>, [insertSketchKey]);

  const labelOptions = () => {
    const st = apis.current.get(activeRef.current)?.getAppState();
    const sketch = settingsRef.current ? insertSketchOf(settingsRef.current) : null;
    return {
      label: addLabelsRef.current,
      // The caption follows the icon: a hand font under hand-drawn icons (Settings.captionFont).
      fontFamily: captionFontId(settingsRef.current, !!sketch, (st?.currentItemFontFamily as number | undefined) ?? 6),
      strokeColor: st?.currentItemStrokeColor ?? "#1e1e1e",
      sketch,
    };
  };

  /** Where the last click-insert went, so repeated clicks lay stencils out in a row. */
  const lastPlacement = useRef<{
    tab: string;
    view: string;
    right: number;
    y: number;
    rowLeft: number;
    rowBottom: number;
  } | null>(null);

  /** Insert a stencil into the active drawing, at scene point `at` or the middle of the view. */
  const insertItem = useCallback(
    async (item: LibraryItem, at?: { x: number; y: number }) => {
      const api = apis.current.get(activeRef.current);
      if (!api) return;
      try {
        const content = await loadStencil(item, labelOptions());
        const st = api.getAppState();
        const view = `${st.scrollX}:${st.scrollY}:${st.zoom.value}`;
        let target = at;
        const last = lastPlacement.current;
        let newRow = false;
        if (!target && last && last.tab === activeRef.current && last.view === view) {
          const [minX, minY, maxX, maxY] = getCommonBounds(content.elements);
          const w = maxX - minX;
          const visibleRight = st.width / st.zoom.value - st.scrollX - 40;
          if (last.right + 40 + w > visibleRight) {
            // Wrap to a new row under the previous one.
            newRow = true;
            target = { x: last.rowLeft + w / 2, y: last.rowBottom + 50 + (maxY - minY) / 2 };
          } else {
            target = { x: last.right + 40 + w / 2, y: last.y };
          }
        }
        const placed = insertStencil(api, content, target);
        if (placed.length) {
          const [minX, minY, maxX, maxY] = getCommonBounds(placed);
          const continuing = last && !newRow && target && !at;
          lastPlacement.current = at
            ? null
            : {
                tab: activeRef.current,
                view,
                right: maxX,
                y: (minY + maxY) / 2,
                rowLeft: continuing ? last.rowLeft : minX,
                rowBottom: continuing ? Math.max(last.rowBottom, maxY) : maxY,
              };
        }
        void bridge.libraryMarkUsed(item.id);
      } catch (e) {
        showToast(`Could not insert “${item.name}”: ${(e as Error).message}`, true);
      }
    },
    [showToast],
  );

  const recolorSession = useRef<IconRecolorSession | null>(null);
  const recolorIcons = useCallback(
    (color: string | null, preview = false) => {
      recolorSession.current ??= new IconRecolorSession(
        () => apis.current.get(activeRef.current),
        (e) => showToast(`Could not recolor: ${e.message}`, true),
      );
      recolorSession.current.apply(color, preview);
    },
    [showToast],
  );

  /** Tables: the cell under the last right-click, and the pointer's last spot on the canvas (paste). */
  const ctxTableCell = useRef<CellTarget | null>(null);
  const lastCanvasPointer = useRef<{ x: number; y: number } | null>(null);

  // Zones are locked so clicks inside them reach their contents; a click on a zone's title unlocks
  // and selects that zone (web/src/zoneEdit.ts). The click itself is swallowed.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target instanceof HTMLCanvasElement)) return;
      const api = apis.current.get(activeRef.current);
      // Tables (item 20): a press on a column / row border drags it.
      // A press on a cell of an entered table highlights cells (drag / ⇧-click).
      // The Zone tool (armed from the toolbar / menus) draws a zone instead.
      if (!api || !(zoneDrawDown(api, e, showToast) || zoneFoldDown(api, e) || zoneTitleClick(api, e) || tableBorderDown(api, e, root) || tableCellDown(api, e))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    // A hand cursor over a zone title says it can be clicked; a resize cursor over a table border.
    const onPointerMove = (e: PointerEvent) => {
      const api = apis.current.get(activeRef.current);
      const canvas = e.target instanceof HTMLCanvasElement;
      if (canvas) lastCanvasPointer.current = { x: e.clientX, y: e.clientY };
      const over = !!api && canvas && e.buttons === 0 && (isOverZoneTitle(api, e) || isOverChevron(api, e));
      root.classList.toggle("md-zone-title-hover", over);
      const border = api && canvas && !over ? tableBorderCursor(api, e) : "";
      root.classList.toggle("md-table-col-hover", border === "col");
      root.classList.toggle("md-table-row-hover", border === "row");
    };
    // A double-click on a table cell types into it straight away.
    const onDblClick = (e: MouseEvent) => {
      if (!(e.target instanceof HTMLCanvasElement)) return;
      const api = apis.current.get(activeRef.current);
      if (!api || !tableDoubleClick(api, e)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    // Where the last right-click was, so the context menu's table rows act on that cell.
    const onContext = (e: MouseEvent) => {
      const api = apis.current.get(activeRef.current);
      if (!api || !(e.target instanceof HTMLCanvasElement)) return;
      const { x, y } = viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, api.getAppState());
      const hit = cellAtPoint(api, x, y);
      ctxTableCell.current = hit ? { table: hit.parts.container as unknown as El, r: hit.r, c: hit.c } : null;
    };
    // Tab / Enter / arrows while a cell is being typed in.
    const onKey = (e: KeyboardEvent) => {
      const api = apis.current.get(activeRef.current);
      if (api && tableEditKey(api, e)) return;
    };
    // Pasted TSV / CSV: fill the selected table or make a new one.
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (paletteOpenRef.current) return;
      const api = apis.current.get(activeRef.current);
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!api || !text || api.getAppState().editingTextElement) return;
      const p = lastCanvasPointer.current;
      const at = p ? viewportCoordsToSceneCoords({ clientX: p.x, clientY: p.y }, api.getAppState()) : undefined;
      const done = pasteTable(api, text, at);
      if (!done) return;
      e.preventDefault();
      e.stopPropagation();
      showToast(done.created ? "Pasted as a new table" : "Pasted into the table");
    };
    root.addEventListener("pointerdown", onPointerDown, true);
    root.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
    root.addEventListener("dblclick", onDblClick, true);
    root.addEventListener("contextmenu", onContext, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("paste", onPaste, true);
    return () => {
      root.removeEventListener("pointerdown", onPointerDown, true);
      root.removeEventListener("pointermove", onPointerMove, true);
      root.removeEventListener("dblclick", onDblClick, true);
      root.removeEventListener("contextmenu", onContext, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("paste", onPaste, true);
    };
  }, []);

  // Click actions (item 32): ⌘-click (Ctrl-click) on a shape with an action runs it in the editor
  // (a plain click selects). Shapes without an action keep Excalidraw's own ⌘-click.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || !(IS_MAC_PLATFORM ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey || !(e.target instanceof HTMLCanvasElement)) return;
      if (!(e.target as Element).closest(`[data-md-tab="${activeRef.current}"]`)) return;
      const api = apis.current.get(activeRef.current);
      if (!api) return;
      const { x, y } = viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, api.getAppState());
      const hit = actionFor(api, elementAt(api, x, y, { labels: true }));
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      runEditorAction(api, hit.action, {
        playFlow: (flowId) => playFlow(activeRef.current, api, flowId),
        openLink: (link) => void onOpenLinkRef.current(activeRef.current, link),
        toast: (text, error) => showToast(text, error),
      });
    };
    root.addEventListener("pointerdown", onPointerDown, true);
    return () => root.removeEventListener("pointerdown", onPointerDown, true);
  }, [showToast]);

  // Eyedropper: the next click on the canvas copies that element's color into the custom swatch.
  // The click is swallowed so Excalidraw doesn't change the selection.
  useEffect(() => {
    const root = contentRef.current;
    if (!picking || !root) return;
    const isCanvas = (t: EventTarget | null) => t instanceof HTMLCanvasElement;
    const onPointerDown = (e: PointerEvent) => {
      if (!isCanvas(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      setPicking(false);
      const api = apis.current.get(activeRef.current);
      if (!api) return;
      const { x, y } = viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, api.getAppState());
      const el = elementAt(api, x, y, { labels: true });
      if (!el) return showToast("Nothing there. Click an icon, shape or text to copy its color.", true);
      colorOfElement(api, el).then(
        (hex) => {
          if (!hex) return showToast("That item has no color to copy (it's white or transparent).", true);
          setCustomColor(hex);
          showToast(`Copied ${hex} to the custom swatch. Click it to apply.`);
        },
        (err: Error) => showToast(`Could not read the color: ${err.message}`, true),
      );
    };
    const swallow = (e: Event) => {
      if (isCanvas(e.target)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setPicking(false);
      }
    };
    root.classList.add("md-picking");
    root.addEventListener("pointerdown", onPointerDown, true);
    root.addEventListener("pointerup", swallow, true);
    root.addEventListener("click", swallow, true);
    root.addEventListener("dblclick", swallow, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      root.classList.remove("md-picking");
      root.removeEventListener("pointerdown", onPointerDown, true);
      root.removeEventListener("pointerup", swallow, true);
      root.removeEventListener("click", swallow, true);
      root.removeEventListener("dblclick", swallow, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [picking, setCustomColor, showToast]);

  // The "Colors & styles" section lives inside Excalidraw's properties panel (left side). Excalidraw
  // has no API for adding panel sections, so we keep a host <div> at the top of its panel column and
  // render into it with a portal; a MutationObserver re-attaches it when Excalidraw re-renders.
  const [styleHost, setStyleHost] = useState<HTMLElement | null>(null);
  const [footHost, setFootHost] = useState<HTMLElement | null>(null);
  // Rearrange mode for the panel sections (button at the bottom of the panel), kept across restarts.
  const [arranging, setArrangingState] = useState(() => localStorage.getItem("mydraw.panelArrange") === "1");
  const toggleArranging = useCallback(() => {
    setArrangingState((on) => {
      localStorage.setItem("mydraw.panelArrange", on ? "0" : "1");
      return !on;
    });
  }, []);
  useEffect(() => {
    setArranging(arranging);
    const column = contentRef.current?.querySelector<HTMLElement>(".md-drawing:not([style*='none']) .App-menu__left .panelColumn");
    if (column) applyPanelOrder(column, settingsRef.current?.panelOrder ?? []);
  }, [arranging]);
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const attach = () => {
      const column = root.querySelector<HTMLElement>(".md-drawing:not([style*='none']) .App-menu__left .panelColumn");
      if (!column) {
        setFtHosts((prev) => (sameHosts(prev, {}) ? prev : {}));
        setTextStyleHost(null);
        setFootHost(null);
        return setStyleHost(null);
      }
      let host = column.querySelector<HTMLElement>(":scope > .md-style-host");
      if (!host) {
        root.querySelectorAll(".md-style-host").forEach((n) => n.remove());
        host = document.createElement("div");
        host.className = "md-style-host";
      }
      if (column.firstElementChild !== host) column.prepend(host);
      // Footer (Rearrange sections): always the last flex item.
      let foot = column.querySelector<HTMLElement>(":scope > .md-panel-foot-host");
      if (!foot) {
        root.querySelectorAll(".md-panel-foot-host").forEach((n) => n.remove());
        foot = document.createElement("div");
        foot.className = "md-panel-foot-host";
        foot.style.order = "100000";
      }
      if (column.lastElementChild !== foot) column.append(foot);
      // Our Colors tab replaces Excalidraw's Stroke and Background rows (same job, bigger palettes).
      column.querySelectorAll<HTMLElement>(".color-picker__top-picks").forEach((picks) => {
        let section: HTMLElement | null = picks;
        while (section && section.parentElement !== column) section = section.parentElement;
        if (section && !section.classList.contains("md-style-host")) section.classList.add("md-native-color");
      });
      tagArrangeSection(column);
      const sizeH = attachSizeHost(column);
      setSizeHost((prev) => (prev === sizeH ? prev : sizeH));
      const ft = attachFineTuneHosts(column);
      setFtHosts((prev) => (sameHosts(prev, ft) ? prev : ft));
      const more = attachStyleMoreHosts(column);
      setMoreHosts((prev) => (sameMoreHosts(prev, more) ? prev : more));
      const tsHost = attachTextStyleHost(column);
      setTextStyleHost((prev) => (prev === tsHost ? prev : tsHost));
      // Section order (drag a section by its title; global setting): inline CSS `order`.
      applyPanelOrder(column, settingsRef.current?.panelOrder ?? []);
      setStyleHost((prev) => (prev === host ? prev : host));
      setFootHost((prev) => (prev === foot ? prev : foot));
    };
    attach();
    const mo = new MutationObserver(attach);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [activeId]);

  // Re-apply the section order when it changes (drop here, reset from the palette, another window).
  const panelOrderKey = settings?.panelOrder.join("|") ?? "";
  useEffect(() => {
    const column = contentRef.current?.querySelector<HTMLElement>(".md-drawing:not([style*='none']) .App-menu__left .panelColumn");
    if (column) applyPanelOrder(column, settingsRef.current?.panelOrder ?? []);
  }, [panelOrderKey, activeId]);

  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    return installPanelDrag(
      root,
      () => settingsRef.current?.panelOrder ?? [],
      (panelOrder) => {
        if (settingsRef.current) settingsRef.current = { ...settingsRef.current, panelOrder };
        void bridge.updateSettings({ panelOrder });
      },
    );
  }, []);

  const openSaveStencil = useCallback(() => {
    const api = apis.current.get(activeRef.current);
    if (!api) return;
    const sel = selectionForStencil(api);
    if (!sel.elements.length) {
      showToast("Select the shapes you want to save as a stencil first.", true);
      return;
    }
    setSaveSelection(sel);
  }, [showToast]);

  /** Copy look (⌥⌘C): pick up the selection's look and start painting it onto other shapes. */
  const copyLook = useCallback(() => {
    const api = apis.current.get(activeRef.current);
    if (!api) return;
    const l = pickUpSelection(api);
    if (!l) {
      showToast("Select a shape to copy its look.", true);
      return;
    }
    setLoadedLook(l);
    setBrushing(true);
  }, [showToast]);

  /** Paste look: paint the loaded look onto the selection (one undo step). */
  const pasteLook = useCallback(() => {
    const api = apis.current.get(activeRef.current);
    const l = loadedLook();
    if (!api) return;
    if (!l) {
      showToast(`Copy a look first (select a shape, ${sc("copyLook")}).`, true);
      return;
    }
    const ids = Object.keys(api.getAppState().selectedElementIds);
    void paintLook(api, l.look, ids, brushParts(), l.sourceId)
      .then((done) => {
        if (!done.length) showToast("Nothing selected can take this look.", true);
      })
      .catch((e: Error) => showToast(`Could not paste the look: ${e.message}`, true));
  }, [showToast]);

  /** Save the selection to My Stencils without asking for a name. */
  const quickSaveStencil = useCallback(() => {
    const api = apis.current.get(activeRef.current);
    if (!api) return;
    const sel = selectionForStencil(api);
    if (!sel.elements.length) {
      showToast("Select the shapes you want to save as a stencil first.", true);
      return;
    }
    bridge
      .librarySaveStencil({
        collection: MY_STENCILS,
        name: sel.suggestedName,
        tags: [],
        elements: sel.elements,
        files: Object.fromEntries(sel.files.map((f) => [f.id, f])),
      })
      .then(() => showToast(`Saved “${sel.suggestedName}” to ${MY_STENCILS}`))
      .catch((e: Error) => showToast(`Could not save the stencil: ${e.message}`, true));
  }, [showToast]);

  // Spellcheck in Excalidraw's text editor (a textarea it creates while a text or label is edited):
  // set the attribute when it mounts, following Settings.spellcheck (EXCALIDRAW-UPGRADE.md).
  const spellOn = settings?.spellcheck.enabled ?? true;
  useEffect(() => {
    const mark = (root: ParentNode) => root.querySelectorAll?.("textarea.excalidraw-wysiwyg").forEach((t) => t.setAttribute("spellcheck", spellOn ? "true" : "false"));
    mark(document);
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n instanceof Element) (n.matches("textarea.excalidraw-wysiwyg") ? n.setAttribute("spellcheck", spellOn ? "true" : "false") : mark(n));
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [spellOn]);

  // Excalidraw 0.18 has no API for context-menu items, so add ours to its menu when it opens and
  // fold its long runs (copy as, layers + flip, links, view toggles) into submenus (web/src/ctxMenu.ts).
  useEffect(() => {
    const make = (cls: string, label: string, hint: string, run: () => void, title?: string) => ctxItem({ cls, label, hint, run, title });
    const at = (menu: Element, testid: string) => menu.querySelector(`:scope > li[data-testid="${testid}"]`);
    /** A row for a registry command (shared/commands.ts): its name, shortcut and description. */
    const reg = (id: string, cls: string, short = false) => {
      const c = command(id);
      return make(cls, short && c.short ? c.short : c.title, c.shortcut ? sc(c.shortcut) : "", () => void onCommandRef.current(c.command), c.description);
    };
    /** Zone kinds in three short submenus (Cloud, Network, Platform) instead of one list of 16. */
    const zoneGroups = (menu: Element, cls: string, run: (kind: string) => MenuCommand) =>
      ZONE_KIND_GROUPS.map((g) =>
        ctxSubmenu(menu, `md-ctx-zonegroup md-ctx-zonegroup-${g.label.toLowerCase()}`, g.label, g.kinds.map((k) => make(`${cls}-${k}`, HAND_ZONE_KINDS.find((z) => z.kind === k)?.label ?? k, "", () => void onCommandRef.current(run(k))))),
      ).filter((x): x is HTMLLIElement => !!x);
    const augment = (menu: Element) => {
      if (menu.querySelector(`.${CTX_MARK}`)) return;
      const api = apis.current.get(activeRef.current);
      if (!api) return;
      const selected = Object.keys(api.getAppState().selectedElementIds).length > 0;
      // Both menus: Copy to clipboard as PNG / SVG -> Copy as ›.
      const copyAs = ctxSubmenu(menu, "md-ctx-copyas", "Copy as", [
        { testid: "copyAsPng", label: "PNG" },
        { testid: "copyAsSvg", label: "SVG" },
        reg("file.copyMermaid", "md-ctx-copymermaid", true),
      ]);
      // Beside Cut / Copy / Paste when there are (selection menu), else where it was.
      if (copyAs) (at(menu, "paste")?.nextElementSibling?.matches("hr") ? at(menu, "paste")!.after(copyAs) : at(menu, "copyAsPng")?.before(copyAs));
      if (!selected) {
        // Canvas menu: Excalidraw's view toggles -> View ›.
        const view = ctxSubmenu(menu, "md-ctx-view", "View", [{ testid: "gridMode" }, { testid: "objectsSnapMode" }, { testid: "zenMode" }, { testid: "viewMode" }, { testid: "stats" }]);
        if (view) at(menu, "gridMode")?.before(view);
        // mydraw's own: put things on the canvas, select by type, tidy, ask Claude, help.
        const insert = ctxSubmenu(menu, "md-ctx-insertsub", "Insert", [
          reg("insert.table", "md-ctx-insert-table"),
          ctxSubmenu(menu, "md-ctx-insert-zonesub", "Zone", zoneGroups(menu, "md-ctx-drawzone", (kind) => ({ type: "drawZone", kind })))!,
          reg("insert.swimlanesRows", "md-ctx-insert-lanes"),
          reg("insert.swimlanesColumns", "md-ctx-insert-lanecols"),
          "sep",
          reg("insert.stencil", "md-ctx-insert-stencil"),
          reg("insert.template", "md-ctx-insert-template"),
          reg("insert.legend", "md-ctx-insert-legend"),
        ]);
        const select = ctxSubmenu(
          menu,
          "md-ctx-selectsub",
          "Select",
          COMMANDS.filter((c) => c.id.startsWith("select.") && !c.needs).map((c) => reg(c.id, `md-ctx-select-${c.id.slice(7)}`, true)),
        );
        const ours = [insert, select, reg("arrange.tidy", "md-ctx-tidy"), ctxSeparator(), reg("claude.ask", "md-ctx-ask"), reg("help.center", "md-ctx-help"), ctxSeparator()].filter((x): x is HTMLLIElement | HTMLHRElement => !!x);
        if (view) view.before(...ours);
        else menu.append(...ours);
        tidySeparators(menu);
        return;
      }
      // Pin / Unpin first: automation (Tidy, Re-layout, align, snap, Claude) leaves pinned units in place.
      const pinState = selectionPinState(api);
      if (pinState !== "none") {
        const pin = make(`md-ctx-pin${pinState === "pinned" ? " md-ctx-unpin" : ""}`, pinState === "pinned" ? "Unpin" : "Pin in place", sc("pin"), () => {
          const r = togglePinSelection(api);
          showToast(r.message, r.warn);
        });
        menu.prepend(pin, ctxSeparator());
      }
      // Copy look / Paste look / Edit style replace Excalidraw's Copy styles / Paste styles (hidden in
      // CSS), which drop gradients, dashes, shadows and outlines.
      const styles = at(menu, "copyStyles");
      if (styles) {
        const items = [make("md-ctx-copylook", "Copy look", sc("copyLook"), copyLook, command("format.copyLook").description)];
        if (loadedLook()) items.push(make("md-ctx-pastelook", "Paste look", sc("pasteLook"), pasteLook, command("format.pasteLook").description));
        if (typeof editStyleTarget(api) !== "string") {
          items.push(
            make("md-ctx-editstyle", "Edit style…", "", () => {
              const t = editStyleTarget(api);
              if (typeof t !== "string") setStyleEditing(t);
            }, command("format.editStyle").description),
          );
        }
        styles.before(...items);
      }
      // Layers and flips -> Arrange ›; Add link / Copy link to object -> Link ›.
      const arrange = ctxSubmenu(menu, "md-ctx-arrange", "Arrange", [
        { testid: "bringToFront" },
        { testid: "bringForward" },
        { testid: "sendBackward" },
        { testid: "sendToBack" },
        "sep",
        { testid: "flipHorizontal" },
        { testid: "flipVertical" },
      ]);
      const link = ctxSubmenu(menu, "md-ctx-link", "Link", [{ testid: "hyperlink" }, { testid: "copyElementLink" }]);
      // Together with Wrap selection in frame (the folded originals leave only separators behind,
      // which tidySeparators merges).
      const wrap = at(menu, "wrapSelectionInFrame");
      // Frames are pages in mydraw (Pages panel, exports): one word for one idea.
      const wrapLabel = wrap?.querySelector(".context-menu-item__label");
      if (wrapLabel) wrapLabel.textContent = "Make a page from selection";
      if (arrange) (wrap ?? at(menu, "sendBackward") ?? at(menu, "flipHorizontal"))?.before(arrange);
      if (link) (wrap ?? at(menu, "hyperlink") ?? at(menu, "copyElementLink"))?.before(link);
      // Ours, above Duplicate / Lock / Delete.
      const anchor = at(menu, "duplicateSelection");
      if (anchor) {
        // Path tracing (item 28): one or more nodes -> dependencies; exactly two -> paths between them.
        const traceNodes = selectedTraceNodes(api);
        const traceItems = traceNodes.length
          ? [
              reg("trace.dependencies", "md-ctx-trace"),
              ...(traceNodes.length === 2 ? [reg("trace.path", "md-ctx-tracepath")] : []),
            ]
          : [];
        const replaceItems = canReplaceSelection(api) ? [make("md-ctx-replace", "Replace with…", "", () => setReplacing(true), command("edit.replaceShape").description)] : [];
        // Image to diagram (item 17): a picture -> Claude rebuilds it beside it.
        const pictureItems = selectedPicture(api) ? [make("md-ctx-rebuild", "Rebuild as diagram", sc("imageToDiagram"), () => void onCommandRef.current({ type: "imageToDiagram" }), command("claude.imageToDiagram").description)] : [];
        // Sketch cleanup (item 18): pen strokes -> shapes and arrows.
        if (freehandOf(api, selectedIdList(api)).length) pictureItems.push(reg("arrange.cleanUpSketch", "md-ctx-cleanup"));
        // Components (item 19).
        const insts = instancesOfIds(api, selectedIdList(api));
        const component = ctxSubmenu(
          menu,
          "md-ctx-compsub",
          "Component",
          insts.length
            ? [
                reg("component.edit", "md-ctx-compedit"),
                reg("edit.selectInstances", "md-ctx-compselect"),
                reg("component.detach", "md-ctx-compdetach"),
              ]
            : [reg("component.create", "md-ctx-compcreate")],
        )!;
        // Tables (item 20): row / column ops on the right-clicked cell.
        const els = api.getSceneElements() as El[];
        const selTable = selectedIdList(api).map((id) => tableOfElement(els, els.find((e) => e.id === id))).find(Boolean);
        let tcell: CellTarget | null = ctxTableCell.current && selTable && ctxTableCell.current.table.id === selTable.id ? ctxTableCell.current : selTable ? { table: selTable, r: null, c: null } : null;
        // Several cells highlighted and one of them right-clicked: act on all the rows / columns they span.
        const hl = selectedCells(api);
        if (tcell && hl && api.getAppState().editingGroupId && hl.table.id === tcell.table.id && hl.cells.length > 1) {
          const g = hl.range;
          if (tcell.r === null || tcell.c === null || (tcell.r >= g.r0 && tcell.r <= g.r1 && tcell.c >= g.c0 && tcell.c <= g.c1)) tcell = { ...tcell, r: g.r0, c: g.c0, range: g };
        }
        const span = tcell?.range;
        const nr = span ? span.r1 - span.r0 + 1 : 1;
        const nc = span ? span.c1 - span.c0 + 1 : 1;
        const rowsWord = nr > 1 ? `${nr} rows` : "row";
        const colsWord = nc > 1 ? `${nc} columns` : "column";
        const tmodel = tcell ? modelOf(els, tcell.table.id) : null;
        const top = (op: Parameters<typeof tableOp>[1]) => () => {
          const r = tableOp(api, op, tcell);
          showToast(r.message, r.warn);
        };
        const copyT = (format: "csv" | "markdown") => () => {
          const text = tableText(api, format, tcell);
          if (text) void bridge.copyToClipboard({ text }).then(() => showToast(`Copied the table as ${format === "csv" ? "CSV" : "Markdown"}`));
        };
        const tableSub =
          tcell && tmodel
            ? ctxSubmenu(menu, "md-ctx-tablesub", "Table", [
                make("md-ctx-table-rowabove", `Insert ${rowsWord} above`, "", top("rowAbove")),
                make("md-ctx-table-rowbelow", `Insert ${rowsWord} below`, "", top("rowBelow")),
                make("md-ctx-table-colleft", `Insert ${colsWord} left`, "", top("colLeft")),
                make("md-ctx-table-colright", `Insert ${colsWord} right`, "", top("colRight")),
                "sep",
                ...(tcell.r !== null ? [make("md-ctx-table-delrow", `Delete ${rowsWord}`, "", top("deleteRow")), make("md-ctx-table-delcol", `Delete ${colsWord}`, "", top("deleteCol"))] : []),
                make(`md-ctx-table-header${tmodel.header ? " md-ctx-checked" : ""}`, `${tmodel.header ? "✓ " : ""}Header row`, "", top("toggleHeader")),
                "sep",
                make("md-ctx-table-csv", "Copy as CSV", "", copyT("csv")),
                make("md-ctx-table-md", "Copy as Markdown", "", copyT("markdown")),
              ])
            : null;
        // Layers (item 22): move the selection (with its groups and labels) to a layer, or a new one.
        const selIds = selectedIdList(api);
        const lv = layerView(api);
        const selLayers = new Set(selIds.map((id) => (api.getSceneElements().find((e) => e.id === id)?.customData?.[LAYER_KEY] as string | undefined) ?? DEFAULT_LAYER_ID));
        const toLayer = (ref: string) => () => {
          try {
            const n = moveToLayer(api, ref, selIds);
            const name = layerView(api).layers.find((l) => l.id === ref)?.name ?? ref;
            showToast(n ? `Moved to layer “${name}”` : `Already in layer “${name}”`);
          } catch (e) {
            showToast((e as Error).message, true);
          }
        };
        const layerSub = selIds.length
          ? ctxSubmenu(menu, "md-ctx-layersub", "Move to layer", [
              ...[...lv.layers].reverse().map((l) => {
                const here = selLayers.size === 1 && selLayers.has(l.id);
                const flags = [!l.visible && "hidden", l.locked && "locked"].filter(Boolean).join(", ");
                const li = make(`md-ctx-layer${here ? " md-ctx-checked" : ""}`, `${here ? "✓ " : ""}${l.name}`, flags, toLayer(l.id));
                li.dataset.layer = l.id;
                return li;
              }),
              "sep",
              make("md-ctx-layer-new", "New layer", "", () => {
                const keep = layerView(api).active;
                const l = addLayer(api);
                setActiveLayer(api, keep); // a new layer from here does not change where new shapes go
                toLayer(l.id)();
              }),
            ])
          : null;
        const stencil = ctxSubmenu(menu, "md-ctx-stencilsub", "Stencil", [
          make("md-ctx-save", "Save as stencil…", "", openSaveStencil, command("stencil.save").description),
          make("md-ctx-quick", "Quick save as stencil", sc("quickSaveStencil"), quickSaveStencil, command("stencil.quickSave").description),
        ])!;
        // Zones: on a zone, its commands and kinds; on other shapes, put them in a new zone.
        const zSel = selectedZone(api);
        const zoneCmd = (cmd: MenuCommand) => () => void onCommandRef.current(cmd);
        // Swimlanes (item 24): on a lane (or a pool), the lane commands.
        const lSel = selectedLane(api);
        const vert = lSel ? (lSel.pool.customData?.mydrawPool as { orientation?: string } | undefined)?.orientation === "vertical" : false;
        const laneSub =
          lSel && zSel
            ? ctxSubmenu(menu, "md-ctx-lanesub", "Lane", [
                ...(lSel.lane
                  ? [
                      make("md-ctx-lane-before", vert ? "Add lane left" : "Add lane above", "", zoneCmd({ type: "laneOp", op: "addBefore" })),
                      make("md-ctx-lane-after", vert ? "Add lane right" : "Add lane below", "", zoneCmd({ type: "laneOp", op: "addAfter" })),
                      make("md-ctx-lane-back", vert ? "Move left" : "Move up", "", zoneCmd({ type: "laneOp", op: "moveBack" })),
                      make("md-ctx-lane-forward", vert ? "Move right" : "Move down", "", zoneCmd({ type: "laneOp", op: "moveForward" })),
                      make("md-ctx-lane-rename", "Rename", "", zoneCmd({ type: "laneOp", op: "rename" })),
                      "sep" as const,
                      make("md-ctx-lane-delete", "Delete lane (and its contents)", "", zoneCmd({ type: "laneOp", op: "delete" })),
                    ]
                  : [make("md-ctx-lane-after", "Add lane", "", zoneCmd({ type: "laneOp", op: "addAfter" }))]),
              ])
            : null;
        const zoneSubs = zSel
          ? [
              laneSub,
              ctxSubmenu(menu, "md-ctx-zonesub", "Zone", [
                reg("zone.rename", "md-ctx-zone-rename", true),
                reg("zone.fit", "md-ctx-zone-fit", true),
                reg("zone.selectContents", "md-ctx-zone-select", true),
                reg("zone.fold", "md-ctx-zone-fold", true),
                ctxSubmenu(menu, "md-ctx-zonekindsub", "Change kind", zoneGroups(menu, "md-ctx-zonekind", (kind) => ({ type: "zoneOp", op: "kind", kind })))!,
                "sep",
                reg("zone.remove", "md-ctx-zone-remove", true),
              ]),
            ]
          : selectedIdList(api).length
            ? [ctxSubmenu(menu, "md-ctx-zonearoundsub", "Put in zone", zoneGroups(menu, "md-ctx-zonearound", (kind) => ({ type: "zoneAround", kind })))]
            : [];
        // Two or more: line them up, size them, lay them out.
        const many = selIds.length >= 2;
        const regs = (ids: string[], prefix: string) => ids.map((id) => reg(id, `${prefix}-${id.split(".").pop()}`, true));
        const layoutSub = many
          ? ctxSubmenu(menu, "md-ctx-layoutsub", "Layout", [
              ctxSubmenu(menu, "md-ctx-alignsub", "Align", regs(["arrange.alignLeft", "arrange.centerH", "arrange.alignRight", "arrange.alignTop", "arrange.centerV", "arrange.alignBottom"], "md-ctx-align"))!,
              ...(selIds.length >= 3 ? [ctxSubmenu(menu, "md-ctx-distsub", "Distribute", regs(["arrange.distH", "arrange.distV"], "md-ctx-dist"))!] : []),
              ctxSubmenu(menu, "md-ctx-samesub", "Make same size", regs(["arrange.sameWidth", "arrange.sameHeight", "arrange.sameSize"], "md-ctx-same"))!,
              "sep",
              reg("arrange.tidy", "md-ctx-tidy"),
              ctxSubmenu(menu, "md-ctx-layoutas", "Lay out as", regs(LAYOUT_KINDS.map((k) => `layout.${k.id}`), "md-ctx-layout"))!,
            ])
          : null;
        // Layers, components and stencils together: where the selection lives and how it is reused.
        const linesOnly = api.getSceneElements().filter((e) => selIds.includes(e.id)).every((e) => e.type === "arrow" || e.type === "line");
        const organize = ctxSubmenu(menu, "md-ctx-organize", "Organize", [...(layerSub ? [layerSub] : []), ...(linesOnly ? [] : [component, stencil])]);
        const actionItems = selIds.length === 1 && !linesOnly ? [reg("action.set", "md-ctx-action")] : [];
        anchor.before(
          ...pictureItems,
          ...traceItems,
          ...replaceItems,
          ...(tableSub ? [tableSub] : []),
          ...zoneSubs.filter((x): x is HTMLLIElement => !!x),
          ...(layoutSub ? [layoutSub] : []),
          ...actionItems,
          ...(organize ? [organize] : []),
          ctxSeparator(),
          reg("claude.ask", "md-ctx-ask"),
          ctxSeparator(),
        );
      }
      tidySeparators(menu);
    };
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (!(n instanceof Element)) continue;
          const menu = n.matches(".context-menu") ? n : n.querySelector(".context-menu");
          if (menu) augment(menu);
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [openSaveStencil, quickSaveStencil, copyLook, pasteLook, showToast]);

  // The two helps open each other: Excalidraw's (`?`, the corner button, the menu: tools and editing
  // keys) and ours (features and mydraw's shortcuts). Ours has a button for theirs; theirs gets one
  // for ours, added to its header when it opens.
  const openExcalidrawHelp = useCallback(() => {
    setHelpOpen(false);
    apis.current.get(activeRef.current)?.updateScene({ appState: { openDialog: { name: "help" } } as never, captureUpdate: CaptureUpdateAction.NEVER });
  }, []);
  useEffect(() => {
    const addLink = (root: Element) => {
      const header = root.matches(".HelpDialog__header") ? root : root.querySelector(".HelpDialog__header");
      if (!header || header.querySelector(".md-help-link")) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "HelpDialog__btn md-help-link";
      b.textContent = "mydraw Help Center";
      b.addEventListener("click", () => {
        apis.current.get(activeRef.current)?.updateScene({ appState: { openDialog: null } as never, captureUpdate: CaptureUpdateAction.NEVER });
        setHelpOpen(true);
      });
      header.prepend(b);
    };
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n instanceof Element) addLink(n);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    document.querySelectorAll(".HelpDialog").forEach(addLink);
    return () => mo.disconnect();
  }, []);

  const togglePanel = useCallback(() => {
    setPanelOpen((v) => {
      localStorage.setItem("mydraw.panelOpen", v ? "0" : "1");
      return !v;
    });
  }, []);

  // Dropping a stencil from the panel onto the canvas (handled before Excalidraw sees the drop).
  const contentRef = useRef<HTMLDivElement>(null);
  // The content root as state, for components that watch Excalidraw's DOM inside it (toolbar extras).
  const [contentEl, setContentEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => setContentEl(contentRef.current), []);
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const isStencil = (e: DragEvent) => !!e.dataTransfer && (e.dataTransfer.types.includes(STENCIL_DRAG_TYPE) || e.dataTransfer.types.includes(COMPONENT_DRAG_TYPE));
    const onDragOver = (e: DragEvent) => {
      if (!isStencil(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer!.dropEffect = "copy";
    };
    const onDrop = (e: DragEvent) => {
      if (!isStencil(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const compId = e.dataTransfer!.getData(COMPONENT_DRAG_TYPE);
      if (compId) {
        // A component from the panel's "This drawing" tab: a new linked instance, centred on the drop.
        const api = apis.current.get(activeRef.current);
        const def = api ? findComponent(getComponents(api), compId) : undefined;
        if (api && def) placeComponent(api, def, { center: viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, api.getAppState()) });
        return;
      }
      const id = e.dataTransfer!.getData(STENCIL_DRAG_TYPE);
      const item = libraryRef.current?.items.find((i) => i.id === id);
      const api = apis.current.get(activeRef.current);
      if (!item || !api) return;
      const at = viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, api.getAppState());
      // ⌥ held over a shape or icon: replace it with this stencil (keeping its label and arrows).
      if (e.altKey && (item.kind === "svg" || item.kind === "png")) {
        const hit = elementAt(api, at.x, at.y);
        const map = new Map((api.getSceneElements() as El[]).filter((x) => !x.isDeleted).map((x) => [x.id, x]));
        const t = hit ? replaceTarget(hit as El, map) : null;
        if (t) {
          const s = settingsRef.current;
          void replaceUnits(api, [t.id], { stencil: item }, { sketch: s ? insertSketchOf(s) : null, captionPrefs: s ?? null }).then(
            () => showToast(`Replaced with ${item.name}; arrows kept. Undo to go back.`),
            (err) => showToast(`Could not replace: ${err instanceof Error ? err.message : String(err)}`, true),
          );
          return;
        }
      }
      void insertItem(item, at);
    };
    el.addEventListener("dragover", onDragOver, true);
    el.addEventListener("drop", onDrop, true);
    return () => {
      el.removeEventListener("dragover", onDragOver, true);
      el.removeEventListener("drop", onDrop, true);
    };
  }, [insertItem, showToast]);

  // ---------- tabs ----------

  const addTab = useCallback(
    (tab: Tab) => {
      const active = getTab(activeRef.current);
      const activeApi = apis.current.get(activeRef.current);
      // Replace an untouched empty "Untitled" tab instead of piling up blank tabs.
      const replace =
        active && !active.keep && !active.filePath && !active.dirty && activeApi && activeApi.getSceneElements().length === 0;
      if (replace) {
        dataLinks.current.get(active.id)?.();
        dataLinks.current.delete(active.id);
        apis.current.delete(active.id);
        baselines.current.delete(active.id);
        clearTimers(active.id);
      }
      commitTabs((ts) => {
        const rest = replace ? ts.filter((t) => t.id !== active.id) : ts;
        const idx = replace ? ts.findIndex((t) => t.id === active.id) : rest.length;
        return [...rest.slice(0, idx), tab, ...rest.slice(idx)];
      });
      setActive(tab.id);
    },
    [commitTabs, setActive],
  );

  const newTab = useCallback((title?: string, keep = false): string => {
    const style = settingsRef.current?.drawingStyle ?? "clean";
    const tab: Tab = {
      id: newId(),
      title: title ?? nextUntitled(),
      keep,
      filePath: null,
      dirty: false,
      conflict: null,
      initialData: initialDataFor(null, style),
    };
    commitTabs((ts) => [...ts, tab]);
    setActive(tab.id);
    return tab.id;
  }, [commitTabs, setActive]);

  /**
   * Open a draft of the drawing in tab `parentId` in its own tab (item 31): draft `ref` (id or name),
   * or a new one called `name`. A draft already open is shown. Returns the draft tab and draft ids.
   */
  const openDraft = useCallback(
    (parentId: string, ref?: string, name?: string): { tabId: string; draftId: string } => {
      const parentTab = getTab(parentId);
      const parent = apis.current.get(parentId);
      if (!parentTab || !parent) throw new Error("the drawing is not open");
      if (parentTab.draft) throw new Error("this tab is already a draft: open drafts from its drawing");
      const draft = ref ? findDraft(parent, ref) : addDraft(parent, name ?? "Draft");
      if (!draft) throw new Error(`no draft "${ref}" in this drawing`);
      const open = draftTabOf(parentId, draft.id);
      if (open) {
        setActive(open);
        return { tabId: open, draftId: draft.id };
      }
      const scene = draftScene(parent, draft);
      const st = parent.getAppState();
      const style = settingsRef.current?.drawingStyle ?? "clean";
      const tab: Tab = {
        id: newId(),
        title: `Draft: ${draft.name}`,
        filePath: null,
        dirty: false,
        conflict: null,
        keep: true,
        draft: { parent: parentId, id: draft.id },
        // Rules, layers, flows, components ... work in the draft as in the drawing (meta edits stay in the draft tab).
        meta: { ...getMeta(parent), ...(draftMetaFor(parent, draft) as Partial<DrawingMeta>), drafts: [] },
        initialData: {
          elements: scene.elements,
          appState: { viewBackgroundColor: st.viewBackgroundColor, scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom, ...drawingStyleAppState(style) },
          files: Object.fromEntries(scene.files.map((f) => [f.id, f])),
        },
      };
      startSession(tab.id, parentId, parent, draft);
      commitTabs((ts) => {
        // Right after the drawing and its other drafts.
        let at = ts.findIndex((t) => t.id === parentId) + 1;
        while (at < ts.length && ts[at].draft?.parent === parentId) at++;
        return [...ts.slice(0, at), tab, ...ts.slice(at)];
      });
      setActive(tab.id);
      return { tabId: tab.id, draftId: draft.id };
    },
    [commitTabs, setActive], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const openFiles = useCallback(
    async (files: OpenedFile[]) => {
      const style = settingsRef.current?.drawingStyle ?? "clean";
      for (const f of files) {
        if (/\.drawio$/i.test(f.path)) {
          // draw.io: convert into a new drawing that has no file yet (Save asks where).
          try {
            const st = restoreAppState(drawingStyleAppState(style) as never, null) as AppState;
            const imported = await drawioToScene(f.content, st);
            // Unsaved until saved: marked dirty (and baselined like a recovered drawing) so closing asks
            // about it and crash recovery keeps it.
            const tabId = newId();
            baselines.current.set(tabId, RECOVERED);
            addTab({
              id: tabId,
              title: (f.path.split(/[\\/]/).pop() ?? "diagram").replace(/\.drawio$/i, "") || "diagram",
              filePath: null,
              dirty: true,
              conflict: null,
              keep: true,
              ...(imported.layers ? { meta: { ...emptyMeta(), layers: imported.layers } } : {}),
              initialData: initialDataFor({ elements: imported.elements, appState: {}, files: Object.fromEntries(imported.files.map((x) => [x.id, x])) }, style),
            });
            if (imported.warnings.length) showToast(`Imported ${f.path.split(/[\\/]/).pop()} with notes: ${imported.warnings.join("; ")}`);
          } catch (e) {
            showToast(`Could not import ${f.path}: ${(e as Error).message}`, true);
          }
          continue;
        }
        const existing = tabsRef.current.find((t) => t.filePath === f.path);
        if (existing) {
          setActive(existing.id);
          continue;
        }
        let scene: LoadedScene;
        try {
          scene = await parseDrawing(f.content);
        } catch (e) {
          showToast(`Could not open "${f.path.split(/[\\/]/).pop()}": it isn't an Excalidraw drawing, or it is damaged. (${(e as Error).message})`, true);
          void bridge.forgetRecent(f.path);
          continue;
        }
        addTab({
          id: newId(),
          title: titleFromPath(f.path),
          filePath: f.path,
          dirty: false,
          conflict: null,
          meta: scene.meta,
          initialData: initialDataFor(scene, style),
        });
        void bridge.watchFile(f.path);
      }
    },
    [addTab, setActive, showToast],
  );

  /** Help → Open sample drawing: a bundled drawing that shows the features, opened as a new untitled tab. */
  const openSample = useCallback(async () => {
    try {
      const res = await fetch("samples/mydraw-tour.excalidraw");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const scene = await parseDrawing(await res.text());
      addTab({ id: newId(), title: "mydraw tour", filePath: null, dirty: false, conflict: null, meta: scene.meta, initialData: initialDataFor(scene, settingsRef.current?.drawingStyle ?? "clean") });
    } catch (e) {
      showToast(`Could not open the sample drawing: ${(e as Error).message}`, true);
    }
  }, [addTab, showToast]);

  /** Follow a drill-down link from the drawing in tab `id`. */
  const onOpenLink = useCallback(
    async (id: string, link: string) => {
      try {
        const r = await bridge.openLink(link, getTab(id)?.filePath ?? null);
        if (r.type === "opened") await openFiles(r.files);
        else if (r.type === "error") showToast(r.message, true);
      } catch (e) {
        showToast(`Could not follow the link: ${(e as Error).message}`, true);
      }
    },
    [openFiles, showToast],
  );

  const onOpenLinkRef = useRef(onOpenLink);
  onOpenLinkRef.current = onOpenLink;

  /** Link the selected shapes to a drawing chosen in a file dialog (relative path when it is nearby). */
  const linkSelectionToDrawing = useCallback(async () => {
    const api = apis.current.get(activeRef.current);
    if (!api) return;
    if (!selectedIds(api).length) return showToast("Select a shape first, then link it to a drawing.", true);
    const picked = await bridge.pickDrawingForLink();
    if (!picked) return;
    const link = fileLink(getTab(activeRef.current)?.filePath ?? null, picked);
    const n = setSelectionLink(api, link);
    showToast(n ? `Linked to ${link}` : "Already linked there");
  }, [showToast]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearSelectionLinks = useCallback(() => {
    const api = apis.current.get(activeRef.current);
    if (!api) return;
    const n = setSelectionLink(api, null);
    showToast(n ? `Removed ${n} link${n === 1 ? "" : "s"}` : "The selection has no links", !n);
  }, [showToast]);


  const removeTab = useCallback(
    (id: string) => {
      const tab = getTab(id);
      if (!tab) return;
      // A drawing's open drafts close with it (their changes are already in its meta).
      for (const [child, sess] of [...draftSessions()]) if (sess.parent === id) removeTab(child);
      if (tab.draft) {
        window.clearTimeout(draftTimers.current.get(id));
        draftTimers.current.delete(id);
        forgetDraftSession(id);
      }
      clearTimers(id);
      window.clearTimeout(staleImages.current.get(id)?.timer);
      staleImages.current.delete(id);
      imageWrites.current.delete(id);
      dataLinks.current.get(id)?.();
      dataLinks.current.delete(id);
      const closing = apis.current.get(id);
      if (closing) forgetLayers(closing);
      if (closing) forgetFolds(closing);
      if (closing) forgetSwimlanes(closing);
      forgetTab(id);
      dropEdit(id);
      apis.current.delete(id);
      baselines.current.delete(id);
      saveChains.current.delete(id);
      void bridge.deleteRecovery(id);
      if (tab.filePath) void bridge.unwatchFile(tab.filePath);
      const idx = tabsRef.current.findIndex((t) => t.id === id);
      commitTabs((ts) => ts.filter((t) => t.id !== id));
      if (!tabsRef.current.length) {
        newTab();
      } else if (activeRef.current === id) {
        // Leaving a draft goes back to its drawing.
        const back = tab.draft && getTab(tab.draft.parent) ? tab.draft.parent : tabsRef.current[Math.min(idx, tabsRef.current.length - 1)].id;
        activeRef.current = "";
        setActive(back);
      }
    },
    [commitTabs, newTab, setActive], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** Tabs whose unsaved edits would be lost (autosave covers file-backed tabs without conflicts). */
  const needsPrompt = (t: Tab) => t.dirty && !(t.filePath && settingsRef.current?.autosave && !t.conflict);

  const closeTab = useCallback(
    async (id: string) => {
      const tab = getTab(id);
      if (!tab) return;
      // A draft closes without asking: its changes are kept in its drawing.
      if (tab.draft) {
        flushDraft(id);
        return removeTab(id);
      }
      for (const [child, sess] of draftSessions()) if (sess.parent === id) flushDraft(child);
      const fresh = getTab(id) ?? tab;
      if (needsPrompt(fresh)) {
        setActive(id);
        const choice = await bridge.askUnsaved([tab.title]);
        if (choice === "cancel") return;
        if (choice === "save" && !(await save(id))) return;
      } else if (fresh.dirty && !(await save(id))) {
        return;
      }
      // Not for discarded changes: the image would show them.
      if (!getTab(id)?.dirty) await flushImage(id);
      removeTab(id);
    },
    [flushImage, removeTab, save, setActive],
  );

  /**
   * Apply draft `draftId` to its drawing: one undo step, then a named version "Draft: <name>" when
   * the drawing has a file. Conflicts not in `resolve` follow `prefer`. The draft's tab closes.
   */
  const applyDraftNow = useCallback(
    async (parentId: string, draftId: string, resolve: Record<string, Resolution> = {}, prefer: Resolution = "draft") => {
      const open = draftTabOf(parentId, draftId);
      if (open) flushDraft(open);
      const parent = apis.current.get(parentId);
      const draft = parent && findDraft(parent, draftId);
      if (!parent || !draft) throw new Error("the draft is gone");
      const r = applyDraftTo(parent, draft, resolve, prefer);
      if (open) removeTab(open);
      setActive(parentId);
      let version: string | null = null;
      const path = getTab(parentId)?.filePath;
      if (path) {
        try {
          await prepareSerialize(parent);
          version = await bridge.addSnapshot(path, serializeScene(parent), `Draft: ${draft.name}`);
        } catch {
          version = null;
        }
      }
      return { ...r, name: draft.name, version };
    },
    [removeTab, setActive], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** Drop a draft from its drawing (and close its tab). */
  const discardDraftNow = useCallback(
    (parentId: string, draftId: string) => {
      const parent = apis.current.get(parentId);
      if (!parent || !findDraft(parent, draftId)) throw new Error("the draft is gone");
      const open = draftTabOf(parentId, draftId);
      if (open) {
        forgetDraftSession(open);
        removeTab(open);
      }
      removeDraft(parent, draftId);
      setActive(parentId);
    },
    [removeTab, setActive], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** Apply or discard a draft from the UI, with a toast. */
  const runDraftAction = useCallback(
    async (parentId: string, draftId: string, what: "apply" | "discard", resolve: Record<string, Resolution> = {}) => {
      try {
        if (what === "discard") {
          const name = findDraft(apis.current.get(parentId)!, draftId)?.name ?? "draft";
          discardDraftNow(parentId, draftId);
          showToast(`Discarded the draft “${name}”`);
          return;
        }
        const r = await applyDraftNow(parentId, draftId, resolve);
        const done = [r.touched.length && `${r.touched.length} added or changed`, r.removed.length && `${r.removed.length} removed`].filter(Boolean).join(", ") || "no changes";
        showToast(`Applied the draft “${r.name}”: ${done}${r.version ? `. Saved as the version “Draft: ${r.name}”` : ""}. ⌘Z undoes it`);
      } catch (e) {
        showToast((e as Error).message, true);
      }
    },
    [applyDraftNow, discardDraftNow, showToast],
  );

  const reloadFromContent = useCallback(
    async (id: string, content: string) => {
      const api = apis.current.get(id);
      if (!api) return;
      let scene: LoadedScene;
      try {
        scene = await parseDrawing(content);
      } catch (e) {
        showToast(`Could not reload: ${(e as Error).message}`, true);
        return;
      }
      setMeta(api, scene.meta);
      if (id === activeRef.current) setPalette([...scene.meta.palette]);
      api.addFiles(Object.values(scene.files));
      api.updateScene({
        elements: scene.elements,
        appState: scene.appState as AppState,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      api.history.clear();
      baselines.current.set(id, apiSceneHash(api));
      patchTab(id, { dirty: false, conflict: null });
      void bridge.deleteRecovery(id);
    },
    [patchTab, showToast],
  );

  const onResolveConflict = useCallback(
    (id: string, reload: boolean) => {
      const tab = getTab(id);
      if (!tab?.conflict) return;
      if (reload) void reloadFromContent(id, tab.conflict.content);
      else {
        patchTab(id, { conflict: null });
        scheduleBackground(id);
      }
    },
    [patchTab, reloadFromContent, scheduleBackground],
  );

  // ---------- commands ----------

  const onCommand = useCallback(
    async (cmd: MenuCommand) => {
      const ts = tabsRef.current;
      const idx = ts.findIndex((t) => t.id === activeRef.current);
      switch (cmd.type) {
        case "new":
          return void newTab();
        case "open":
          return openFiles(await bridge.openDialog());
        case "save":
          return void (await save(activeRef.current));
        case "saveAs":
          return void (await save(activeRef.current, true));
        case "saveTemplate": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          if (!api.getSceneElements().length) return showToast("Draw something first: a template is a copy of the whole drawing.", true);
          setSaveSelection({ ...drawingForTemplate(api, getTab(activeRef.current)?.title ?? "Template"), template: true });
          return;
        }
        case "print": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          if (!api.getSceneElements().length) return showToast("Nothing to print: the drawing is empty.", true);
          // One sheet per page (frame), on Print layout's paper at actual size when it is on, else
          // scaled onto A4. The print dialog picks the printer, copies and pages.
          const pv = settingsRef.current?.pageView;
          try {
            const r = await renderExport(api, {
              ...DEFAULT_EXPORT_OPTIONS,
              format: "pdf",
              scope: listFrames(api).length ? "frames" : "all",
              pageSize: pv?.enabled ? pv.size : "a4",
              actualSize: !!pv?.enabled,
              print: true,
            });
            if (r.printed) showToast(`Sent ${r.pages ?? 1} page${r.pages === 1 ? "" : "s"} to the printer.`);
          } catch (e) {
            showToast(`Could not print: ${e instanceof Error ? e.message : String(e)}`, true);
          }
          return;
        }
        case "export":
          setExportFormat(undefined);
          if (apis.current.get(activeRef.current)) setExportOpen(true);
          return;
        case "commandPalette": {
          if (cmd.newDrawing) {
            // New from template: pick it in a new tab, not on top of the open drawing. An empty,
            // unsaved tab is used as is. The palette shows once the new tab's Excalidraw is ready.
            const tab = getTab(activeRef.current);
            const api = apis.current.get(activeRef.current);
            const blank = tab && !tab.filePath && !tab.dirty && !tab.draft && api && api.getSceneElements().length === 0;
            if (!blank) newTab();
            setPaletteQuery(cmd.query ?? "");
            setPaletteOpen(true);
            return;
          }
          setPaletteQuery(cmd.query ?? "");
          if (apis.current.get(activeRef.current)) setPaletteOpen(true);
          return;
        }
        case "togglePages":
          return togglePages();
        case "toggleGrid": {
          const g = settingsRef.current?.grid ?? DEFAULT_GRID;
          void bridge.updateSettings({ grid: { ...g, enabled: !g.enabled } });
          return;
        }
        case "gridSettings":
          setGridPanel(true);
          return;
        case "snapToGrid": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const { moved: n, kept } = snapSelectionToGrid(api, (settingsRef.current?.grid ?? DEFAULT_GRID).size);
          const note = keptNote(kept);
          showToast(n ? `Snapped ${n} item${n === 1 ? "" : "s"} to the grid${note ? ` (${note})` : ""}` : note ? `Nothing snapped: ${note}` : "Nothing to snap: select shapes first, or they are already on the grid");
          return;
        }
        case "tidyLayout":
        case "relayout": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const fail = (e: unknown) =>
            showToast(e instanceof Error && /nothing to (lay out|tidy)/.test(e.message) ? "Nothing to arrange: select at least two shapes, icons or groups (or a zone)." : `${cmd.type === "relayout" ? "Auto layout" : "Tidy"} failed: ${e instanceof Error ? e.message : String(e)}`, true);
          try {
            if (cmd.type === "tidyLayout") showToast(tidyLayout(api).message);
            else relayout(api).then((r) => showToast(r.message), fail);
          } catch (e) {
            fail(e);
          }
          return;
        }
        case "nextLayout": {
          const diagram = diagramOf(apis.current.get(activeRef.current));
          bridge.nextLayout({ diagram: diagram ?? undefined }).then(
            (r) => {
              const q = r.quality as { layouts?: number; layoutChoice?: number; score?: number } | undefined;
              showToast(q?.layouts && q.layouts > 1 ? `Layout ${(q.layoutChoice ?? 0) + 1} of ${q.layouts} (score ${q.score}; lower is cleaner). Undo goes back.` : "This diagram has only one layout.");
            },
            (e) => showToast(`Other layout failed: ${e instanceof Error ? e.message : String(e)}`, true),
          );
          return;
        }
        case "toggleLint":
          return toggleLint();
        case "togglePinPanel":
          return togglePinPanel();
        case "toggleMinimap":
          return toggleMinimap();
        case "toggleLayers":
          return toggleLayers();
        case "toggleCodePane":
          return toggleCodePane();
        case "toggleJumpsEverywhere":
        case "jumpsEverywhere": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const cur = getJumps(api);
          const next =
            cmd.type === "toggleJumpsEverywhere"
              ? cur
                ? null
                : { style: "arc" as const, size: 8 }
              : cmd.style === "none"
                ? null
                : { style: cmd.style, size: cmd.size ?? cur?.size ?? 8 };
          setJumpsEverywhere(api, next);
          showToast(next ? `Line jumps at every crossing: ${jumpsLabel(next)}` : "Line jumps at every crossing: off");
          return;
        }
        case "togglePageView": {
          const s = settingsRef.current;
          if (s) void bridge.updateSettings({ pageView: { ...s.pageView, enabled: !s.pageView.enabled } });
          return;
        }
        case "addBadge": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const n = addBadgeToNodes(api, { kind: cmd.kind, key: cmd.key });
          showToast(n ? `Badge "${cmd.key}" on ${n} shape${n === 1 ? "" : "s"}` : `No shapes with a "${cmd.key}" property (select shapes to add it anyway)`, !n);
          return;
        }
        case "clearBadges": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const n = clearBadges(api);
          showToast(n ? `Badges removed from ${n} shape${n === 1 ? "" : "s"}` : "No badges to remove");
          return;
        }
        case "refreshInfra": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          // The imported diagram: the one the selection belongs to, else the only one with an origin.
          const all = [...diagramsIn(api.getSceneElements() as never)].filter(([, d]) => d.spec?.origin);
          const sel = api.getAppState().selectedElementIds;
          const hit = all.find(([, d]) => d.elements.some((e) => sel[e.id])) ?? (all.length === 1 ? all[0] : null);
          if (!hit) return showToast(all.length ? "Select a shape of the imported diagram to refresh" : "No diagram here was imported from infrastructure (Import… → Infrastructure)", true);
          showToast(`Reading ${hit[1].spec!.origin!.source} again…`);
          bridge
            .importInfra({ refresh: hit[0], drawing: activeRef.current })
            .then((r) => {
              const removed = (r.removed as string[] | undefined)?.length ?? 0;
              const added = (r.added as string[] | undefined)?.length ?? 0;
              showToast(`Refreshed from ${r.source}: ${added} new, ${removed} removed (greyed out)`);
            })
            .catch((e: Error) => showToast(`Refresh failed: ${e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, "")}`, true));
          return;
        }
        case "dataSources":
          if (apis.current.get(activeRef.current)) setDataOpen(true);
          return;
        case "conditionalFormatting":
          if (apis.current.get(activeRef.current)) setRulesOpen(true);
          return;
        case "drawingScale":
          if (apis.current.get(activeRef.current)) setScaleOpen(true);
          return;
        case "masterPage":
          if (apis.current.get(activeRef.current)) setMasterOpen(true);
          return;
        case "dimensionLine": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          armDimension(api);
          showToast("Draw a line: it becomes a dimension line showing its length");
          return;
        }
        case "measureLines": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const r = measureSelection(api);
          showToast(r.message, r.warn);
          return;
        }
        case "clearGuides": {
          const api = apis.current.get(activeRef.current);
          if (api) {
            setGuides(api, []);
            showToast("Guide lines removed");
          }
          return;
        }
        case "toggleRulers": {
          const s = settingsRef.current;
          if (s) void bridge.updateSettings({ rulers: !s.rulers });
          return;
        }
        case "replaceShape": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          if (!canReplaceSelection(api)) return showToast("Select shapes or icons to replace", true);
          setReplacing(true);
          return;
        }
        case "editStyle": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const t = editStyleTarget(api);
          if (typeof t === "string") showToast(t, true);
          else setStyleEditing(t);
          return;
        }
        case "selectWhere":
        case "matchSize": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const r = cmd.type === "selectWhere" ? selectPick(api, cmd.pick) : matchSelectionSize(api, cmd.dimension);
          showToast(r.message, r.warn);
          return;
        }
        case "layoutAs": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          layoutAs(api, cmd.kind).then(
            (r) => showToast(r.message),
            (e) =>
              showToast(e instanceof Error && /nothing to lay out/.test(e.message) ? "Nothing to lay out: select at least two shapes, icons or groups (or a zone), or none for the whole drawing." : `Layout failed: ${e instanceof Error ? e.message : String(e)}`, true),
          );
          return;
        }
        case "labelProperty": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const r = addPlaceholderToLabels(api, cmd.key);
          showToast(r.changed ? `Labels show %${cmd.key}%: ${r.changed} shape${r.changed === 1 ? "" : "s"}` : `No shapes with ${cmd.key} (select shapes to add it anyway)`, !r.changed);
          return;
        }
        case "drawZone": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const kind = cmd.kind && isZoneKind(cmd.kind) ? cmd.kind : "vpc";
          armZoneTool(api, kind, contentRef.current);
          showToast(`Drag a box for the ${kindTitle(kind)} zone (a click makes a default size; Esc cancels). Shapes inside it join it`);
          return;
        }
        case "zoneAround": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const kind = cmd.kind && isZoneKind(cmd.kind) ? cmd.kind : "group";
          try {
            const id = zoneAroundSelection(api, kind);
            if (!id) return showToast("Select the shapes to put in the zone first", true);
            editZoneTitle(api, id);
          } catch (e) {
            showToast(e instanceof Error ? e.message : String(e), true);
          }
          return;
        }
        case "zoneOp": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const z = selectedZone(api);
          if (!z) return showToast("Select a zone first (click its title)", true);
          if (cmd.op === "rename") editZoneTitle(api, z.id);
          else if (cmd.op === "kind") {
            if (!cmd.kind || !isZoneKind(cmd.kind)) return;
            setZoneKind(api, z.id, cmd.kind);
            showToast(`Zone is now a ${kindTitle(cmd.kind)}`);
          } else if (cmd.op === "fit") {
            if (!fitZone(api, z.id)) showToast("The zone is empty: nothing to fit around", true);
          } else if (cmd.op === "selectContents") {
            const n = selectZoneContents(api, z.id);
            showToast(n ? `${n} element${n === 1 ? "" : "s"} selected` : "The zone is empty", !n);
          } else if (cmd.op === "remove") {
            removeZone(api, z.id);
            showToast("Zone removed; its contents stay");
          } else if (cmd.op === "fold") {
            const folded = foldZone(api, z.id);
            showToast(folded ? "Zone folded: its contents are hidden (click ▸ or Fold / unfold again to open it)" : "Zone unfolded");
          }
          return;
        }
        case "insertSwimlanes": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const r = createSwimlanes(api, { orientation: cmd.orientation ?? "horizontal", lanes: cmd.lanes ?? 3 }, commitZone);
          showToast(`Swimlanes: ${r.lanes.length} ${r.orientation === "vertical" ? "columns" : "lanes"}. Click a lane's title to resize it; right-click it for Lane (add, move, delete)`);
          return;
        }
        case "laneOp": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const sel = selectedLane(api);
          if (!sel) return showToast("Select a lane first (click its title)", true);
          if (cmd.op === "rename") {
            if (!sel.lane) return showToast("Select a lane first (click its title)", true);
            editZoneTitle(api, sel.lane.id);
            return;
          }
          try {
            const r = laneOp(api, sel.pool.id, sel.lane?.id ?? null, cmd.op, commitZone);
            showToast(r.message);
          } catch (e) {
            showToast(e instanceof Error ? e.message : String(e), true);
          }
          return;
        }
        case "unfoldZones": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const n = unfoldEverything(api);
          showToast(n ? `${n} zone${n === 1 ? "" : "s"} unfolded` : "No folded zones", !n);
          return;
        }
        case "insertTable": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const rows = cmd.rows ?? 3;
          const cols = cmd.cols ?? 3;
          insertTable(api, Array.from({ length: rows }, () => Array.from({ length: cols }, () => "")));
          showToast(`Table inserted (${rows} × ${cols}): double-click a cell to type, Tab moves to the next`);
          return;
        }
        case "tableOp": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const r = tableOp(api, cmd.op);
          return showToast(r.message, r.warn);
        }
        case "copyTable": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const text = tableText(api, cmd.format);
          if (!text) return showToast("Select a table first", true);
          await bridge.copyToClipboard({ text });
          return showToast(`Copied the table as ${cmd.format === "csv" ? "CSV" : "Markdown"}`);
        }
        case "inventoryTable": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const entries = inventoryEntries(extractGraph(api.getSceneElements() as never)).filter((e) => !cmd.ids || cmd.ids.includes(e.id));
          if (!entries.length) return showToast("No nodes to list: label shapes or add properties first", true);
          const cols = ["name", "kind", "zone", "ip", "hostname", "vlan", "role", "owner", "notes"] as const;
          const used = cols.filter((c) => c === "name" || entries.some((e) => e[c]));
          const head = used.map((c) => c[0].toUpperCase() + c.slice(1));
          insertTable(api, [head, ...entries.map((e) => used.map((c) => e[c]))], { header: true });
          setInventoryOpen(false);
          return showToast(`Inventory inserted as a table (${entries.length} row${entries.length === 1 ? "" : "s"})`);
        }
        case "createComponent":
        case "editComponent":
        case "detachInstance":
        case "selectInstances": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const ids = selectedIdList(api);
          if (!ids.length) return showToast(cmd.type === "createComponent" ? "Select the shapes that make up the component first" : "Select a component instance first", true);
          if (cmd.type === "createComponent") {
            const text = api.getSceneElements().find((e) => ids.includes(e.id) && e.type === "text") as { text?: string } | undefined;
            setComponentNaming((text?.text ?? "").split("\n")[0].trim().slice(0, 40) || "Component");
            return;
          }
          if (!instancesOfIds(api, ids).length) return showToast("The selection is not a component instance", true);
          if (cmd.type === "editComponent") {
            const err = startEdit(activeRef.current, api, instancesOfIds(api, ids)[0].members[0].id);
            if (err) showToast(err, true);
            return;
          }
          if (cmd.type === "detachInstance") {
            const n = detachInstances(api, ids);
            return showToast(`Detached ${n} instance${n === 1 ? "" : "s"}: now plain shapes`);
          }
          const n = selectAllInstances(api, ids);
          return showToast(`Selected ${n} instance${n === 1 ? "" : "s"}`);
        }
        case "togglePin": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const r = togglePinSelection(api);
          showToast(r.message, r.warn);
          return;
        }
        case "trace":
        case "tracePath": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const nodes = selectedTraceNodes(api);
          // ⇧⌥⌘T again with the trace's own start selected (or nothing traceable) ends it.
          if (cmd.type === "trace" && getTrace() && (!nodes.length || getTrace()!.from.join() === nodes.join())) {
            endTrace();
            return;
          }
          if (cmd.type === "tracePath" ? nodes.length !== 2 : !nodes.length) {
            showToast(cmd.type === "tracePath" ? "Select two nodes to trace the paths between them" : "Select a node or zone with arrows to trace", true);
            return;
          }
          try {
            const t = startTrace(activeRef.current, api, cmd.type === "tracePath" ? { from: [nodes[0]], to: nodes[1], direction: "down", depth: 0, kinds: [] } : { from: nodes, direction: getTrace()?.direction ?? "down", depth: getTrace()?.depth ?? 0, kinds: [] });
            if (cmd.type === "tracePath" && !t.paths?.length) showToast("No path between these two nodes (arrows are followed in their direction)", true);
          } catch (e) {
            showToast((e as Error).message, true);
          }
          return;
        }
        case "present":
          if (apis.current.get(activeRef.current)) setPresenting(true);
          return;
        case "toggleFlows":
          setFlowsOpen((v) => {
            localStorage.setItem("mydraw.flowsPanel", v ? "0" : "1");
            return !v;
          });
          return;
        case "playFlow": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const flows = getFlows(api).filter((f) => f.steps.length);
          const pick = flows.find((f) => f.id === (cmd.flowId ?? localStorage.getItem("mydraw.flowsPanelFlow"))) ?? flows[0];
          if (!pick) {
            showToast("This drawing has no flows yet: make one in the Flows panel", true);
            setFlowsPanel(true);
            return;
          }
          playFlow(activeRef.current, api, pick.id);
          return;
        }
        case "clickAction":
        case "runClickAction":
        case "clearClickAction": {
          // Click actions (item 32): set in Properties (On click), run like a ⌘-click, or removed.
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const sel = selectedIds(api);
          if (!sel.length) return showToast("Select a shape first", true);
          if (cmd.type === "clearClickAction") {
            const n = setActions(api, linkOwners(api).map((e) => e.id), null);
            return showToast(n ? `Removed ${n} click action${n === 1 ? "" : "s"}` : "The selection has no click action", !n);
          }
          if (cmd.type === "runClickAction") {
            const hit = actionFor(api, api.getSceneElements().find((e) => e.id === sel[0]) ?? null);
            if (!hit) return showToast("The selected shape has no click action (Properties → On click)", true);
            return runEditorAction(api, hit.action, {
              playFlow: (flowId) => playFlow(activeRef.current, api, flowId),
              openLink: (link) => void onOpenLinkRef.current(activeRef.current, link),
              toast: (text, error) => showToast(text, error),
            });
          }
          const kind = document.querySelector<HTMLSelectElement>(".md-props-action-kind");
          if (!kind) return showToast("Select one shape: its Properties have an On click row", true);
          kind.scrollIntoView({ block: "nearest" });
          kind.focus();
          return;
        }
        case "drafts": {
          // In a draft tab the dialog lists its drawing's drafts.
          const own = getTab(activeRef.current);
          const parentId = own?.draft?.parent ?? activeRef.current;
          if (apis.current.get(parentId)) setDraftsFor(parentId);
          return;
        }
        case "newDraft": {
          const own = getTab(activeRef.current);
          try {
            openDraft(own?.draft?.parent ?? activeRef.current, undefined, "Draft");
          } catch (e) {
            showToast((e as Error).message, true);
          }
          return;
        }
        case "applyDraft":
        case "discardDraft": {
          const own = getTab(activeRef.current);
          if (!own?.draft) {
            showToast("Open a draft first (File → Versions and drafts → Drafts…)", true);
            if (apis.current.get(activeRef.current)) setDraftsFor(activeRef.current);
            return;
          }
          if (cmd.type === "discardDraft") return void runDraftAction(own.draft.parent, own.draft.id, "discard");
          // Conflicts are settled in the draft bar.
          (document.querySelector(".md-draft-apply") as HTMLButtonElement | null)?.click();
          return;
        }
        case "sequenceFromFlow": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const flows = getFlows(api).filter((f) => f.steps.length);
          const pick = flows.find((f) => f.id === (cmd.flowId ?? localStorage.getItem("mydraw.flowsPanelFlow"))) ?? flows[0];
          if (!pick) {
            showToast("This drawing has no flows yet: make one in the Flows panel", true);
            setFlowsPanel(true);
            return;
          }
          try {
            const r = showSequence(api, pick.id, commitZone, { force: true });
            if (r) {
              const frame = api.getSceneElements().filter((e) => e.id === r.frame);
              api.scrollToContent(frame, { fitToViewport: true, viewportZoomFactor: 0.85, animate: true });
              showToast(`Sequence diagram of “${pick.name}”: ${r.participants.length} lifelines, ${r.messages.length} messages. It is drawn again when the flow changes`);
            }
          } catch (e) {
            showToast(e instanceof Error ? e.message : String(e), true);
          }
          return;
        }
        case "saveTraceAsFlow": {
          const t = getTrace();
          const api = apis.current.get(activeRef.current);
          if (!t || !api || t.api !== api) {
            showToast("Trace something first (⇧⌥⌘T), then save it as a flow", true);
            return;
          }
          const label = (id: string) => t.graph.nodes.get(id)?.label || id;
          const name = t.to !== undefined ? `${label(t.from[0])} → ${label(t.to)}` : `Trace ${t.from.map(label).join(", ")}`;
          const { flows, flow } = upsertFlow(getFlows(api), { ...flowFromTrace(name, t.graph, t.result, t.paths), name: getFlows(api).some((f) => f.name === name) ? `${name} (${getFlows(api).length + 1})` : name });
          setFlows(api, flows);
          localStorage.setItem("mydraw.flowsPanelFlow", flow.id);
          setFlowsPanel(true);
          showToast(`Saved as flow "${flow.name}" (${flow.steps.length} steps)`);
          return;
        }
        case "versionHistory":
        case "saveNamedVersion":
          if (!apis.current.get(activeRef.current)) return;
          if (!tabsRef.current.find((t) => t.id === activeRef.current)?.filePath) return showToast("Save the drawing first: its version history starts with the first save.", true);
          setHistoryNameFirst(cmd.type === "saveNamedVersion");
          setHistoryOpen(true);
          return;
        case "quickConnectSettings":
          setShortcutsOpen(true);
          return;
        case "fonts":
          setFontsOpen(true);
          return;
        case "toggleBold":
        case "toggleItalic": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const r = toggleTextStyle(api, cmd.type === "toggleBold" ? "bold" : "italic");
          if (typeof r === "string") showToast(r, true);
          return;
        }
        case "importText":
          setImportTab(cmd.tab);
          if (apis.current.get(activeRef.current)) setImportOpen(true);
          return;
        case "help":
          setHelpTopic(cmd.topic);
          setHelpOpen(true);
          return;
        case "setup":
          setSetupMoveOnly(false);
          setSetupOpen(true);
          return;
        case "askClaude":
          if (apis.current.get(activeRef.current)) setAskOpen((open) => !open);
          return;
        case "tidyWithClaude":
        case "polishWithClaude":
        case "documentDiagram": {
          const api = apis.current.get(activeRef.current);
          const tab = tabsRef.current.find((t) => t.id === activeRef.current);
          if (!api || !tab) return;
          setAskOpen(true);
          const mode = cmd.type === "tidyWithClaude" ? "tidy" : cmd.type === "polishWithClaude" ? "polish" : "document";
          void startAsk(askRequest(api, { id: tab.id, title: tab.title }, mode, "", settingsRef.current?.askClaude.model ?? "sonnet"));
          return;
        }
        case "imageToDiagram": {
          const api = apis.current.get(activeRef.current);
          const tab = tabsRef.current.find((t) => t.id === activeRef.current);
          if (!api || !tab) return;
          if (askBusy()) return showToast("Claude is still working on the last request. Wait for it or press Cancel in the Ask box.", true);
          try {
            let el = cmd.pick ? null : selectedPicture(api);
            let url: string | undefined = el?.fileId ? api.getFiles()[el.fileId]?.dataURL : undefined;
            let name: string | undefined;
            if (!el || !url) {
              const f = await bridge.pickImageFile();
              if (!f) return;
              el = await insertPicture(api, f.dataUrl, f.name);
              url = f.dataUrl;
              name = f.name;
            }
            const image = {
              ...(await pictureForClaude(url)),
              sourceId: el.id,
              bounds: { x: Math.round(el.x), y: Math.round(el.y), width: Math.round(el.width), height: Math.round(el.height) },
              ...(name ? { name } : {}),
            };
            setAskOpen(true);
            void startAsk(askRequest(api, { id: tab.id, title: tab.title }, "image", cmd.focus ?? "", settingsRef.current?.askClaude.model ?? "sonnet", false, { image }));
          } catch (e) {
            showToast(e instanceof Error ? e.message : String(e), true);
          }
          return;
        }
        case "cleanUpSketch": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const sel = selectedIds(api);
          const strokes = freehandOf(api, sel.length ? sel : undefined);
          if (!strokes.length) return showToast(sel.length ? "Select pen strokes (freehand) to clean up." : "There are no pen strokes to clean up.", true);
          const r = cleanUpSketch(api, sel.length ? sel : undefined);
          if (!r.shapes.length) return showToast("No clear shapes found: the strokes stay as they are.", true);
          const counts = Object.entries(r.shapes.reduce<Record<string, number>>((m, s) => ({ ...m, [s.kind]: (m[s.kind] ?? 0) + 1 }), {}))
            .map(([k, n]) => `${n} ${k}${n === 1 ? "" : "s"}`)
            .join(", ");
          const kept = r.left.length ? ` ${r.left.length} stroke${r.left.length === 1 ? "" : "s"} kept as drawn${r.text.length ? " (handwriting)" : ""}.` : "";
          showToast(`Cleaned up: ${counts}.${kept}`);
          return;
        }
        case "exportDoc": {
          const api = apis.current.get(activeRef.current);
          const tab = tabsRef.current.find((t) => t.id === activeRef.current);
          if (!api || !tab) return;
          saveDocument({ api, title: tab.title, filePath: tab.filePath })
            .then((r) => r && showToast(savedMessage(r)))
            .catch((e: Error) => showToast(e.message, true));
          return;
        }
        case "checkUpdates":
          void bridge.updateAction("check").catch((e: Error) => showToast(e.message, true));
          return;
        case "inventory":
          if (apis.current.get(activeRef.current)) setInventoryOpen(true);
          return;
        case "findReplace":
          if (apis.current.get(activeRef.current)) setFindOpen(true);
          return;
        case "copyAs": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          try {
            await bridge.copyToClipboard(await renderClipboard(api, cmd.format, loadExportOptions()));
            showToast(`Copied as ${cmd.format === "mermaid" ? "Mermaid" : cmd.format.toUpperCase()}`);
          } catch (e) {
            showToast(`Copy failed: ${(e as Error).message}`, true);
          }
          return;
        }
        case "closeTab":
          return closeTab(activeRef.current);
        case "nextTab":
          if (ts.length) setActive(ts[(idx + 1) % ts.length].id);
          return;
        case "prevTab":
          if (ts.length) setActive(ts[(idx - 1 + ts.length) % ts.length].id);
          return;
        case "selectTab":
          if (ts[cmd.index]) setActive(ts[cmd.index].id);
          return;
        case "openRecent":
          return openFiles(await bridge.openRecent(cmd.path));
        case "clearRecent":
          return bridge.clearRecent();
        case "toggleStencils":
          return togglePanel();
        case "saveStencil":
          return openSaveStencil();
        case "quickSaveStencil":
          return quickSaveStencil();
        case "copyLook":
          return copyLook();
        case "pasteLook":
          return pasteLook();
        case "toggleSetting":
        case "setSetting": {
          const s = settingsRef.current;
          if (!s) return;
          void bridge.updateSettings(cmd.type === "toggleSetting" ? toggledSetting(cmd.key, s) : patchedSetting(cmd.patch, s));
          if (cmd.type === "setSetting" && "panelOrder" in cmd.patch) showToast("Panel sections are back in their default order.");
          return;
        }
        case "arrange":
          if (!runArrange(activeRef.current, cmd.action)) showToast(cmd.action.startsWith("Distribute") ? "Select at least 3 shapes or icons to distribute." : "Select at least 2 shapes or icons to align.", true);
          return;
        case "routeAround": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const { count: n, scope } = routeArrowsAround(api);
          const where = scope === "all" ? " (the whole drawing)" : " (the selection and arrows attached to it)";
          showToast(n ? `Routed ${n} arrow${n === 1 ? "" : "s"} around shapes${where}` : scope === "all" ? "No arrows to route" : "No arrows in or attached to the selection", !n);
          return;
        }
        case "linkSelection":
          return void linkSelectionToDrawing();
        case "clearLinks":
          return clearSelectionLinks();
        case "addLegend": {
          const api = apis.current.get(activeRef.current);
          if (!api) return;
          const n = addLegend(api);
          showToast(n ? `Legend added (${n} row${n === 1 ? "" : "s"}). It explains colors, line styles and icons; add it again after changes` : "Nothing to explain yet: a legend lists the kinds of shapes, arrows and icons in the drawing", !n);
          return;
        }
        case "arrangePanel":
          return toggleArranging();
        case "applyTemplate":
          try {
            await bridge.applyTemplate(cmd.name);
          } catch (e) {
            showToast(`Template failed: ${(e as Error).message}`, true);
          }
          return;
        case "excalidrawHelp":
          return openExcalidrawHelp();
        case "tour":
          setHelpOpen(false);
          setTourStep(0);
          return;
        case "whatsNew":
          setWhatsNewOpen(true);
          return;
        case "sampleDrawing":
          return void openSample();
        case "settings":
          setSettingsOpen(true);
          return;
        case "tabOp": {
          const tab = getTab(cmd.tabId);
          if (!tab) return;
          const at = ts.findIndex((t) => t.id === cmd.tabId);
          if (cmd.op === "close") return closeTab(cmd.tabId);
          if (cmd.op === "closeOthers" || cmd.op === "closeRight") {
            const victims = cmd.op === "closeOthers" ? ts.filter((t) => t.id !== cmd.tabId) : ts.slice(at + 1);
            setActive(cmd.tabId);
            for (const t of victims) await closeTab(t.id);
            return;
          }
          if (cmd.op === "duplicate") {
            const api = apis.current.get(cmd.tabId);
            if (!api) return;
            const copy: Tab = {
              id: newId(),
              title: `${tab.title.replace(/\.excalidraw$/i, "")} copy`,
              filePath: null,
              dirty: true,
              conflict: null,
              initialData: initialDataFor({ elements: api.getSceneElements().map((e) => ({ ...e })) as never, appState: { viewBackgroundColor: api.getAppState().viewBackgroundColor } as never, files: api.getFiles() as never }, settingsRef.current?.drawingStyle ?? "clean"),
            };
            commitTabs((list) => [...list.slice(0, at + 1), copy, ...list.slice(at + 1)]);
            setActive(copy.id);
            return;
          }
          if (!tab.filePath) return showToast("This drawing isn't saved to a file yet", true);
          if (cmd.op === "reveal") return void bridge.revealFile(tab.filePath);
          await bridge.copyToClipboard({ text: tab.filePath });
          return showToast("Path copied");
        }
      }
    },
    [closeTab, newTab, openFiles, openSaveStencil, quickSaveStencil, copyLook, pasteLook, save, setActive, showToast, toggleLint, togglePinPanel, togglePages, togglePanel, setGridPanel, setFlowsPanel, openDraft, runDraftAction],
  );
  onCommandRef.current = onCommand;

  // Main process saves settings and broadcasts them back (settings:changed), which updates state.
  const onSettings = useCallback((patch: Partial<Settings>) => void bridge.updateSettings(patch), []);

  const onCommandSync = useCallback((cmd: MenuCommand) => void onCommand(cmd), [onCommand]);

  const closing = useRef(false);
  const beforeClose = useCallback(async () => {
    if (closing.current) return;
    closing.current = true;
    try {
      await runCloseFlowRef.current();
    } catch (e) {
      // Main waits for an answer: without one, quitting hangs (and an update could relaunch later).
      showToast(`Could not close: ${(e as Error).message}`, true);
      bridge.closeCancelled();
    } finally {
      closing.current = false;
    }
  }, [showToast]);

  const runCloseFlow = async () => {
    // Drafts go into their drawings first, then autosave flushes file-backed tabs.
    for (const tabId of draftSessions().keys()) flushDraft(tabId);
    for (const t of tabsRef.current) {
      if (t.dirty && !needsPrompt(t)) await save(t.id);
    }
    const unsaved = tabsRef.current.filter((t) => t.dirty);
    if (unsaved.length) {
      const choice = await bridge.askUnsaved(unsaved.map((t) => t.title));
      if (choice === "cancel") return bridge.closeCancelled();
      if (choice === "save") {
        for (const t of unsaved) {
          setActive(t.id);
          if (!(await save(t.id))) return bridge.closeCancelled();
        }
      }
    }
    for (const t of tabsRef.current) {
      if (!t.dirty) await flushImage(t.id);
      clearTimers(t.id);
      await bridge.deleteRecovery(t.id);
    }
    bridge.readyToClose();
  };
  const runCloseFlowRef = useRef(runCloseFlow);
  runCloseFlowRef.current = runCloseFlow;

  // ---------- startup + IPC subscriptions ----------

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const settings = await bridge.getSettings();
      settingsRef.current = settings;
      setSettings(settings);

      try {
        const index = await bridge.libraryIndex();
        libraryRef.current = index;
        setLibraryIndex(index);
      } catch (e) {
        showToast(`Could not load the stencil library: ${(e as Error).message}`, true);
      }

      const recovered = await bridge.listRecovery();
      for (const r of recovered) {
        try {
          const scene = await parseDrawing(r.content);
          const id = newId();
          baselines.current.set(id, RECOVERED);
          commitTabs((ts) => [
            ...ts,
            {
              id,
              title: r.title,
              filePath: r.filePath,
              dirty: true,
              // Changed on disk after the crash: autosave holds off until the user picks a version.
              conflict: r.diskChanged ?? null,
              meta: scene.meta,
              initialData: initialDataFor(scene, settings.drawingStyle),
            },
          ]);
          const { diskChanged: _d, ...entry } = r;
          void _d;
          await bridge.writeRecovery({ ...entry, tabId: id });
          if (r.filePath) void bridge.watchFile(r.filePath);
        } catch {
          // unreadable recovery entry: drop it
        }
        await bridge.deleteRecovery(r.tabId);
      }
      if (tabsRef.current.length) {
        setActive(tabsRef.current[0].id);
        showToast(`Recovered ${tabsRef.current.length} unsaved drawing(s) from last session.`);
      }

      await openFiles(await bridge.takePendingFiles());
      if (!tabsRef.current.length) newTab();

      // Installed app run from the wrong place (updates and the mydraw command need it in
      // Applications): the first time a Set up window with only that step, later a banner. The
      // command and Claude Code steps wait until they are wanted (welcome screen, Ask Claude,
      // Claude → Command line & Claude Code…), so a new user meets the drawing first.
      try {
        const setup = await bridge.setupStatus();
        if (setup.packaged && setup.location.state === "move") {
          if (!settings.setupShown) {
            setSetupMoveOnly(true);
            setSetupOpen(true);
          } else setMoveBanner(setup.location.reason ?? "mydraw is not in Applications");
        }
      } catch {
        // not important enough to bother anyone
      }
      // Help: the tour once on a new install; What's new once after an update (a new install has nothing new).
      if (!bridge.isTest) {
        if (!settings.help.tourDone) tourPending.current = true;
        if (settings.help.lastVersion !== APP_VERSION) {
          if (settings.help.lastVersion && settings.help.tourDone) setWhatsNewOpen(true);
          void bridge.updateSettings({ help: { ...settings.help, lastVersion: APP_VERSION } });
        }
      }
    })();
  }, [commitTabs, newTab, openFiles, setActive, showToast]);

  useEffect(() => {
    const offs = [
      bridge.onMenu((cmd) => void onCommand(cmd)),
      bridge.onOpenFiles((files) => void openFiles(files)),
      bridge.onBeforeClose(() => void beforeClose()),
      bridge.onFileChangedOnDisk((file) => {
        const tab = tabsRef.current.find((t) => t.filePath === file.path);
        if (!tab) return;
        if (tab.dirty) patchTab(tab.id, { conflict: file });
        else void reloadFromContent(tab.id, file.content);
      }),
      bridge.onLibraryChanged((index) => {
        libraryRef.current = index;
        setLibraryIndex(index);
      }),
      bridge.onSettingsChanged((s) => {
        const prev = settingsRef.current;
        settingsRef.current = s;
        setSettings(s);
        if (prev?.drawingStyle !== s.drawingStyle) {
          for (const api of apis.current.values()) {
            api.updateScene({
              appState: drawingStyleAppState(s.drawingStyle) as AppState,
              captureUpdate: CaptureUpdateAction.NEVER,
            });
          }
        }
        if (s.autosave && !prev?.autosave) {
          for (const t of tabsRef.current) if (t.dirty) scheduleBackground(t.id);
        } else if (!s.autosave && prev?.autosave) {
          // Turned off: autosaves already waiting must not write.
          for (const t of timers.current.values()) {
            window.clearTimeout(t.autosave);
            t.autosave = undefined;
            t.autosaveSince = undefined;
          }
        }
      }),
    ];
    // Excalidraw's own ⇧⌘E opens its export dialog; route it to ours.
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      // Windows: AltGr (= Ctrl+Alt) typing a character such as € is not a shortcut.
      if (typesCharacter(e)) return;
      const key = e.key.toLowerCase();
      if (!e.altKey && !e.shiftKey && (e.code === "KeyB" || e.code === "KeyI")) {
        // ⌘B / ⌘I: bold / italic for the selected text and labels (not while typing in a field;
        // the text editor in Excalidraw is a textarea, so editing a text keeps its own behaviour).
        const t = e.target as HTMLElement | null;
        const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
        const api = apis.current.get(activeRef.current);
        if (!typing && api && !paletteOpenRef.current && Object.keys(api.getAppState().selectedElementIds).length) {
          e.preventDefault();
          e.stopPropagation();
          const r = toggleTextStyle(api, e.code === "KeyB" ? "bold" : "italic");
          if (typeof r === "string") showToast(r, true);
          return;
        }
      }
      if (!e.altKey && !e.shiftKey && e.code === "Quote") {
        // ⌘': our grid (Excalidraw's own ⌘' grid is never wanted: it can't be styled).
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: "toggleGrid" });
        return;
      }
      if (e.altKey && e.shiftKey && e.code === "KeyP") {
        // ⇧⌥⌘P: pin / unpin the selection (not while typing in a field).
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: "togglePin" });
        return;
      }
      if (e.altKey && !e.shiftKey && e.code === "KeyE") {
        // ⌥⌘E: diagram-as-code pane.
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: "toggleCodePane" });
        return;
      }
      if (e.altKey && e.shiftKey && e.code === "KeyT") {
        // ⇧⌥⌘T: trace dependencies of the selection (again: end the trace).
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: "trace" });
        return;
      }
      if (e.altKey && e.shiftKey && e.code === "KeyW") {
        // ⇧⌥⌘W: insert swimlanes (3 lanes).
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: "insertSwimlanes" });
        return;
      }
      if (e.altKey && e.shiftKey && (e.code === "KeyI" || e.code === "KeyK")) {
        // ⇧⌥⌘I: rebuild picture as diagram (item 17); ⇧⌥⌘K: clean up sketch (item 18).
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: e.code === "KeyI" ? "imageToDiagram" : "cleanUpSketch" });
        return;
      }
      if (e.altKey && e.shiftKey && e.code === "KeyD") {
        // ⇧⌥⌘D: drafts of the drawing (item 31).
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: "drafts" });
        return;
      }
      if (e.altKey && e.shiftKey && e.code === "KeyL") {
        // ⇧⌥⌘L: layers panel.
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: "toggleLayers" });
        return;
      }
      if (e.altKey && e.shiftKey && e.code === "KeyO") {
        // ⇧⌥⌘O: minimap.
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: "toggleMinimap" });
        return;
      }
      if (e.altKey && !e.shiftKey && e.code === "KeyP") {
        // ⌥⌘P: page navigator.
        e.preventDefault();
        togglePages();
        return;
      }
      if (e.altKey && !e.shiftKey && e.code === "KeyL") {
        // ⌥⌘L: diagram lint panel.
        e.preventDefault();
        toggleLint();
        return;
      }
      if (e.altKey && !e.shiftKey && e.code === "Enter") {
        // ⌥⌘Return: start the presentation.
        e.preventDefault();
        void onCommand({ type: "present" });
        return;
      }
      if (e.altKey && !e.shiftKey && e.code === "KeyC") {
        // ⌥⌘C: Copy look (style brush). Excalidraw's own Copy styles uses the same key; ours also
        // carries gradients, dashes, shadows and outlines.
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
        e.preventDefault();
        e.stopPropagation();
        copyLook();
        return;
      }
      if (!IS_MAC_PLATFORM && e.altKey && !e.shiftKey && e.code === "KeyS") {
        // Ctrl+Alt+S: quick save as stencil. On the Mac the menu's accelerator does it; elsewhere the
        // menu doesn't register Ctrl+Alt keys (they would swallow AltGr typing, shared/shortcuts.ts).
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: "quickSaveStencil" });
        return;
      }
      if (e.altKey && e.shiftKey && e.code === "KeyS") {
        // ⇧⌥⌘S: save the drawing as a named version (version history with the name field).
        e.preventDefault();
        e.stopPropagation();
        void onCommand({ type: "saveNamedVersion" });
        return;
      }
      if (e.altKey && e.shiftKey && e.code === "KeyV") {
        // ⇧⌥⌘V: Paste look (the loaded Copy look onto the selection), the partner of ⌥⌘C.
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
        e.preventDefault();
        e.stopPropagation();
        pasteLook();
        return;
      }
      if (e.altKey && !e.shiftKey && e.code === "KeyV") {
        // ⌥⌘V: version history.
        e.preventDefault();
        void onCommand({ type: "versionHistory" });
        return;
      }
      if (e.altKey && !e.shiftKey && e.code === "KeyU") {
        // ⌥⌘U: import a diagram from text (CSV / YAML / Mermaid).
        e.preventDefault();
        if (apis.current.get(activeRef.current)) setImportOpen(true);
        return;
      }
      if (e.altKey && !e.shiftKey && e.code === "KeyT") {
        // ⌥⌘T: inventory table.
        e.preventDefault();
        if (apis.current.get(activeRef.current)) setInventoryOpen(true);
        return;
      }
      if (e.altKey && !e.shiftKey && e.code === "KeyJ") {
        // ⌥⌘J: Ask Claude box.
        e.preventDefault();
        void onCommand({ type: "askClaude" });
        return;
      }
      if (e.altKey && !e.shiftKey && e.code === "KeyF") {
        // ⌥⌘F: find & replace (⌘F stays Excalidraw's find).
        e.preventDefault();
        if (apis.current.get(activeRef.current)) setFindOpen(true);
        return;
      }
      if (e.shiftKey && key === "e") {
        e.preventDefault();
        setExportFormat(undefined);
        if (apis.current.get(activeRef.current)) setExportOpen(true);
      } else if (!e.altKey && ((e.shiftKey && key === "p") || (!e.shiftKey && key === "k"))) {
        // ⇧⌘P always opens the palette. ⌘K does too, except with something selected, where
        // Excalidraw uses it to edit the element's link.
        const api = apis.current.get(activeRef.current);
        if (!api) return;
        if (key === "k" && Object.values(api.getAppState().selectedElementIds).some(Boolean)) return;
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener("keydown", onKey, true);
    };
  }, [beforeClose, onCommand, openFiles, patchTab, reloadFromContent, scheduleBackground, showToast, copyLook, pasteLook]);

  const active = tabs.find((t) => t.id === activeId);
  useEffect(() => {
    if (active) bridge.setWindowState({ title: `${active.title} — mydraw`, edited: active.dirty });
  }, [active?.title, active?.dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- agent control (MCP): commands forwarded by the main process ----------
  const openDraftRef = useRef(openDraft);
  openDraftRef.current = openDraft;
  const applyDraftRef = useRef(applyDraftNow);
  applyDraftRef.current = applyDraftNow;
  const discardDraftRef = useRef(discardDraftNow);
  discardDraftRef.current = discardDraftNow;

  useEffect(() => {
    const run = createAgentExecutor(
      {
        tabs: () => tabsRef.current.map(({ id, title, filePath, dirty }) => ({ id, title, filePath, dirty })),
        activeId: () => activeRef.current,
        api: (id) => apis.current.get(id),
        activate: (id) => setActive(id),
        newDrawing: (title) => newTab(title, true),
        openFiles: (files) => openFiles(files),
        save: async (id, path) => {
          const tab = getTab(id);
          if (!tab) throw new Error("drawing is closed");
          if (!path || path === tab.filePath) {
            if (!tab.filePath) throw new Error("this drawing has never been saved: pass a path");
            if (!(await save(id))) throw new Error("save failed");
            return tab.filePath;
          }
          // Save under the new path; if that fails, the tab keeps its old file (and watcher).
          const prev = { filePath: tab.filePath, title: tab.title };
          // A copy of a saved drawing gets its own version history, as with Save As.
          const api = apis.current.get(id);
          const oldHistory = api && tab.filePath ? forkHistory(api) : undefined;
          patchTab(id, { filePath: path, title: titleFromPath(path) });
          if (!(await save(id))) {
            if (api && tab.filePath) restoreHistory(api, oldHistory);
            if (getTab(id)) patchTab(id, prev);
            throw new Error(`could not save to ${path}`);
          }
          if (prev.filePath && prev.filePath !== path) void bridge.unwatchFile(prev.filePath);
          return path;
        },
        markStencilUsed: (id) => void bridge.libraryMarkUsed(id),
        insertSketch: () => (settingsRef.current ? insertSketchOf(settingsRef.current) : null),
        captionFont: (sketched, current) => captionFontId(settingsRef.current, sketched, current),
        draftOf: (id) => getTab(id)?.draft ?? null,
        openDraft: (parentTab, ref, name) => openDraftRef.current(parentTab, ref, name),
        applyDraft: (parentTab, draftId, resolve, prefer) => applyDraftRef.current(parentTab, draftId, resolve, prefer),
        discardDraft: (parentTab, draftId) => discardDraftRef.current(parentTab, draftId),
      },
      (r) => bridge.agentReply(r as AgentReply),
    );
    return bridge.onAgentCommand(run);
  }, [newTab, openFiles, patchTab, save, setActive]); // eslint-disable-line react-hooks/exhaustive-deps

  // Element pipeline: a stage changed -> every drawing re-renders and drops hidden ids from its selection.
  useEffect(
    () =>
      onPipelineChange(() => {
        for (const a of apis.current.values()) {
          repaint(a);
          deselectHidden(a, a.getSceneElements(), a.getAppState());
        }
      }),
    [],
  );

  // Stencil icon badges (item 11) find their pictures in the library.
  useEffect(() => {
    const items = libraryIndex?.items ?? [];
    setBadgeStencils(
      items.length
        ? (ref) => {
            const item = findStencil(items, ref, true);
            return item?.file ? libraryFileUrl(item.file) : null;
          }
        : null,
    );
  }, [libraryIndex]);

  // Flows changed (panel, MCP, Save trace as flow): the drawing is unsaved, a flow playing re-shows its step.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ api: ExcalidrawImperativeAPI; edited: boolean }>).detail;
      if (!d?.api) return;
      refreshFlow(d.api);
      if (!d.edited) return;
      // Sequence frames (item 30) follow their flow.
      refreshSequences(d.api, commitZone);
      for (const [id, a] of apis.current) {
        if (a !== d.api) continue;
        // Not part of the scene hash: a baseline that never matches keeps the tab unsaved until saved.
        baselines.current.set(id, RECOVERED);
        if (!getTab(id)?.dirty) patchTab(id, { dirty: true });
        scheduleBackground(id);
      }
    };
    window.addEventListener(FLOWS_EVENT, on);
    return () => window.removeEventListener(FLOWS_EVENT, on);
  }, [patchTab, scheduleBackground]);

  // Master page fields (item 21): {file} / {title} from the tab, {version} = the latest named version.
  const namedVersions = useRef(new Map<string, string>());
  useEffect(() => {
    for (const t of tabs) {
      const api = apis.current.get(t.id);
      if (!api) continue;
      const file = t.filePath ? (t.filePath.split(/[\\/]/).pop() ?? t.title) : t.title;
      setMasterInfo(api, { file, version: (t.filePath && namedVersions.current.get(t.filePath)) || "" });
      if (!t.filePath || t.dirty || !getComponents(api).some((d) => d.master)) continue;
      const path = t.filePath;
      void bridge
        .listSnapshots(path)
        .then((list) => {
          const named = list.filter((v) => v.name).sort((a, b) => b.time - a.time)[0]?.name ?? "";
          namedVersions.current.set(path, named);
          const a = apis.current.get(t.id);
          if (a) setMasterInfo(a, { file, version: named });
        })
        .catch(() => undefined);
    }
  }, [tabs, componentsTick]);

  // Layers changed (item 22): hidden / locked sets follow; an edit leaves the drawing unsaved.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ api: ExcalidrawImperativeAPI; edited: boolean }>).detail;
      if (!d?.api) return;
      refreshLayers(d.api);
      if (!d.edited) return;
      for (const [id, a] of apis.current) {
        if (a !== d.api) continue;
        baselines.current.set(id, RECOVERED);
        if (!getTab(id)?.dirty) patchTab(id, { dirty: true });
        scheduleBackground(id);
      }
    };
    window.addEventListener(LAYERS_EVENT, on);
    return () => window.removeEventListener(LAYERS_EVENT, on);
  }, [patchTab, scheduleBackground]);

  // Drafts changed (item 31): stored in the drawing's file, so the drawing is unsaved; the Drafts dialog and bar re-read them.
  const [draftsTick, setDraftsTick] = useState(0);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ api: ExcalidrawImperativeAPI; edited: boolean }>).detail;
      setDraftsTick((t) => t + 1);
      if (!d?.api || !d.edited) return;
      for (const [id, a] of apis.current) {
        if (a !== d.api || getTab(id)?.draft) continue;
        baselines.current.set(id, RECOVERED);
        if (!getTab(id)?.dirty) patchTab(id, { dirty: true });
        scheduleBackground(id);
      }
    };
    window.addEventListener(DRAFTS_EVENT, on);
    return () => window.removeEventListener(DRAFTS_EVENT, on);
  }, [patchTab, scheduleBackground]);

  // Components changed (item 19): the panel's "This drawing" tab re-reads them; an edit leaves the drawing unsaved.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ api: ExcalidrawImperativeAPI; edited: boolean }>).detail;
      setComponentsTick((t) => t + 1);
      if (!d?.api || !d.edited) return;
      for (const [id, a] of apis.current) {
        if (a !== d.api) continue;
        baselines.current.set(id, RECOVERED);
        if (!getTab(id)?.dirty) patchTab(id, { dirty: true });
        scheduleBackground(id);
      }
    };
    window.addEventListener(COMPONENTS_EVENT, on);
    return () => window.removeEventListener(COMPONENTS_EVENT, on);
  }, [patchTab, scheduleBackground]);

  // Conditional formatting: a drawing's rules changed -> apply them now.
  useEffect(() => {
    const on = (e: Event) => {
      const api = (e as CustomEvent<ExcalidrawImperativeAPI | undefined>).detail;
      for (const a of api ? [api] : apis.current.values()) syncRules(a, a.getSceneElements());
    };
    window.addEventListener(RULES_EVENT, on);
    return () => window.removeEventListener(RULES_EVENT, on);
  }, []);

  // ---------- test hook (only when launched by the smoke test) ----------

  useEffect(() => {
    if (!bridge.isTest) return;
    const api = () => apis.current.get(activeRef.current)!;
    window.__mydrawTest = {
      state: () => ({
        activeId: activeRef.current,
        tabs: tabsRef.current.map(({ id, title, filePath, dirty, conflict }) => ({
          id,
          title,
          filePath,
          dirty,
          conflict: !!conflict,
        })),
      }),
      /** Raw Excalidraw API of the active tab (experiments in tests). */
      api: () => api(),
      /** Static-canvas hook status of the active tab: grid, snapping, dark theme (web/src/useCanvasHook.ts). */
      canvasStatus: () => canvasStatusByTab.get(activeRef.current)?.() ?? null,
      pinDragStats,
      /** Counters of the exact-colour image patches (web/src/darkImages.ts). */
      darkImageStats: () => darkImageStats(),
      /** Element pipeline (web/src/elementPipeline.ts): a test skip stage for `ids` (null removes it). */
      pipelineSkip: (ids: string[] | null) => {
        if (!ids) return unregisterStage("test-skip");
        registerStage(idSetStage("test-skip", ids, api().getSceneElements()));
      },
      /** A test `after` stage: a 6 px square at each element's top-left (canvas) / a marked rect (SVG). */
      pipelineAfter: (on: boolean) => {
        if (!on) return unregisterStage("test-after");
        type Box = { x: number; y: number };
        registerStage({
          id: "test-after",
          after: {
            canvas: (el, info) => {
              const b = el as unknown as Box;
              info.ctx.fillStyle = "#ff00ff";
              info.ctx.fillRect(b.x + info.scrollX, b.y + info.scrollY, 6, 6);
            },
            svg: (el, info) => {
              const b = el as unknown as Box;
              const r = info.root.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "rect");
              r.setAttribute("data-md-after", el.id);
              r.setAttribute("x", `${b.x + info.offsetX}`);
              r.setAttribute("y", `${b.y + info.offsetY}`);
              r.setAttribute("width", "6");
              r.setAttribute("height", "6");
              info.root.appendChild(r);
            },
          },
        });
      },
      pipelineStats: () => ({ ...globalThis.__mydrawPipelineStats!, dimmedIds: [...(globalThis.__mydrawPipelineStats!.dimmedIds ?? [])], stages: stageIds() }),
      /** Extra fonts (web/src/fontRegistry.tsx): status and the registered list. */
      fonts: () => ({
        status: fontStatus(),
        list: customFonts().map(({ id, family, category, source }) => ({ id, family, category, source })),
      }),
      fontId: (name: string) => fontIdByName(name) ?? null,
      elementCount: () => api()?.getSceneElements().length ?? -1,
      currentItemRoughness: () => api()?.getAppState().currentItemRoughness,
      addSample: (label = "Router") => {
        const els = convertToExcalidrawElements([
          { type: "rectangle", x: 100 + Math.random() * 300, y: 100, width: 160, height: 80, label: { text: label } },
        ]);
        api().updateScene({
          elements: [...api().getSceneElementsIncludingDeleted(), ...els],
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      },
      saveAs: async (path: string) => {
        await bridge.writeFileForTest(path, "");
        patchTab(activeRef.current, { filePath: path });
        return save(activeRef.current);
      },
      exportTo: async (path: string, opts: Partial<ExportOptions>) => {
        const out = await renderExport(api(), { ...DEFAULT_EXPORT_OPTIONS, ...opts });
        await bridge.writeFileForTest(path, out.data);
      },
      newTab: () => newTab(),
      tabApiReady: (id: string) => !!apis.current.get(id),
      openExportDialog: () => setExportOpen(true),
      command: (cmd: MenuCommand) => onCommand(cmd),
      paletteOpen: () => paletteOpenRef.current,
      /** Set `link` on the first element of a type; returns its id. */
      setLink: (type: string, link: string | null) => {
        const a = api();
        const el = a.getSceneElements().find((e) => e.type === type);
        if (!el) return null;
        a.updateScene({
          elements: a.getSceneElementsIncludingDeleted().map((e) => (e.id === el.id ? { ...e, link, version: e.version + 1 } : e)),
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        return el.id;
      },
      /** Screen position of the link badge of an element (top right corner, see Excalidraw's getLinkHandleFromCoords). */
      linkBadge: (id: string) => {
        const a = api();
        const el = a.getSceneElements().find((e) => e.id === id);
        if (!el) return null;
        const st = a.getAppState();
        const z = st.zoom.value;
        const x = el.x + el.width + 8 / z;
        const y = el.y - 8 / z;
        return { x: (x + st.scrollX) * z + st.offsetLeft, y: (y + st.scrollY) * z + st.offsetTop };
      },
      findOpen: () => !!document.querySelector(".md-find"),
      frameNames: () => (api() ? listFrames(api()).map((f) => f.name) : []),
      appStateValue: (key: string) => (api()?.getAppState() as unknown as Record<string, unknown>)?.[key],
      library: () => libraryRef.current,
      insertStencil: (id: string) => {
        const item = libraryRef.current?.items.find((i) => i.id === id);
        if (!item) throw new Error(`no stencil ${id}`);
        return insertItem(item);
      },
      selectedCount: () => {
        const sel = api().getAppState().selectedElementIds;
        return api().getSceneElements().filter((e) => sel[e.id]).length;
      },
      saveSelectionAsStencil: (name: string, collection: string) => {
        const sel = selectionForStencil(api());
        return bridge.librarySaveStencil({
          collection,
          name,
          tags: ["test"],
          elements: sel.elements,
          files: Object.fromEntries(sel.files.map((f) => [f.id, f])),
        });
      },
      imageFileCount: () => Object.keys(api().getFiles()).length,
      iconSelection: () => iconsKey.current,
      /** Screen position of the centre of the n-th element of a type (for clicking it in tests). */
      screenCenter: (type: string, n = 0, leftEdge = false) => {
        const a = api();
        const all = a.getSceneElements().filter((e) => e.type === type);
        const el = all[n < 0 ? all.length + n : n];
        if (!el) return null;
        const [x1, y1, x2, y2] = getCommonBounds([el]);
        const st = a.getAppState();
        return {
          x: ((leftEdge ? x1 + 1 : (x1 + x2) / 2) + st.scrollX) * st.zoom.value + st.offsetLeft,
          y: ((y1 + y2) / 2 + st.scrollY) * st.zoom.value + st.offsetTop,
        };
      },
      /** Screen position of a scene point (for dragging things in tests). */
      toScreen: (x: number, y: number) => {
        const st = api().getAppState();
        return { x: (x + st.scrollX) * st.zoom.value + st.offsetLeft, y: (y + st.scrollY) * st.zoom.value + st.offsetTop };
      },
      recolor: (color: string | null, preview = false) => recolorSelectedIcons(api(), color, preview),
      selectImages: () =>
        api().updateScene({
          appState: {
            selectedElementIds: Object.fromEntries(
              api()
                .getSceneElements()
                .filter((e) => e.type === "image")
                .map((e) => [e.id, true]),
            ),
          } as Partial<AppState> as AppState,
        }),
      selectType: (type: string) =>
        api().updateScene({
          appState: {
            selectedElementIds: Object.fromEntries(
              api()
                .getSceneElements()
                .filter((e) => e.type === type)
                .map((e) => [e.id, true]),
            ),
          } as Partial<AppState> as AppState,
        }),
      elementProps: (type: string) =>
        api()
          .getSceneElements()
          .filter((e) => e.type === type)
          .map((e) => ({ id: e.id, strokeColor: e.strokeColor, backgroundColor: e.backgroundColor, roughness: e.roughness, strokeStyle: e.strokeStyle, fillStyle: e.fillStyle, customData: e.customData ?? null, strokeWidth: e.strokeWidth, roundness: e.roundness, opacity: e.opacity })),
      viewBackground: () => api().getAppState().viewBackgroundColor,
      imageColors: () =>
        api()
          .getSceneElements()
          .filter((e) => e.type === "image")
          .map((e) => e.customData?.mydrawIconColor ?? "original"),
      /** Per image: its hand-drawn preset, "custom", or "original". */
      imagePresets: () =>
        api()
          .getSceneElements()
          .filter((e) => e.type === "image")
          .map((e) => {
            const s = storedIconSketch(e.customData?.mydrawIconSketch);
            return s ? (s.preset ?? "custom") : "original";
          }),
      /** Per image with a caption: the caption's font name. */
      captionFonts: () => {
        const scene = api().getSceneElements();
        const ids = scene.filter((e) => e.type === "image").map((e) => e.id);
        return [...captionsOf(ids, scene as never).values()].map(({ text }) => fontNameById((text as { fontFamily: number }).fontFamily) ?? String((text as { fontFamily: number }).fontFamily));
      },
      /** Per image: the pen weight of its sketch (0 = original). */
      imageWeights: () =>
        api()
          .getSceneElements()
          .filter((e) => e.type === "image")
          .map((e) => storedIconSketch(e.customData?.mydrawIconSketch)?.weight ?? 0),
      /** Per image: "original" or "<mode>/<fill>/<seed>|<fileId>" (hand-drawn icons). */
      imageSketches: () =>
        api()
          .getSceneElements()
          .filter((e) => e.type === "image")
          .map((e) => {
            const s = e.customData?.mydrawIconSketch as { mode: string; fill: string; seed: number } | undefined;
            return `${s ? `${s.mode}/${s.fill}/${s.seed}` : "original"}|${(e as { fileId?: string }).fileId}`;
          }),
    };
  }, [insertItem, newTab, patchTab, save]);

  // The menus grey out commands that don't apply and check the panels that are open.
  useEffect(() => {
    const api = apis.current.get(activeId);
    let pinned = false;
    try {
      pinned = !!api && selectionPinState(api) === "pinned";
    } catch {
      // no selection state yet
    }
    setUiState({
      selection: selectionInfo(api, tabs.find((t) => t.id === activeId)),
      checks: {
        "panel:stencils": menuPanels.stencils,
        "panel:pages": menuPanels.pages,
        "panel:lint": menuPanels.lint,
        "panel:minimap": menuPanels.minimap,
        "panel:layers": !!menuPanels.layers,
        "panel:code": menuPanels.code,
        "panel:pinned": menuPanels.pinned,
        "panel:flows": flowsOpen,
        "drawing:jumps": !!menuPanels.jumps,
        "selection:pinned": pinned,
      },
    });
  }, [selTick, tuneTick, activeId, tabs, menuPanels, flowsOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Panels' "?" buttons (web/src/helpEvent.ts).
  useEffect(() => {
    const on = (e: Event) => {
      setHelpTopic((e as CustomEvent<string>).detail);
      setHelpOpen(true);
    };
    window.addEventListener(HELP_EVENT, on);
    return () => window.removeEventListener(HELP_EVENT, on);
  }, []);

  // Contextual tips (shared/tips.ts): one about what is selected, each once, at most one every few minutes.
  const lastTipAt = useRef(0);
  useEffect(() => {
    const s = settingsRef.current;
    if (bridge.isTest || !s?.help.tips || tourStep !== null || Date.now() - lastTipAt.current < TIP_GAP_MS) return;
    const timer = setTimeout(() => {
      const tip = pickTip(getUiState().selection, settingsRef.current?.help.seenTips ?? []);
      const now = settingsRef.current;
      if (!tip || !now) return;
      lastTipAt.current = Date.now();
      showToast(tip.text);
      void bridge.updateSettings({ help: { ...now.help, seenTips: [...now.help.seenTips, tip.id] } });
    }, 1200); // the selection has to stay a moment: no tips while clicking around
    return () => clearTimeout(timer);
  }, [selTick, tourStep, showToast]);

  useEffect(() => {
    if (tourPending.current && !setupOpen && settings) {
      tourPending.current = false;
      setTourStep(0);
    }
  }, [setupOpen, settings]);
  const endTour = useCallback(() => {
    setTourStep(null);
    const s = settingsRef.current;
    if (s && !s.help.tourDone) void bridge.updateSettings({ help: { ...s.help, tourDone: true } });
    document.querySelector<HTMLElement>(`[data-md-tab="${activeRef.current}"] .excalidraw`)?.focus();
  }, []);

  paletteOpenRef.current = paletteOpen;
  const activeApi = apis.current.get(activeId);
  return (
    <div className={`md-app theme-${theme}`}>
      <TabBar
        tabs={tabs}
        activeId={activeId}
        onSelect={setActive}
        onClose={(id) => void closeTab(id)}
        onNew={() => void newTab()}
        panelOpen={panelOpen}
        onTogglePanel={togglePanel}
        drawingStyle={settings?.drawingStyle ?? "clean"}
        onDrawingStyle={(drawingStyle) => onSettings({ drawingStyle })}
        askOpen={askOpen}
        askBusy={askStatus === "starting" || askStatus === "running"}
        onAsk={() => void onCommand({ type: "askClaude" })}
        onHelp={() => void onCommand({ type: "help" })}
        onTabMenu={(id, x, y) => setTabMenu({ id, x, y })}
        dataErrors={dataErrors}
        agentTabs={settings?.askClaude.showActivity === false ? [] : agentTabs}
        onDataWarning={(id) => {
          setActive(id);
          setDataOpen(true);
        }}
      />
      <UpdateBanner toast={showToast} />
      {moveBanner && (
        <div className="md-banner md-move-banner">
          <span>{moveBanner}. Move it to Applications so updates work.</span>
          <button
            onClick={() => {
              setSetupMoveOnly(true);
              setSetupOpen(true);
            }}
          >
            Move…
          </button>
          <button className="md-update-close" aria-label="Hide" title="Hide" onClick={() => setMoveBanner(null)}>
            ×
          </button>
        </div>
      )}
      <div className="md-main">
      {pagesOpen && <PagesPanel api={activeApi} onClose={togglePages} />}
      <div className="md-content" ref={contentRef}>
        <ToolbarExtras root={contentEl} onCommand={(c) => void onCommandRef.current(c)} />
        {tabs.map((t) => (
          <DrawingView
            key={t.id}
            tab={t}
            hidden={t.id !== activeId}
            theme={theme}
            settings={settings}
            grid={settings?.grid ?? DEFAULT_GRID}
            onApi={onApi}
            onChange={onChange}
            onCommand={onCommandSync}
            onResolveConflict={onResolveConflict}
            onOpenLink={onOpenLink}
            onGridHealth={onGridHealth}
            pinned={panelPinned}
          />
        ))}
        {styleHost && createPortal(<><StyleSection api={apis.current.get(activeId)} tick={selTick} changeTick={tuneTick} onToast={showToast} custom={customColor} palette={palette} onCustomChange={setCustomColor} onPick={() => setPicking((v) => !v)} picking={picking} icons={icons} onIconColor={recolorIcons} pinned={panelPinned} onTogglePin={togglePinPanel} brushing={brushing} onBrush={() => (brushing ? setBrushing(false) : copyLook())} /><IconStyleSection key={`iconstyle-${activeId}`} api={apis.current.get(activeId)} tick={tuneTick + selTick} settings={settings} onSettings={onSettings} onToast={showToast} /><ShadowSection key={`shadow-${activeId}`} api={apis.current.get(activeId)} tick={tuneTick + selTick} palette={palette} onToast={showToast} /><ZoneSection key={`zone-${activeId}`} api={apis.current.get(activeId)} tick={tuneTick + selTick} onToast={showToast} /><JumpSection key={`jump-${activeId}`} api={apis.current.get(activeId)} tick={tuneTick + selTick} onToast={showToast} /><FlowSection key={`flow-${activeId}`} api={apis.current.get(activeId)} tick={tuneTick + selTick} onToast={showToast} /><LayoutSection key={`layout-${activeId}`} api={apis.current.get(activeId)} tick={tuneTick + selTick} onCommand={(cmd) => void onCommand(cmd)} /><PropertiesSection api={apis.current.get(activeId)} tick={tuneTick} /></>, styleHost)}
        <FineTune api={apis.current.get(activeId)} tick={tuneTick} hosts={ftHosts} />
        <StyleMore api={apis.current.get(activeId)} tick={tuneTick} hosts={moreHosts} />
        <TextStyle api={apis.current.get(activeId)} tick={tuneTick} host={textStyleHost} onToast={showToast} />
        <SameSize api={apis.current.get(activeId)} host={sizeHost} onToast={showToast} />
        {footHost &&
          createPortal(
            <PanelFooter
              measure={selectionMeasure(apis.current.get(activeId), tuneTick + selTick)}
              arranging={arranging}
              canReset={!!settings?.panelOrder.length}
              onToggle={toggleArranging}
              onReset={() => onSettings({ panelOrder: [] })}
            />,
            footHost,
          )}
      </div>
      {gridPanelOpen && settings && (
        <GridPanel
          grid={settings.grid}
          pageView={settings.pageView}
          rulers={settings.rulers}
          onPageView={(patch) => void bridge.updateSettings({ pageView: { ...settings.pageView, ...patch } })}
          onRulers={(rulers) => void bridge.updateSettings({ rulers })}
          health={gridHealth[activeId]}
          onChange={(patch) => void bridge.updateSettings({ grid: { ...settings.grid, ...patch } })}
          onSnap={() => void onCommandSync({ type: "snapToGrid" })}
          onReset={() => void bridge.updateSettings({ grid: { ...DEFAULT_GRID, enabled: settings.grid.enabled } })}
          onClose={() => setGridPanel(false)}
        />
      )}
      {lintOpen && <LintPanel api={activeApi} onClose={toggleLint} />}
      {codeOpen && activeApi && <CodePane key={`code-${activeId}`} api={activeApi} tabId={activeId} onClose={toggleCodePane} onToast={showToast} />}
      {panelOpen && (
        <StencilPanel
          index={libraryIndex}
          addLabels={addLabels}
          onAddLabelsChange={(v) => {
            localStorage.setItem("mydraw.addLabels", v ? "1" : "0");
            setAddLabels(v);
          }}
          iconStyle={settings?.iconStyle ?? "auto"}
          onIconStyleChange={(iconStyle) => onSettings({ iconStyle })}
          insertSketch={insertSketch}
          insertLook={lookOfSetting(settings?.iconSketch)}
          onInsertLookChange={(iconSketch) => onSettings({ iconSketch })}
          captionFont={settings?.captionFont ?? "match"}
          captionHandFont={settings?.captionHandFont ?? "Excalifont"}
          onCaptionChange={(patch) => onSettings(patch)}
          drawingStyle={settings?.drawingStyle ?? "clean"}
          onInsert={(item) => void insertItem(item)}
          components={activeApi ? getComponents(activeApi) : []}
          componentsTick={componentsTick}
          getApi={getActiveApi}
          onInsertComponent={(id) => {
            const def = activeApi ? findComponent(getComponents(activeApi), id) : undefined;
            if (activeApi && def) placeComponent(activeApi, def);
          }}
          onComponentToStencils={(id) => {
            const def = activeApi ? findComponent(getComponents(activeApi), id) : undefined;
            if (!def) return;
            const copy = stencilCopy(def);
            bridge
              .librarySaveStencil({ collection: MY_STENCILS, name: def.name, tags: ["component"], elements: copy.elements, files: copy.files as never })
              .then(() => showToast(`Saved a copy of “${def.name}” to ${MY_STENCILS} (not linked)`))
              .catch((err: Error) => showToast(`Could not save the stencil: ${err.message}`, true));
          }}
          onRenameComponent={(id, name) => {
            if (!activeApi) return;
            try {
              renameComponent(activeApi, id, name);
            } catch (err) {
              showToast((err as Error).message, true);
            }
          }}
          onDeleteComponent={(id) => {
            if (!activeApi) return;
            const n = deleteComponent(activeApi, id);
            showToast(`Component removed; ${n} instance${n === 1 ? "" : "s"} kept as plain shapes`);
          }}
          onSaveSelection={openSaveStencil}
          onOpenPacks={() => setPacksOpen(true)}
          onRename={setRenaming}
          onToast={showToast}
          onClose={togglePanel}
        />
      )}
      </div>
      {exportOpen && activeApi && active && (
        <ExportDialog
          api={activeApi}
          title={safeFileName(active.title)}
          filePath={active.filePath}
          initialFormat={exportFormat}
          pageView={settings?.pageView}
          onPageView={(v) => settings && onSettings({ pageView: { ...settings.pageView, ...v } })}
          autoExport={(active.filePath && settings?.autoExport[active.filePath]) || null}
          onSave={() => void save(active.id)}
          onAutoExport={(format) => {
            const path = active.filePath;
            if (!path) return;
            const next = { ...(settingsRef.current?.autoExport ?? {}) };
            if (format) next[path] = format;
            else delete next[path];
            onSettings({ autoExport: next });
            if (format) void autoExport(activeApi, path, format); // write the image right away
          }}
          onClose={() => {
            setExportOpen(false);
            setExportFormat(undefined);
          }}
          onDone={(msg) => showToast(msg)}
        />
      )}
      {activeId && (
        <QuickConnect
          key={activeId}
          tabId={activeId}
          getApi={getActiveApi}
          library={libraryIndex}
          quick={settings?.quickConnect ?? DEFAULT_QUICK_CONNECT}
          insertSketch={insertSketch}
          captionPrefs={settings}
          blocked={shortcutsOpen || fontsOpen || helpOpen || inventoryOpen || importOpen || historyOpen || exportOpen || paletteOpen || findOpen || picking || packsOpen || !!saveSelection || !!renaming || !!styleEditing || replacing || scaleOpen || masterOpen || rulesOpen || dataOpen}
          onToast={showToast}
          onOpenSettings={() => setShortcutsOpen(true)}
        />
      )}
      {activeId && brushing && (
        <StyleBrush
          key={`brush-${activeId}`}
          getApi={getActiveApi}
          onToast={showToast}
          onEnd={(refocus = true) => {
            setBrushing(false);
            if (refocus) document.querySelector<HTMLElement>(`[data-md-tab="${activeRef.current}"] .excalidraw`)?.focus();
          }}
        />
      )}
      {activeId && <PinMarks key={`pins-${activeId}`} getApi={getActiveApi} />}
      {activeId && <TraceHud key={`trace-${activeId}`} tabId={activeId} getApi={getActiveApi} onToast={showToast} onCommand={(c) => void onCommandRef.current(c)} />}
      {active?.draft && (
        <DraftBar
          key={`draft-${activeId}-${draftsTick}`}
          tabId={activeId}
          getApi={getActiveApi}
          getParentApi={() => apis.current.get(active.draft!.parent)}
          parentTitle={getTab(active.draft.parent)?.title ?? "the drawing"}
          onApply={(resolve) => void runDraftAction(active.draft!.parent, active.draft!.id, "apply", resolve)}
          onDiscard={() => void runDraftAction(active.draft!.parent, active.draft!.id, "discard")}
          onShowDrawing={() => setActive(active.draft!.parent)}
        />
      )}
      {draftsFor && apis.current.get(draftsFor) && (
        <DraftsDialog
          key={`drafts-${draftsFor}-${draftsTick}`}
          api={apis.current.get(draftsFor)!}
          openTabs={Object.fromEntries([...draftSessions()].filter(([, s]) => s.parent === draftsFor).map(([tab, s]) => [s.draftId, tab]))}
          onClose={() => setDraftsFor(null)}
          onNew={(name) => {
            setDraftsFor(null);
            try {
              openDraft(draftsFor, undefined, name);
            } catch (e) {
              showToast((e as Error).message, true);
            }
          }}
          onOpen={(id) => {
            setDraftsFor(null);
            try {
              openDraft(draftsFor, id);
            } catch (e) {
              showToast((e as Error).message, true);
            }
          }}
          onApply={(id, resolve) => {
            setDraftsFor(null);
            void runDraftAction(draftsFor, id, "apply", resolve);
          }}
          onDiscard={(id) => void runDraftAction(draftsFor, id, "discard")}
        />
      )}
      {activeId && <ComponentEditBar key={`compedit-${activeId}`} tabId={activeId} getApi={getActiveApi} onToast={showToast} />}
      {activeId && <FlowPlayer key={`flowplay-${activeId}`} tabId={activeId} getApi={getActiveApi} onToast={showToast} />}
      {activeId && flowsOpen && <FlowsPanel key={`flows-${activeId}`} tabId={activeId} getApi={getActiveApi} onClose={() => setFlowsPanel(false)} onToast={showToast} onPresent={(id) => { endFlow(); setPresentFlow(id); setPresenting(true); }} onSequence={(id) => void onCommandRef.current({ type: "sequenceFromFlow", flowId: id })} />}
      {activeId && <AgentActivity key={`agent-${activeId}`} tabId={activeId} getApi={getActiveApi} show={settings?.askClaude.showActivity ?? true} follow={settings?.askClaude.follow ?? false} hold={HIGHLIGHT_MS[settings?.askClaude.highlight ?? "normal"]} />}
      {activeId && settings?.rulers && <Rulers key={`rulers-${activeId}`} getApi={getActiveApi} onToast={showToast} />}
      {activeId && minimapOpen && <Minimap key={`map-${activeId}`} getApi={getActiveApi} onClose={toggleMinimap} />}
      {activeId && layersOpen && <LayersPanel key={`layers-${activeId}`} getApi={getActiveApi} onClose={toggleLayers} onToast={showToast} />}
      {activeId && (
        <PropertyTip
          key={`tip-${activeId}`}
          tabId={activeId}
          getApi={getActiveApi}
          blocked={shortcutsOpen || fontsOpen || helpOpen || inventoryOpen || importOpen || historyOpen || exportOpen || paletteOpen || findOpen || picking || packsOpen || !!saveSelection || !!renaming || !!styleEditing || replacing || scaleOpen || masterOpen || rulesOpen || dataOpen}
        />
      )}
      {presenting && activeApi && (
        <PresentationMode
          key={`${activeId}-${presentFlow ?? ""}`}
          api={activeApi}
          darkMode={theme === "dark"}
          flowId={presentFlow ?? undefined}
          onClose={() => {
            setPresenting(false);
            setPresentFlow(null);
          }}
          onPlayFlow={(id) => setPresentFlow(id)}
          onOpenLink={(link) => void onOpenLink(activeRef.current, link)}
        />
      )}
      {historyOpen && activeApi && active?.filePath && (
        <VersionHistoryDialog key={activeId} api={activeApi} filePath={active.filePath} title={active.title} nameFirst={historyNameFirst} onClose={() => setHistoryOpen(false)} onDone={showToast} />
      )}
      {fontsOpen && (
        <FontsDialog
          drawingFamilies={activeApi ? usedFontFamilies(activeApi.getSceneElements()) : []}
          onClose={() => setFontsOpen(false)}
          onDone={showToast}
        />
      )}
      {shortcutsOpen && (
        <QuickConnectSettingsDialog
          quick={settings?.quickConnect ?? DEFAULT_QUICK_CONNECT}
          onSave={(quickConnect) => void bridge.updateSettings({ quickConnect })}
          onClose={() => setShortcutsOpen(false)}
        />
      )}
      {setupOpen && (
        <SetupDialog
          moveOnly={setupMoveOnly}
          onClose={(status) => {
            setSetupOpen(false);
            setMoveBanner(status?.packaged && status.location.state === "move" ? (status.location.reason ?? "mydraw is not in Applications") : null);
            if (!settingsRef.current?.setupShown) onSettings({ setupShown: true });
            document.querySelector<HTMLElement>(`[data-md-tab="${activeRef.current}"] .excalidraw`)?.focus();
          }}
        />
      )}
      {tourStep !== null && <Tour step={tourStep} onStep={setTourStep} onDone={endTour} />}
      {whatsNewOpen && (
        <WhatsNew
          onClose={() => setWhatsNewOpen(false)}
          onHelp={() => {
            setWhatsNewOpen(false);
            setHelpTopic(undefined);
            setHelpOpen(true);
          }}
        />
      )}
      {tabMenu && tabs.some((t) => t.id === tabMenu.id) && (() => {
        const i = tabs.findIndex((t) => t.id === tabMenu.id);
        const t = tabs[i];
        const op = (o: "close" | "closeOthers" | "closeRight" | "duplicate" | "reveal" | "copyPath") => () => void onCommand({ type: "tabOp", op: o, tabId: t.id });
        const rows: PopupRow[] = [
          { label: "Close", hint: sc("closeTab"), run: op("close") },
          { label: "Close other tabs", disabled: tabs.length < 2, run: op("closeOthers") },
          { label: "Close tabs to the right", disabled: i === tabs.length - 1, run: op("closeRight") },
          "sep",
          { label: "Duplicate", hint: "as a new unsaved drawing", disabled: !!t.draft, run: op("duplicate") },
          { label: "Save as…", run: () => void save(t.id, true) },
          "sep",
          { label: "Show in Finder", disabled: !t.filePath, run: op("reveal") },
          { label: "Copy file path", disabled: !t.filePath, run: op("copyPath") },
        ];
        return <PopupMenu kind="tab" x={tabMenu.x} y={tabMenu.y} rows={rows} onClose={() => setTabMenu(null)} />;
      })()}
      {settingsOpen && settings && <SettingsDialog settings={settings} onSettings={onSettings} onCommand={onCommandSync} onClose={() => setSettingsOpen(false)} />}
      {helpOpen && (
        <HelpCenter
          topic={helpTopic}
          onOpenExcalidraw={openExcalidrawHelp}
          onRun={(id) => {
            setHelpOpen(false);
            document.querySelector<HTMLElement>(`[data-md-tab="${activeRef.current}"] .excalidraw`)?.focus();
            setTimeout(() => void onCommandRef.current(command(id).command), 0);
          }}
          onClose={() => {
            setHelpOpen(false);
            // Excalidraw handles shortcuts only while focus is inside it: give it back.
            document.querySelector<HTMLElement>(`[data-md-tab="${activeRef.current}"] .excalidraw`)?.focus();
          }}
        />
      )}
      {importOpen && activeApi && <ImportDialog initialTab={importTab} onClose={() => setImportOpen(false)} onDone={showToast} onImage={(focus) => void onCommandRef.current({ type: "imageToDiagram", pick: true, focus })} />}
      {scaleOpen && activeApi && <ScaleDialog api={activeApi} onClose={() => setScaleOpen(false)} onDone={showToast} />}
      {masterOpen && activeApi && <MasterPageDialog key={`master-${activeId}`} tabId={activeId} api={activeApi} onClose={() => setMasterOpen(false)} onDone={showToast} />}
      {rulesOpen && activeApi && <RulesDialog key={`rules-${activeId}`} api={activeApi} onClose={() => setRulesOpen(false)} />}
      {dataOpen && activeApi && <DataSourcesDialog key={`data-${activeId}`} api={activeApi} onClose={() => setDataOpen(false)} onToast={showToast} />}
      {replacing && activeApi && (
        <ReplaceDialog api={activeApi} library={libraryIndex} sketch={insertSketch} captionPrefs={settings ?? null} onClose={() => setReplacing(false)} onDone={showToast} />
      )}
      {styleEditing && activeApi && <EditStyleDialog key={styleEditing.id} api={activeApi} element={styleEditing} onClose={() => setStyleEditing(null)} onDone={showToast} />}
      {inventoryOpen && activeApi && (
        <InventoryDialog
          key={activeId}
          api={activeApi}
          onClose={() => setInventoryOpen(false)}
          onInsertTable={(ids) => void onCommand({ type: "inventoryTable", ids })}
          onExportCsv={() => {
            setInventoryOpen(false);
            setExportFormat("csv");
            setExportOpen(true);
          }}
        />
      )}
      {askOpen && (
        <AskClaude
          api={activeApi}
          drawing={tabs.find((t) => t.id === activeId) ? { id: activeId, title: tabs.find((t) => t.id === activeId)!.title, isDraft: !!tabs.find((t) => t.id === activeId)!.draft } : null}
          onDraft={(name) => {
            try {
              const r = openDraft(activeRef.current, undefined, name);
              return { id: r.tabId, title: getTab(r.tabId)?.title ?? `Draft: ${name}` };
            } catch (e) {
              showToast((e as Error).message, true);
              return null;
            }
          }}
          filePath={tabs.find((t) => t.id === activeId)?.filePath ?? null}
          onToast={showToast}
          model={settings?.askClaude.model ?? "sonnet"}
          onModel={(model) => settings && onSettings({ askClaude: { ...settings.askClaude, model } })}
          onSetup={() => setSetupOpen(true)}
          onClose={() => {
            setAskOpen(false);
            document.querySelector<HTMLElement>(`[data-md-tab="${activeRef.current}"] .excalidraw`)?.focus();
          }}
        />
      )}
      {findOpen && activeApi && <FindReplace key={activeId} api={activeApi} onClose={() => setFindOpen(false)} onToast={showToast} />}
      {paletteOpen && activeApi && (
        <CommandPalette
          initialQuery={paletteQuery}
          onClose={() => {
            setPaletteOpen(false);
            setPaletteQuery("");
            // Excalidraw only handles shortcuts while focus is inside it: give it back now, before the
            // chosen action runs, so a dialog or panel it opens keeps the focus it takes.
            document.querySelector<HTMLElement>(`[data-md-tab="${activeRef.current}"] .excalidraw`)?.focus();
          }}
          items={buildPaletteItems({
            api: activeApi,
            settings,
            tabs,
            activeId,
            library: libraryIndex,
            command: onCommandSync,
            exportAs: (format) => {
              setExportFormat(format);
              setExportOpen(true);
            },
            insertItem: (item) => void insertItem(item),
            setActive,
            toast: showToast,
            onSettings,
            linkSelection: () => void linkSelectionToDrawing(),
            clearLinks: clearSelectionLinks,
            toggleArrangePanel: toggleArranging,
          })}
        />
      )}
      {saveSelection && (
        <SaveStencilDialog
          index={libraryIndex}
          selection={saveSelection}
          template={!!saveSelection.template}
          onClose={() => setSaveSelection(null)}
          onSaved={(m) => showToast(m)}
        />
      )}
      {componentNaming !== null && (
        <ComponentNameDialog
          initial={componentNaming}
          onClose={() => setComponentNaming(null)}
          onSubmit={(name) => {
            const api = apis.current.get(activeRef.current);
            if (!api) return;
            try {
              const { def } = createComponent(api, selectedIdList(api), name);
              setComponentNaming(null);
              showToast(`Component “${def.name}” created: drag copies from Stencils → This drawing; double-click one to edit them all`);
            } catch (err) {
              showToast((err as Error).message, true);
            }
          }}
        />
      )}
      {renaming && <RenameDialog item={renaming} onClose={() => setRenaming(null)} onDone={showToast} />}
      {packsOpen && <PacksDialog onClose={() => setPacksOpen(false)} onDone={showToast} />}
      {toast && <div className={`md-toast${toast.error ? " error" : ""}`}>{toast.text}</div>}
    </div>
  );
}
