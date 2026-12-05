// Installs the hook Excalidraw's patched getBoundTextElementPosition calls: an arrow label placed on a
// free stretch of its route (customData.mydrawLabelAt) is drawn, masked, hit and exported there.
// See shared/labelGuard.ts ("placed labels") and EXCALIDRAW-UPGRADE.md ("Arrow label position").
import { placedLabelAt } from "../../shared/labelGuard";

declare global {
  // eslint-disable-next-line no-var
  var __mydrawLabelAt: typeof placedLabelAt | undefined;
}

globalThis.__mydrawLabelAt = placedLabelAt;
