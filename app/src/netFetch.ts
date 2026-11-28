// Downloads through Chromium's network stack (Electron `net`) instead of Node's fetch, so they use
// the system proxy settings like Safari does: manual HTTP/HTTPS/SOCKS proxies, automatic proxy
// configuration (PAC / WPAD), bypass lists, and certificates trusted in the macOS keychain (a
// corporate proxy that inspects TLS). Node's own fetch ignores all of that and fails behind a proxy.
//
// Used by the updater, icon-pack and draw.io downloads (packs.ts gets it via setPackFetch) and the
// Google Fonts catalog. Proxies that need a user name and password are not supported yet (no login
// dialog): such a request fails with a message that says so (ERR_PROXY_AUTH_*, 407).
import { net, session } from "electron";

/** fetch over Chromium's stack (system proxy). Same signature as global fetch. */
export const proxyFetch: typeof fetch = (input, init) =>
  net.fetch(input as string | Request, init).catch((e: Error) => {
    throw friendlyNetError(e);
  });

export interface FetchedHop {
  status: number;
  /** Absolute redirect target, when the response was a redirect. */
  location?: string;
  response?: Response;
}

/**
 * One request that does NOT follow redirects (the caller checks each hop, like the updater's
 * GitHub-only rule). `net.fetch` with `redirect: "manual"` rejects on a redirect instead of
 * returning it, so this uses `net.request` and reports the redirect target.
 */
export function fetchNoRedirect(url: string, headers: Record<string, string>, timeoutMs: number): Promise<FetchedHop> {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, redirect: "manual", session: session.defaultSession, useSessionCookies: false });
    for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      req.abort();
      finish(() => reject(new Error("the server took too long to answer")));
    }, timeoutMs);
    req.on("redirect", (status, _method, redirectUrl) => {
      // Not calling followRedirect() makes the request end; we report the hop instead.
      finish(() => resolve({ status, location: new URL(redirectUrl, url).href }));
      req.abort();
    });
    req.on("response", (res) => {
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        for (const item of Array.isArray(v) ? v : [v]) if (typeof item === "string") h.append(k, item);
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          res.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
          res.on("end", () => controller.close());
          res.on("error", (e: Error) => controller.error(e));
        },
        cancel() {
          req.abort();
        },
      });
      const nullBody = [101, 204, 205, 304].includes(res.statusCode);
      // Whole downloads may take long; the timeout only guards the first answer.
      finish(() => resolve({ status: res.statusCode, response: new Response(nullBody ? null : body, { status: res.statusCode, statusText: res.statusMessage, headers: h }) }));
    });
    req.on("error", (e) => finish(() => reject(friendlyNetError(e))));
    req.end();
  });
}

/** Chromium error codes (net::ERR_…) in words, with a proxy hint where one helps. */
export function friendlyNetError(e: Error): Error {
  const m = /net::(ERR_[A-Z_]+)/.exec(e.message);
  if (!m) return e;
  const code = m[1];
  const proxy = " Check the proxy settings in System Settings → Network (mydraw uses the same ones as Safari).";
  const text: Record<string, string> = {
    ERR_PROXY_CONNECTION_FAILED: "the proxy server did not answer." + proxy,
    ERR_TUNNEL_CONNECTION_FAILED: "the proxy refused the connection." + proxy,
    ERR_PROXY_AUTH_UNSUPPORTED: "the proxy asks for a login type mydraw can't use." + proxy,
    ERR_PROXY_AUTH_REQUESTED: "the proxy asks for a user name and password, which mydraw can't send yet. Download the update from the release page instead.",
    ERR_PROXY_CERTIFICATE_INVALID: "the proxy's certificate is not trusted." + proxy,
    ERR_MANDATORY_PROXY_CONFIGURATION_FAILED: "the automatic proxy configuration (PAC) could not be loaded." + proxy,
    ERR_PAC_SCRIPT_FAILED: "the automatic proxy configuration (PAC) script failed." + proxy,
    ERR_INTERNET_DISCONNECTED: "this Mac is offline.",
    ERR_NAME_NOT_RESOLVED: "the server name could not be found (offline, or a proxy is needed)." + proxy,
    ERR_CONNECTION_TIMED_OUT: "the connection timed out (a proxy may be needed)." + proxy,
    ERR_CONNECTION_REFUSED: "the connection was refused.",
    ERR_CERT_AUTHORITY_INVALID: "the server's certificate is not trusted (a proxy that inspects traffic needs its certificate trusted in Keychain Access).",
  };
  return new Error(text[code] ?? `network error (${code})`);
}

/** Which proxy Chromium would use for a URL ("DIRECT" or "PROXY host:port; …"), for diagnostics. */
export const proxyFor = (url: string) => session.defaultSession.resolveProxy(url);
