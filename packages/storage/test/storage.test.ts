import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalStorage, downloadFile, isBlockedAddress } from "../src/index.ts";

describe("local storage", () => {
  let root: string;
  beforeAll(async () => { root = await mkdtemp(join(tmpdir(), "starr-storage-")); });
  afterAll(async () => { await rm(root, { recursive: true, force: true }); });

  it("round-trips by key", async () => {
    const storage = createLocalStorage(root);
    await storage.put("claims/a/b.pdf", Buffer.from("x"));
    expect((await storage.get("claims/a/b.pdf")).toString()).toBe("x");
  });

  it.each(["../x", "a/../../x", "/etc/passwd", "a//b", "a/.", ".hidden", "a\\..\\b", "", "a\0b"])("rejects key %j", async (key) => {
    const storage = createLocalStorage(root);
    await expect(storage.put(key, Buffer.from("x"))).rejects.toThrow(/Invalid storage key/);
    await expect(storage.get(key)).rejects.toThrow(/Invalid storage key/);
  });
});

describe("address policy", () => {
  it.each([
    "0.0.0.0", "10.1.2.3", "100.64.0.1", "100.100.100.200", "127.0.0.1", "169.254.169.254", "172.31.0.1", "192.168.1.1",
    "224.0.0.1", "255.255.255.255", "168.63.129.16", "::", "::1", "fe80::1", "fe80::1%en0", "fd00:ec2::254", "fc00::1",
    "ff02::1", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "::ffff:a9fe:a9fe", "::ffff:8.8.8.8", "64:ff9b::a00:1",
    "2002:7f00:1::", "2001::1", "not-an-ip",
  ])("blocks %s", (address) => expect(isBlockedAddress(address)).toBe(true));

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111", "2400:cb00::1"])("allows %s", (address) =>
    expect(isBlockedAddress(address)).toBe(false),
  );
});

describe("downloadFile", () => {
  let server: Server;
  let base: string;
  let port: number;
  const hits: Record<string, number> = {};
  beforeAll(async () => {
    server = createServer((req, res) => {
      const path = req.url!;
      hits[path] = (hits[path] ?? 0) + 1;
      if (path === "/ok") res.end("hello");
      else if (path === "/flaky") res.writeHead(hits[path]! < 3 ? 503 : 200).end("done");
      else if (path === "/down") res.writeHead(500).end();
      else if (path === "/missing") res.writeHead(404).end();
      else if (path === "/big") res.end(Buffer.alloc(2000));
      else if (path === "/big-chunked") { res.write(Buffer.alloc(800)); res.end(Buffer.alloc(800)); }
      else if (path === "/slow") return;
      else if (path === "/cut") { res.writeHead(200, { "content-length": "100" }); res.write("abc"); setTimeout(() => res.destroy(), 10); }
      else if (path === "/loop") res.writeHead(302, { location: "/loop" }).end();
      else if (path === "/to-metadata") res.writeHead(302, { location: "http://169.254.169.254/latest" }).end();
      else if (path === "/to-file") res.writeHead(302, { location: "file:///etc/passwd" }).end();
      else if (path === "/redirect") res.writeHead(302, { location: "/ok" }).end();
      else res.writeHead(404).end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
  });
  afterAll(() => { server.closeAllConnections(); server.close(); });

  const local = { allowPrivate: true, retryDelayMs: 1 };

  it("downloads and follows redirects", async () => {
    expect((await downloadFile(`${base}/redirect`, local)).data.toString()).toBe("hello");
  });
  it("pins the connection to the resolved address", async () => {
    const result = await downloadFile(`http://nowhere.invalid:${port}/ok`, { ...local, resolve: async () => [{ address: "127.0.0.1", family: 4 }] });
    expect(result.data.toString()).toBe("hello");
  });
  it("blocks private targets by default", async () => {
    await expect(downloadFile(`${base}/ok`, { allowPrivate: false })).rejects.toThrow(/Blocked address/);
    await expect(downloadFile("http://[::ffff:127.0.0.1]/", { allowPrivate: false })).rejects.toThrow(/Blocked address/);
    await expect(downloadFile("http://2130706433/", { allowPrivate: false })).rejects.toThrow(/Blocked address/);
  });
  it("rejects a host if any record is private", async () => {
    const resolve = async () => [{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.1", family: 4 }];
    await expect(downloadFile("http://mixed.invalid/", { allowPrivate: false, resolve })).rejects.toThrow(/Blocked address/);
  });
  it("revalidates every redirect", async () => {
    await expect(downloadFile(`${base}/to-file`, local)).rejects.toThrow(/Unsupported protocol/);
    await expect(downloadFile(`${base}/loop`, local)).rejects.toThrow(/Too many redirects/);
    expect(hits["/loop"]).toBe(4);
  });
  it("applies the address policy to redirect targets", async () => {
    // Treat the test server as public so only the second hop can be refused.
    const options = { allowPrivate: false, isBlocked: (address: string) => address !== "127.0.0.1" };
    await expect(downloadFile(`${base}/to-metadata`, options)).rejects.toThrow(/Blocked address for 169\.254\.169\.254/);
  });
  it("rejects other protocols", async () => {
    await expect(downloadFile("ftp://example.com/a")).rejects.toThrow(/Unsupported protocol/);
  });
  it("retries 5xx but not 4xx", async () => {
    expect((await downloadFile(`${base}/flaky`, local)).data.toString()).toBe("done");
    await expect(downloadFile(`${base}/down`, local)).rejects.toThrow(/HTTP 500/);
    await expect(downloadFile(`${base}/missing`, local)).rejects.toThrow(/HTTP 404/);
    expect([hits["/down"], hits["/missing"]]).toEqual([3, 1]);
  });
  it("caps size with and without content-length", async () => {
    await expect(downloadFile(`${base}/big`, { ...local, maxBytes: 1000 })).rejects.toThrow(/exceeds/);
    await expect(downloadFile(`${base}/big-chunked`, { ...local, maxBytes: 1000 })).rejects.toThrow(/exceeds/);
  });
  it("times out and detects truncation", async () => {
    await expect(downloadFile(`${base}/slow`, { ...local, timeoutMs: 100, retries: 0 })).rejects.toThrow(/Network error/);
    await expect(downloadFile(`${base}/cut`, { ...local, retries: 1 })).rejects.toThrow();
    expect(hits["/cut"]).toBe(2);
  });
});
