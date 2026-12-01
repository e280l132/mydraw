// Excalidraw builds the URL list of its own fonts (Excalifont, Virgil, Nunito, ...) from
// EXCALIDRAW_ASSET_PATH the first time anything reads `Fonts.registered`, which can happen while
// the bundle's chunks evaluate (web/src/excalidrawFonts.ts). This must therefore be a classic
// script loaded before the module entry: an assignment inside the entry chunk can run too late,
// and the fonts then point only at the esm.sh CDN, which our CSP blocks
// (text drew in a fallback font). CSP forbids inline scripts, hence this file.
window.EXCALIDRAW_ASSET_PATH = window.location.origin + "/";
