// Installs the hook Excalidraw's patched getBoundTextElementPosition calls: an arrow label placed on a
// free stretch of its route (customData.mydrawLabelAt) is drawn, masked, hit and exported there.
// See shared/labelGuard.ts ("placed labels") and EXCALIDRAW-UPGRADE.md ("Arrow label position").
import { placedLabelAt } from "../../shared/labelGuard";
import { sideCaptionAt } from "../../shared/sideCaption";

declare global {
  // eslint-disable-next-line no-var
  var __mydrawLabelAt: typeof placedLabelAt | undefined;
  // eslint-disable-next-line no-var
  var __mydrawBoundTextAt: typeof sideCaptionAt | undefined;
}

globalThis.__mydrawLabelAt = placedLabelAt;
// An icon node's caption beside its icon (shared/sideCaption.ts, EXCALIDRAW-UPGRADE.md "Side captions").
globalThis.__mydrawBoundTextAt = sideCaptionAt;
