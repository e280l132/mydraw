// Proxy helpers (pure, tests/proxy.test.ts). The app's own downloads go through Chromium, which
// reads the macOS proxy settings itself (app/src/netFetch.ts). Child programs (Claude Code for Ask
// Claude) only read HTTPS_PROXY / HTTP_PROXY / NO_PROXY, which an app started from the Dock never
// has, so these turn Chromium's answer for a URL into those variables.

/**
 * The first usable proxy URL from a Chromium/PAC proxy list ("PROXY host:port; DIRECT",
 * "HTTPS host:port", "SOCKS5 host:port"). Null for DIRECT or anything unusable.
 */
export function proxyUrlFromPac(result: string): string | null {
  for (const raw of result.split(";")) {
    const m = /^\s*(PROXY|HTTP|HTTPS|SOCKS5?|SOCKS4)\s+([^\s;]+)\s*$/i.exec(raw);
    if (!m) {
      if (/^\s*DIRECT\s*$/i.test(raw)) return null;
      continue;
    }
    const kind = m[1].toUpperCase();
    const host = m[2];
    if (!/^[A-Za-z0-9.\-[\]:]+$/.test(host)) continue;
    const scheme = kind === "HTTPS" ? "https" : kind === "SOCKS4" ? "socks4" : kind.startsWith("SOCKS") ? "socks5" : "http";
    return `${scheme}://${host}`;
  }
  return null;
}

const PROXY_VARS = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"];

/**
 * Proxy variables to add to a child's environment: none when the environment already names a
 * proxy (the user's own setting wins) or when the system says DIRECT.
 */
export function proxyEnvFor(env: Record<string, string | undefined>, pacResult: string | null): Record<string, string> {
  if (PROXY_VARS.some((k) => env[k])) return {};
  const url = pacResult ? proxyUrlFromPac(pacResult) : null;
  if (!url) return {};
  const out: Record<string, string> = { HTTPS_PROXY: url, HTTP_PROXY: url, https_proxy: url, http_proxy: url };
  if (!env.NO_PROXY && !env.no_proxy) {
    out.NO_PROXY = "localhost,127.0.0.1,::1";
    out.no_proxy = out.NO_PROXY;
  }
  return out;
}
