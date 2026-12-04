// Infrastructure import, main side: fetch the data a parser in
// shared/infraImport reads. Network and commands run only on an explicit Import / Refresh (a click or an
// agent call). Tokens never go into a drawing: given once, they are kept encrypted with the OS keychain
// (safeStorage) in <userData>/infra-tokens.json, keyed by the server URL. Self-signed certificates are
// accepted only for a source that opts in (`insecure`); that request goes through Node's https instead of
// Chromium (which has no per-request switch), so it ignores the system proxy.
import { app, safeStorage } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { proxyFetch } from "./netFetch";
import { platform } from "./platform";
import { loginPath } from "./setup";

const run = promisify(execFile);
const MAX = 20_000_000;

export interface InfraConnection {
  url?: string;
  token?: string;
  insecure?: boolean;
  context?: string;
  namespace?: string;
  endpoint?: number;
}

const tokenFile = () => path.join(app.getPath("userData"), "infra-tokens.json");

function readTokens(): Record<string, string> {
  try {
    return JSON.parse(fs.readFileSync(tokenFile(), "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

/** The token for `url`: the one given (then remembered), else the remembered one. */
function tokenFor(url: string, given?: string): string | undefined {
  const key = new URL(url).origin;
  if (given) {
    if (safeStorage.isEncryptionAvailable()) {
      const all = readTokens();
      all[key] = safeStorage.encryptString(given).toString("base64");
      fs.writeFileSync(tokenFile(), JSON.stringify(all), { mode: 0o600 });
    }
    return given;
  }
  const stored = readTokens()[key];
  if (!stored || !safeStorage.isEncryptionAvailable()) return undefined;
  try {
    return safeStorage.decryptString(Buffer.from(stored, "base64"));
  } catch {
    return undefined;
  }
}

async function getJson(url: string, headers: Record<string, string>, insecure: boolean): Promise<unknown> {
  const u = new URL(url);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("only http(s) servers");
  if (!insecure) {
    const res = await proxyFetch(url, { headers, redirect: "error" });
    if (!res.ok) throw new Error(`${u.host}: HTTP ${res.status}${res.status === 401 || res.status === 403 ? " (check the token)" : ""}`);
    const text = await res.text();
    if (text.length > MAX) throw new Error("the answer is too large");
    return JSON.parse(text);
  }
  const mod = u.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(u, { headers, rejectUnauthorized: false, timeout: 20_000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => {
        body += c;
        if (body.length > MAX) req.destroy(new Error("the answer is too large"));
      });
      res.on("end", () => {
        if ((res.statusCode ?? 500) >= 400) return reject(new Error(`${u.host}: HTTP ${res.statusCode}${res.statusCode === 401 || res.statusCode === 403 ? " (check the token)" : ""}`));
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error(`${u.host}: not JSON`));
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error(`${u.host}: no answer`)));
    req.on("error", reject);
    req.end();
  });
}

async function cli(cmd: string, args: string[]): Promise<string> {
  const env = platform.withPath(process.env, await loginPath());
  try {
    const { stdout } = await run(cmd, args, { env, maxBuffer: MAX, timeout: 60_000, windowsHide: true });
    return stdout;
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") throw new Error(`${cmd} is not installed (or not on your login shell's PATH)`);
    throw new Error(`${cmd}: ${(err.stderr || err.message).trim().split("\n").slice(-2).join(" ")}`);
  }
}

/** Fetch live data for a source. Returns the text a parser reads (and Proxmox guest bridges). */
export async function fetchInfra(source: string, c: InfraConnection): Promise<{ text: string; networks?: Record<string, string[]>; ref: string }> {
  if (source === "docker") {
    const ids = (await cli(process.env.MYDRAW_DOCKER || "docker", ["ps", "-aq"])).split(/\s+/).filter(Boolean);
    return { text: ids.length ? await cli(process.env.MYDRAW_DOCKER || "docker", ["inspect", ...ids]) : "[]", ref: "docker" };
  }
  if (source === "kubernetes") {
    const args = ["get", "deploy,sts,ds,cronjob,svc,ing,pod", "-o", "json", ...(c.namespace ? ["-n", c.namespace] : ["-A"]), ...(c.context ? ["--context", c.context] : [])];
    return { text: await cli(process.env.MYDRAW_KUBECTL || "kubectl", args), ref: `kubectl${c.context ? ` --context ${c.context}` : ""}` };
  }
  if (!c.url) throw new Error(`${source}: give the server URL`);
  const base = c.url.replace(/\/+$/, "");
  const token = tokenFor(base, c.token);
  if (!token) throw new Error(`${source}: give an API token (it is kept in your keychain, not in the drawing)`);
  if (source === "portainer") {
    const h = { "X-API-Key": token };
    let id = c.endpoint;
    if (id === undefined) {
      const eps = (await getJson(`${base}/api/endpoints`, h, !!c.insecure)) as { Id: number }[];
      if (!Array.isArray(eps) || !eps.length) throw new Error("Portainer has no environments");
      id = eps[0].Id;
    }
    const list = await getJson(`${base}/api/endpoints/${id}/docker/containers/json?all=1`, h, !!c.insecure);
    return { text: JSON.stringify(list), ref: base };
  }
  if (source === "proxmox") {
    const h = { Authorization: token.startsWith("PVEAPIToken") ? token : `PVEAPIToken=${token}` };
    const res = (await getJson(`${base}/api2/json/cluster/resources`, h, !!c.insecure)) as { data: { type: string; node: string; vmid: number; template?: number }[] };
    // Each guest's bridges (net0..net9 "bridge=vmbr0"), at most 200 guests.
    const networks: Record<string, string[]> = {};
    const guests = (res.data ?? []).filter((r) => (r.type === "qemu" || r.type === "lxc") && !r.template).slice(0, 200);
    await Promise.all(
      guests.map(async (g) => {
        try {
          const cfg = ((await getJson(`${base}/api2/json/nodes/${encodeURIComponent(g.node)}/${g.type}/${g.vmid}/config`, h, !!c.insecure)) as { data: Record<string, unknown> }).data ?? {};
          const brs = Object.entries(cfg)
            .filter(([k]) => /^net\d+$/.test(k))
            .map(([, v]) => /bridge=([\w.-]+)/.exec(String(v))?.[1])
            .filter((x): x is string => !!x);
          if (brs.length) networks[String(g.vmid)] = [...new Set(brs)];
        } catch {
          // a guest we may not read: no bridges for it
        }
      }),
    );
    return { text: JSON.stringify(res), networks, ref: base };
  }
  throw new Error(`unknown live source "${source}" (docker, kubernetes, portainer, proxmox; files for compose and terraform)`);
}

/**
 * An imported source read again for live status (item 13 + 12): the nodes' properties by id, as the
 * JSON rows a data source reads. A file path must already be allowed by the caller.
 */
export async function infraStatusText(infra: { source: string; path?: string; url?: string; context?: string; insecure?: boolean; filters?: Record<string, unknown> }): Promise<string> {
  const { infraToSpec } = await import("../../shared/infraImport");
  const { infraRows } = await import("../../shared/dataLink");
  const filters = (infra.filters ?? {}) as Record<string, unknown>;
  let text: string;
  let networks: Record<string, string[]> | undefined;
  if (infra.path) {
    if (fs.statSync(infra.path).size > MAX) throw new Error(`${infra.path} is too large`);
    text = fs.readFileSync(infra.path, "utf8");
  } else {
    const live = await fetchInfra(infra.source, { url: infra.url, context: infra.context, insecure: infra.insecure === true, namespace: typeof filters.namespace === "string" ? filters.namespace : undefined });
    text = live.text;
    networks = live.networks;
  }
  const r = infraToSpec(infra.source as never, text, { ...filters, icons: false }, { networks });
  return JSON.stringify(infraRows(r.spec.nodes));
}
