// Right-click menu: Excalidraw 0.18 has no API for context-menu items, so App adds ours to its menu
// (`.context-menu`) when it opens, and folds Excalidraw's long runs of items into hover submenus.
//
// Excalidraw's own items stay where React put them, hidden (`.md-ctx-folded`); a submenu row only
// clicks the hidden button. Moving React's nodes would break its unmount, so we never do that.
// EXCALIDRAW-UPGRADE.md lists the test ids relied on here.

/** Our class on everything we add (so a second open does not add twice). */
export const CTX_MARK = "md-ctx-stencil";

export interface CtxItem {
  cls: string;
  label: string;
  hint?: string;
  /** Tooltip: what it does. */
  title?: string;
  run(): void;
}

/** A bare row styled like Excalidraw's (label + keys), no handler. */
function row(cls: string, label: string, hint: string): HTMLLIElement {
  const li = document.createElement("li");
  li.className = `${CTX_MARK} ${cls}`;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "context-menu-item";
  const l = document.createElement("div");
  l.className = "context-menu-item__label";
  l.textContent = label;
  const k = document.createElement("kbd");
  k.className = "context-menu-item__shortcut";
  k.textContent = hint;
  btn.append(l, k);
  li.append(btn);
  return li;
}

/** A row of ours. Clicking closes the menu, then runs. */
export function ctxItem({ cls, label, hint = "", title, run }: CtxItem): HTMLLIElement {
  const li = row(cls, label, hint);
  if (title) li.title = title;
  li.addEventListener("click", (e) => {
    e.stopPropagation();
    // Excalidraw closes its menu on a pointerdown outside it, so send it one, then act.
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    run();
  });
  return li;
}

export function ctxSeparator(): HTMLHRElement {
  const hr = document.createElement("hr");
  hr.className = `context-menu-item-separator ${CTX_MARK}`;
  return hr;
}

/** A row that stands for one of Excalidraw's items: same label and keys, clicks its button. */
function proxyOf(native: HTMLLIElement, label?: string): HTMLLIElement {
  const li = row(
    "md-ctx-proxy",
    label ?? native.querySelector(".context-menu-item__label")?.textContent ?? "",
    native.querySelector(".context-menu-item__shortcut")?.textContent ?? "",
  );
  li.dataset.proxy = native.dataset.testid ?? "";
  // Excalidraw's own button closes the menu itself, and must be clicked while it is still in the
  // document (React listens at the root), so no pointerdown first.
  li.addEventListener("click", (e) => {
    e.stopPropagation();
    native.querySelector("button")?.click();
  });
  return li;
}

export type SubEntry = { testid: string; label?: string } | HTMLLIElement | "sep";

/**
 * A row with a ›, opening `entries` beside it on hover (or click). Excalidraw items named by test id
 * that are not in this menu are skipped; their originals are hidden. Returns null when nothing is left.
 */
export function ctxSubmenu(menu: Element, cls: string, label: string, entries: SubEntry[]): HTMLLIElement | null {
  const rows: (HTMLLIElement | "sep")[] = [];
  for (const e of entries) {
    if (e === "sep") rows.push(e);
    else if (e instanceof HTMLLIElement) rows.push(e);
    else {
      const native = menu.querySelector<HTMLLIElement>(`:scope > li[data-testid="${e.testid}"]`);
      if (!native) continue;
      native.classList.add("md-ctx-folded");
      rows.push(proxyOf(native, e.label));
    }
  }
  // No separator first, last or twice in a row.
  const clean = rows.filter((r, i) => r !== "sep" || (i > 0 && i < rows.length - 1 && rows[i - 1] !== "sep"));
  if (!clean.some((r) => r !== "sep")) return null;

  const li = document.createElement("li");
  li.className = `${CTX_MARK} md-ctx-sub ${cls}`;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "context-menu-item";
  btn.setAttribute("aria-haspopup", "menu");
  const l = document.createElement("div");
  l.className = "context-menu-item__label";
  l.textContent = label;
  const k = document.createElement("kbd");
  k.className = "context-menu-item__shortcut md-ctx-chevron";
  k.textContent = "›";
  btn.append(l, k);
  const sub = document.createElement("ul");
  sub.className = "context-menu md-ctx-submenu";
  sub.setAttribute("role", "menu");
  for (const r of clean) sub.append(r === "sep" ? ctxSeparator() : r);
  li.append(btn, sub);

  const open = () => {
    // Siblings at the same level close (submenus can hold submenus).
    for (const other of (li.parentElement ?? menu).querySelectorAll(":scope > .md-ctx-sub.open")) if (other !== li) other.classList.remove("open");
    li.classList.add("open");
    placeSubmenu(li, sub);
  };
  li.addEventListener("mouseenter", open);
  li.addEventListener("mouseleave", () => li.classList.remove("open"));
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    open();
  });
  return li;
}

/** Open to the right of the row, or to the left when the canvas has no room; keep it on screen. */
function placeSubmenu(row: HTMLElement, sub: HTMLElement) {
  sub.classList.remove("md-ctx-left");
  sub.style.top = "";
  const bounds = row.closest(".excalidraw")?.getBoundingClientRect() ?? { right: innerWidth, bottom: innerHeight, top: 0 };
  const r = row.getBoundingClientRect();
  const s = sub.getBoundingClientRect();
  if (r.right + s.width > bounds.right - 4) sub.classList.add("md-ctx-left");
  const overflow = r.top + s.height - (bounds.bottom - 4);
  if (overflow > 0) sub.style.top = `${-Math.min(overflow, r.top - bounds.top)}px`;
}

/** Hide separators that end up first, last or next to another (after folding and hiding items). */
export function tidySeparators(menu: Element) {
  let prevVisible: Element | null = null;
  const shown = (el: Element) => getComputedStyle(el).display !== "none";
  for (const el of [...menu.children]) {
    if (!el.matches("hr")) {
      if (shown(el)) prevVisible = el;
      continue;
    }
    el.classList.remove("md-ctx-folded");
    if (!prevVisible || prevVisible.matches("hr")) el.classList.add("md-ctx-folded");
    else prevVisible = el;
  }
  if (prevVisible?.matches("hr")) prevVisible.classList.add("md-ctx-folded");
}
