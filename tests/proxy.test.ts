import { describe, expect, it } from "vitest";
import { proxyEnvFor, proxyUrlFromPac } from "../shared/proxy";

describe("proxy", () => {
  it("reads Chromium / PAC proxy lists", () => {
    expect(proxyUrlFromPac("DIRECT")).toBeNull();
    expect(proxyUrlFromPac("PROXY proxy.corp:8080")).toBe("http://proxy.corp:8080");
    expect(proxyUrlFromPac("PROXY proxy.corp:8080; DIRECT")).toBe("http://proxy.corp:8080");
    expect(proxyUrlFromPac("HTTPS secure.corp:443")).toBe("https://secure.corp:443");
    expect(proxyUrlFromPac("SOCKS5 sock:1080")).toBe("socks5://sock:1080");
    expect(proxyUrlFromPac("SOCKS sock:1080")).toBe("socks5://sock:1080");
    expect(proxyUrlFromPac("SOCKS4 sock:1080")).toBe("socks4://sock:1080");
    expect(proxyUrlFromPac("QUIC x:1; PROXY [::1]:3128")).toBe("http://[::1]:3128");
    expect(proxyUrlFromPac("DIRECT; PROXY p:1")).toBeNull();
    expect(proxyUrlFromPac("PROXY bad/host:1")).toBeNull();
    expect(proxyUrlFromPac("")).toBeNull();
  });

  it("adds proxy variables only when none are set", () => {
    const env = proxyEnvFor({}, "PROXY p:3128");
    expect(env.HTTPS_PROXY).toBe("http://p:3128");
    expect(env.http_proxy).toBe("http://p:3128");
    expect(env.NO_PROXY).toContain("127.0.0.1");
    expect(proxyEnvFor({ HTTPS_PROXY: "http://mine:1" }, "PROXY p:3128")).toEqual({});
    expect(proxyEnvFor({ all_proxy: "socks5://x:1" }, "PROXY p:3128")).toEqual({});
    expect(proxyEnvFor({}, "DIRECT")).toEqual({});
    expect(proxyEnvFor({}, null)).toEqual({});
    expect(proxyEnvFor({ NO_PROXY: "corp" }, "PROXY p:1").NO_PROXY).toBeUndefined();
  });
});
