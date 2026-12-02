// Copying elements with fresh ids (pure; the renderer's `cloneForInsert` and components'
// `instantiate` use it). Links between the copied elements (bound text, arrow bindings, frames,
// arrow end labels) follow the copies; links to elements outside the set are dropped.

/** The element fields cloning reads (Excalidraw elements fit; extra fields are copied as they are). */
export interface CloneEl {
  id: string;
  type: string;
  groupIds: readonly string[];
  isDeleted?: boolean;
  frameId?: string | null;
  boundElements?: readonly { id: string; type: string }[] | null;
  customData?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface CloneGen {
  /** A fresh element / group id. */
  id(): string;
  /** A fresh seed / versionNonce. */
  int(): number;
  /** Timestamp for `updated`. */
  now: number;
  /** Ids to use for some of the copies (old id -> new id); the rest get `id()`. */
  ids?: ReadonlyMap<string, string>;
}

/**
 * Copy elements with fresh ids (and fresh group ids), keeping links between them and dropping links
 * to elements outside the set. Deleted elements are left out.
 */
export function cloneElements<T extends CloneEl>(elements: readonly T[], gen: CloneGen): T[] {
  const live = elements.filter((e) => !e.isDeleted);
  const ids = new Map(live.map((e) => [e.id, gen.ids?.get(e.id) ?? gen.id()]));
  const groups = new Map<string, string>();
  const group = (g: string) => {
    if (!groups.has(g)) groups.set(g, gen.id());
    return groups.get(g)!;
  };
  return live.map((el) => {
    const e = el as CloneEl;
    const copy: Record<string, unknown> = {
      ...e,
      id: ids.get(el.id)!,
      groupIds: el.groupIds.map(group),
      seed: gen.int(),
      versionNonce: gen.int(),
      version: 1,
      updated: gen.now,
      index: null,
      // Content that left these out (component definitions) must still be drag-selectable: Excalidraw's
      // marquee only takes `locked === false`.
      locked: e.locked === true,
      isDeleted: false,
      frameId: el.frameId && ids.has(el.frameId) ? ids.get(el.frameId) : null,
      boundElements: el.boundElements?.filter((b) => ids.has(b.id)).map((b) => ({ ...b, id: ids.get(b.id)! })) ?? null,
    };
    if ("containerId" in e) copy.containerId = e.containerId && ids.has(e.containerId as string) ? ids.get(e.containerId as string) : null;
    for (const key of ["startBinding", "endBinding"] as const) {
      const b = e[key] as { elementId: string } | null | undefined;
      if (b) copy[key] = ids.has(b.elementId) ? { ...b, elementId: ids.get(b.elementId) } : null;
    }
    // An arrow end label (item 25) follows its copied arrow; without the arrow it becomes plain text.
    const endOf = e.customData?.mydrawEndLabelOf as { arrow?: string } | undefined;
    if (endOf) {
      const { mydrawEndLabelOf: _drop, ...rest } = e.customData as Record<string, unknown>;
      void _drop;
      copy.customData = endOf.arrow && ids.has(endOf.arrow) ? { ...rest, mydrawEndLabelOf: { ...endOf, arrow: ids.get(endOf.arrow) } } : rest;
    }
    return copy as T;
  });
}
