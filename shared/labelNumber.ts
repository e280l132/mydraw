// Labels for quick-connect copies: "web-1" -> "web-2", "db01" -> "db02", "Server" -> "Server 2".
// Pure, unit-tested in tests/labelNumber.test.ts.

/** The first line of a label (the name; further lines are details such as an IP address). */
const firstLine = (s: string) => s.split("\n")[0];

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export interface NextLabelOptions {
  /**
   * The name of the icon the label belongs to ("EC2", "S3"). A label that is still that name
   * names the kind of thing, so the copy keeps it unchanged.
   */
  iconName?: string;
  /**
   * The label is an icon's caption: a number glued to letters without zero padding ("EC2",
   * "M365", "Win11") is part of a product name and is left alone. Separated ("web-1", "node 9")
   * and zero-padded ("db01") numbers still count.
   */
  icon?: boolean;
}

/**
 * The label for a copy of `label`: its first line with the trailing number counted up (keeping zero
 * padding), or " 2" added when it has none, skipping names `existing` already uses (first lines
 * compared, case-insensitively). Later lines are kept. Null when the copy keeps the label as it is
 * (empty label, an icon's own name, a product name's digits).
 */
export function nextLabel(label: string, existing: Iterable<string>, opts: NextLabelOptions = {}): string | null {
  const name = firstLine(label);
  if (!name.trim()) return null;
  if (opts.iconName && sameName(name, opts.iconName)) return null;
  const rest = label.slice(name.length);
  const taken = new Set([...existing].map((e) => firstLine(e).trim().toLowerCase()));
  const m = /^(.*?)(\d+)(\s*)$/.exec(name);
  const padded = !!m && m[2].length > 1 && m[2].startsWith("0");
  if (opts.icon && m && !padded && /\p{L}$/u.test(m[1])) return null;
  const prefix = m ? m[1] : `${name.replace(/\s+$/, "")} `;
  const tail = m ? m[3] : "";
  const width = padded ? m![2].length : 0;
  let n = m ? Number(m[2]) + 1 : 2;
  const make = (k: number) => `${prefix}${String(k).padStart(width, "0")}${tail}`;
  for (let i = 0; i < 10_000 && taken.has(make(n).trim().toLowerCase()); i++) n++;
  return make(n) + rest;
}
