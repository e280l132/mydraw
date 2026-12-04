// Reading `reg query` output and expanding %VARS% (pure; tests/platform.test.ts). Used by
// app/src/platform/win.ts for the user PATH in HKCU\Environment.

/** The value of `name` in `reg query <key> /v <name>` output, with its type; null when absent. */
export function parseRegValue(stdout: string, name: string): { value: string; type: "REG_EXPAND_SZ" | "REG_SZ" } | null {
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s+(.+?)\s{2,}(REG_EXPAND_SZ|REG_SZ)(?:\s{2,}(.*))?$/.exec(line);
    if (m && m[1].toLowerCase() === name.toLowerCase()) return { value: (m[3] ?? "").trimEnd(), type: m[2] as "REG_EXPAND_SZ" | "REG_SZ" };
  }
  return null;
}

/** Expands %NAME% from `env` (names in any case, as Windows does); unknown names stay as they are. */
export function expandWinEnv(text: string, env: Record<string, string | undefined>): string {
  const lower = new Map(Object.entries(env).map(([k, v]) => [k.toLowerCase(), v]));
  return text.replace(/%([^%;]+)%/g, (all, name: string) => lower.get(name.toLowerCase()) ?? all);
}
