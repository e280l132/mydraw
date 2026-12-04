// Keyboard for a small popup menu of buttons (the stencil and component tile menus): the first item
// gets focus when it opens, ↑ ↓ Home End move, Enter / Space press (the buttons do that already),
// Esc or Tab closes it and gives focus back to what had it (the tile).
import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";

export function useMenuKeys(open: boolean, box: RefObject<HTMLElement | null>, close: () => void) {
  const back = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [open, box]);

  return (e: KeyboardEvent) => {
    const items = [...(box.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    e.stopPropagation();
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? items.length - 1 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      close();
      back.current?.focus();
    }
  };
}
