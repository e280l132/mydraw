// Label placeholders (plan-upgrades item 9): a label like "web-1\n%ip%" shows the owner's property
// values. Pure. The template lives on the TEXT element (`customData.mydrawTemplate`), next to the text
// it last rendered (`mydrawRendered`); `text` / `originalText` hold the rendered value, so exports,
// search, Mermaid/CSV and other apps see real text. Keys match properties with their aliases
// (shared/properties.ts), else any customData key (case-insensitive). Unknown keys stay `%key%`; `%%` = %.
import { PROPERTY_FIELDS, propertyOf, type PropertyKey } from "./properties";

export const TEMPLATE_KEY = "mydrawTemplate";
export const RENDERED_KEY = "mydrawRendered";

const PLACEHOLDER = /%([A-Za-z_][\w.-]*)%/;
const TOKENS = /%%|%([A-Za-z_][\w.-]*)%/g;

export const hasPlaceholders = (text: string | null | undefined): boolean => !!text && PLACEHOLDER.test(text.replace(/%%/g, ""));

/** The keys a template uses, in order, without duplicates. */
export function placeholderKeys(template: string): string[] {
  const out: string[] = [];
  for (const m of template.matchAll(TOKENS)) if (m[1] && !out.includes(m[1])) out.push(m[1]);
  return out;
}

/** The value for `key` in `props` ("" counts as missing); null when there is none. */
export function valueOf(props: Record<string, unknown> | null | undefined, key: string): string | null {
  if (!props) return null;
  const field = PROPERTY_FIELDS.find((f) => f.key === key.toLowerCase() || (f.aliases as readonly string[]).includes(key.toLowerCase()));
  if (field) {
    const v = propertyOf(props, field.key as PropertyKey);
    if (v) return v;
  }
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("mydraw") || k.toLowerCase() !== key.toLowerCase() || v === null || v === undefined || v === "") continue;
    return typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
  }
  return null;
}

/** The template with every known `%key%` replaced. */
export function renderTemplate(template: string, props: Record<string, unknown> | null | undefined): string {
  return template.replace(TOKENS, (m, key: string | undefined) => {
    if (!key) return "%";
    return valueOf(props, key) ?? m;
  });
}

export interface TemplatedText {
  text: string;
  template?: string;
  rendered?: string;
}

/**
 * What to do with one text element:
 * - `store`: its text has placeholders it doesn't hold as a template yet (typed, or set by an agent):
 *   keep `template` and show `text`.
 * - `drop`: it had a template but someone replaced the text with plain text: forget the template.
 * - `render`: the props changed: show `text`.
 * - null: nothing to do.
 */
export function placeholderAction(t: TemplatedText, props: Record<string, unknown> | null | undefined): { kind: "store" | "render"; template: string; text: string } | { kind: "drop" } | null {
  if (hasPlaceholders(t.text) && t.text !== t.template && t.text !== t.rendered) return { kind: "store", template: t.text, text: renderTemplate(t.text, props) };
  if (!t.template) return null;
  if (t.text !== t.template && t.text !== t.rendered) return { kind: "drop" };
  const text = renderTemplate(t.template, props);
  if (text === t.text && t.rendered === text) return null;
  return { kind: "render", template: t.template, text };
}

/** Apply `{label}` in a diagram-wide label template (build_diagram `labelTemplate`). */
export const fillLabelTemplate = (labelTemplate: string, label: string): string => labelTemplate.replace(/\{label\}/g, label);

const FIELD = /\{([A-Za-z_][\w-]*)\}/g;

/**
 * Master page fields (item 21): `{key}` replaced by `values[key]` (case-insensitive); unknown keys
 * stay as typed. Then `%key%` placeholders are rendered from `values` too.
 */
export function renderFields(template: string, values: Readonly<Record<string, string>>): string {
  const lower = new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase(), v]));
  const filled = template.replace(FIELD, (m, key: string) => lower.get(key.toLowerCase()) ?? m);
  return filled.includes("%") ? renderTemplate(filled, values) : filled;
}
