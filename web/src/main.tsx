// EXCALIDRAW_ASSET_PATH is set by web/public/asset-path.js, a classic script that runs before this
// module graph (an import here would run after Excalidraw's chunks have read it).
// Installs the text outline draw hooks the patched Excalidraw renderers call (before any render).
import "./textOutline";
// Installs the element pipeline the patched renderElement / renderElementToSvg and hit tests call.
import "./elementPipeline";
// Registers shadows (and gradients) as the pipeline's outermost wrap stage.
import "./shadowRender";
// Registers line jumps at crossings (shared/lineJumps.ts) as a wrap stage inside the shadow.
import "./jumpRender";
// Registers flow animation (shared/flow.ts): hides the static copy on screen, marks SVG paths.
import "./flowRender";
// Installs the arrowhead-size hook: heads grow with the stroke width (shared/arrowhead.ts).
import "./headRender";
import "./labelRender";
// Registers data badges (shared/badges.ts) as an `after` stage of the pipeline.
import "./badgeRender";
// Installs the dash-pattern hook (extra stroke styles) Excalidraw's patched generator options call.
import "./dashRender";
// Installs the fill-pattern hook (hatch line width / spacing apart from the stroke width).
import "./fillPatternRender";
import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";
import "./styles.css";
import { App } from "./App";
import { fontsReady } from "./fontRegistry";

// Extra fonts are registered with Excalidraw before the first drawing mounts (a local manifest
// fetch; failures are logged and the app runs with Excalidraw's own fonts).
await fontsReady;

const root = createRoot(document.getElementById("root")!);
if (window.location.hash === "#headless") {
  // `mydraw` CLI: hidden window, no tabs/menus/autosave (see headless.tsx).
  void import("./headless").then(({ Headless }) => root.render(<Headless />));
} else {
  root.render(<App />);
}
