// What's new: the CHANGELOG.md section of a version, as short items. The app bundles CHANGELOG.md
// (web/src/WhatsNew.tsx) and shows it once after an update. Pure.

export interface ChangelogSection {
  version: string;
  items: string[];
}

/** Every "## x.y" section, newest first, with its "- " items (continuation lines joined). */
export function parseChangelog(md: string): ChangelogSection[] {
  const out: ChangelogSection[] = [];
  let cur: ChangelogSection | null = null;
  for (const line of md.split(/\r?\n/)) {
    const h = /^##\s+(\d+(?:\.\d+){1,2})\s*$/.exec(line);
    if (h) {
      cur = { version: h[1], items: [] };
      out.push(cur);
    } else if (cur && /^[-*]\s+/.test(line)) cur.items.push(line.replace(/^[-*]\s+/, "").trim());
    else if (cur && cur.items.length && /^\s+\S/.test(line)) cur.items[cur.items.length - 1] += ` ${line.trim()}`;
  }
  return out;
}

/** The section for an app version: "0.7.0" and "0.7" both match "## 0.7"; "0.5.1" matches "## 0.5.1". */
export function changelogFor(md: string, version: string): ChangelogSection | undefined {
  const v = version.replace(/^v/, "");
  const all = parseChangelog(md);
  return all.find((s) => s.version === v) ?? all.find((s) => s.version === v.replace(/\.0$/, ""));
}

/** "Master page: a title block …" -> { title: "Master page", text: "a title block …" } (no title when there is no short lead). */
export function splitItem(item: string): { title?: string; text: string } {
  const m = /^([^:.]{2,40}):\s+(.*)$/.exec(item);
  return m ? { title: m[1], text: m[2] } : { text: item };
}
