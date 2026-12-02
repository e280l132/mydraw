// Installs the arrowhead-size hook Excalidraw's patched `getArrowheadPoints` calls (shared/arrowhead.ts).
import { arrowheadScale } from "../../shared/arrowhead";

declare global {
  // eslint-disable-next-line no-var
  var __mydrawHeadScale: ((el: { strokeWidth?: number }) => number) | undefined;
}

globalThis.__mydrawHeadScale = arrowheadScale;
