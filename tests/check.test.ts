import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { Duplex as NodeDuplex } from "node:stream";
import { createInterface } from "node:readline";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dohAddresses, isCloudflareIP, isPublicIP, normalizeHost } from "../src/check/net.ts";
import { classify, probe, type Duplex } from "../src/check/probe.ts";
import {
  buildClientHello,
  GROUPS,
  hexToBytes,
  OFFERED_GROUPS,
  parseServerReply,
  X25519MLKEM768_SHARE,
} from "../src/check/tls.ts";

// Walks a ClientHello record and returns its extensions by type.
function clientHelloExtensions(rec: Uint8Array): Map<number, Uint8Array> {
  const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  expect(rec[0]).toBe(0x16);
  expect(dv.getUint16(3)).toBe(rec.length - 5);
  expect(rec[5]).toBe(1);
  expect((rec[6] << 16) | (rec[7] << 8) | rec[8]).toBe(rec.length - 9);
  let off = 9 + 2 + 32;
  off += 1 + rec[off]; // session id
  off += 2 + dv.getUint16(off); // cipher suites
  off += 1 + rec[off]; // compression
  const end = off + 2 + dv.getUint16(off);
  expect(end).toBe(rec.length);
  off += 2;
  const exts = new Map<number, Uint8Array>();
  while (off < end) {
    const t = dv.getUint16(off);
    const l = dv.getUint16(off + 2);
    exts.set(t, rec.subarray(off + 4, off + 4 + l));
    off += 4 + l;
  }
  expect(off).toBe(end);
  return exts;
}

const u16s = (b: Uint8Array) =>
  Array.from({ length: b.length / 2 }, (_, i) => (b[2 * i] << 8) | b[2 * i + 1]);

describe("key share constant", () => {
  it("is an ML-KEM-768 encapsulation key and an X25519 key", () => {
    expect(X25519MLKEM768_SHARE.length).toBe(1184 + 32);
  });
  it("has every ML-KEM coefficient below q (FIPS 203 input check)", () => {
    const ek = X25519MLKEM768_SHARE.subarray(0, 1152);
    for (let i = 0; i < ek.length; i += 3) {
      const a = ek[i] | ((ek[i + 1] & 0x0f) << 8);
      const b = (ek[i + 1] >> 4) | (ek[i + 2] << 4);
      expect(a).toBeLessThan(3329);
      expect(b).toBeLessThan(3329);
    }
  });
  it("has a non-zero X25519 key", () => {
    expect(X25519MLKEM768_SHARE.subarray(1184).some((b) => b !== 0)).toBe(true);
  });
});

describe("buildClientHello", () => {
  const rec = buildClientHello("example.org");
  const exts = clientHelloExtensions(rec);

  it("sends SNI", () => {
    const sni = exts.get(0)!;
    expect(new TextDecoder().decode(sni.subarray(5))).toBe("example.org");
  });
  it("offers TLS 1.3 and 1.2", () => {
    expect(u16s(exts.get(0x2b)!.subarray(1))).toEqual([0x0304, 0x0303]);
  });
  it("lists PQ and classical groups", () => {
    expect(u16s(exts.get(0x0a)!.subarray(2))).toEqual(OFFERED_GROUPS);
  });
  it("sends only an X25519MLKEM768 key share", () => {
    const ks = exts.get(0x33)!;
    const dv = new DataView(ks.buffer, ks.byteOffset);
    expect(dv.getUint16(0)).toBe(ks.length - 2);
    expect(dv.getUint16(2)).toBe(GROUPS.X25519MLKEM768);
    expect(dv.getUint16(4)).toBe(1216);
    expect(ks.length).toBe(6 + 1216);
  });
  it("fits in one record", () => {
    expect(rec.length).toBeLessThan(16384);
  });
});

// Builds a ServerHello record with the given random and extensions.
function serverHello(random: Uint8Array, exts: number[][]): Uint8Array {
  const extBytes = exts.flat();
  const body = [
    0x03,
    0x03,
    ...random,
    0,
    0x13,
    0x01,
    0,
    extBytes.length >> 8,
    extBytes.length & 0xff,
    ...extBytes,
  ];
  const hs = [2, 0, body.length >> 8, body.length & 0xff, ...body];
  return Uint8Array.from([0x16, 3, 3, hs.length >> 8, hs.length & 0xff, ...hs]);
}
const HRR = hexToBytes("cf21ad74e59a6111be1d8c021e65b891c2a211167abb8c5e079e09e2c8a8339c");
const SV13 = [0, 0x2b, 0, 2, 3, 4];

describe("parseServerReply", () => {
  it("reads a TLS 1.3 ServerHello with a PQ group", () => {
    const share = new Array(1120).fill(7);
    const ks = [0, 0x33, 0x04, 0x64, 0x11, 0xec, 0x04, 0x60, ...share];
    const rec = serverHello(new Uint8Array(32).fill(1), [SV13, ks]);
    const r = parseServerReply(rec);
    expect(r).toEqual({
      kind: "server_hello",
      version: 0x0304,
      cipherSuite: 0x1301,
      group: 0x11ec,
    });
    expect(classify(r as never)).toEqual({ verdict: "pq", group: "X25519MLKEM768", hrr: false });
  });
  it("reads a HelloRetryRequest to X25519", () => {
    const rec = serverHello(HRR, [SV13, [0, 0x33, 0, 2, 0, 0x1d]]);
    const r = parseServerReply(rec);
    expect(r).toMatchObject({ kind: "hello_retry_request", group: 0x1d });
    expect(classify(r as never)).toEqual({ verdict: "classical", group: "x25519", hrr: true });
  });
  it("reads a TLS 1.2 ServerHello", () => {
    const rec = serverHello(new Uint8Array(32).fill(1), [[0xff, 0x01, 0, 1, 0]]);
    expect(classify(parseServerReply(rec) as never)).toEqual({ verdict: "tls12" });
  });
  it("reads an alert", () => {
    const r = parseServerReply(Uint8Array.of(0x15, 3, 3, 0, 2, 2, 40));
    expect(classify(r as never)).toEqual({ verdict: "alert", alert: "handshake_failure" });
  });
  it("waits for more bytes, also across records", () => {
    const rec = serverHello(HRR, [SV13, [0, 0x33, 0, 2, 0, 0x1d]]);
    expect(parseServerReply(rec.subarray(0, 20))).toEqual({ kind: "incomplete" });
    // Split the handshake message over two records.
    const hs = rec.subarray(5);
    const a = hs.subarray(0, 10);
    const b = hs.subarray(10);
    const two = Uint8Array.from([0x16, 3, 3, 0, a.length, ...a, 0x16, 3, 3, 0, b.length, ...b]);
    expect(parseServerReply(two)).toMatchObject({ kind: "hello_retry_request", group: 0x1d });
  });
  it("rejects non-TLS replies", () => {
    const http = new TextEncoder().encode("HTTP/1.1 400 Bad Request\r\n\r\n");
    expect(parseServerReply(http).kind).toBe("malformed");
  });
});

describe("normalizeHost", () => {
  it.each([
    ["example.com", "example.com"],
    ["https://Example.COM/path?q", "example.com"],
    ["example.com.", "example.com"],
    ["example.com:443", "example.com"],
    ["bücher.de", "xn--bcher-kva.de"],
  ])("accepts %s", (input, out) => expect(normalizeHost(input)).toBe(out));
  it.each([
    "",
    "localhost",
    "1.2.3.4",
    "[::1]",
    "0x7f.1",
    "example.com:22",
    "user@example.com",
    "foo.local",
    "printer.internal",
    "1.in-addr.arpa",
    "a..b",
    "-a.com",
  ])("refuses %s", (input) => expect(normalizeHost(input)).toBeUndefined());
});

describe("addresses", () => {
  it("knows Cloudflare", () => {
    expect(isCloudflareIP("104.16.132.229")).toBe(true);
    expect(isCloudflareIP("2606:4700::6810:84e5")).toBe(true);
    expect(isCloudflareIP("140.82.121.4")).toBe(false);
  });
  it("refuses private and reserved addresses", () => {
    for (const ip of [
      "10.1.2.3",
      "127.0.0.1",
      "169.254.169.254",
      "192.168.1.1",
      "100.64.0.1",
      "::1",
      "fe80::1",
      "fc00::1",
      "2001:db8::1",
      "::ffff:10.0.0.1",
      "0.0.0.0",
      "255.255.255.255",
    ])
      expect(isPublicIP(ip), ip).toBe(false);
    for (const ip of ["140.82.121.4", "2a00:1450:4001:80b::200e"])
      expect(isPublicIP(ip), ip).toBe(true);
  });
  it("parses DoH JSON", () => {
    const json = {
      Answer: [
        { type: 5, data: "x.example." },
        { type: 1, data: "140.82.121.4" },
      ],
    };
    expect(dohAddresses(json, 1)).toEqual(["140.82.121.4"]);
    expect(dohAddresses({}, 1)).toEqual([]);
  });
});

// Probes local Go TLS servers (Go's crypto/tls enforces the FIPS 203 key check).
const hasGo = spawnSync("go", ["version"]).status === 0;
describe.skipIf(!hasGo)("probe against Go crypto/tls", () => {
  let server: ChildProcess;
  const ports = new Map<string, number>();

  beforeAll(async () => {
    // Build first: killing `go run` would leave the server running.
    const bin = path.join(mkdtempSync(path.join(tmpdir(), "tlsserver-")), "tlsserver");
    const build = spawnSync("go", ["build", "-o", bin, "."], {
      cwd: path.join(import.meta.dirname, "fixtures/tlsserver"),
      stdio: "inherit",
    });
    expect(build.status).toBe(0);
    server = spawn(bin, { stdio: ["ignore", "pipe", "inherit"] });
    for await (const line of createInterface({ input: server.stdout! })) {
      if (line === "ready") break;
      const [mode, port] = line.split(" ");
      ports.set(mode, Number(port));
    }
  }, 120_000);
  afterAll(() => {
    server?.kill();
  });

  const run = async (mode: string) => {
    const sock = connect(ports.get(mode)!, "127.0.0.1");
    await new Promise((r) => sock.once("connect", r));
    const web = NodeDuplex.toWeb(sock) as unknown as Duplex;
    return probe({ ...web, close: () => void sock.destroy() }, "probe.test");
  };

  it("sees X25519MLKEM768 on a PQ server", async () => {
    expect(await run("pq")).toEqual({ verdict: "pq", group: "X25519MLKEM768", hrr: false });
  });
  it("sees a retry to X25519 on a classical server", async () => {
    expect(await run("classical")).toEqual({ verdict: "classical", group: "x25519", hrr: true });
  });
  it("sees TLS 1.2", async () => {
    expect(await run("tls12")).toEqual({ verdict: "tls12" });
  });
  it("works with a server that only accepts X25519MLKEM768", async () => {
    expect((await run("mlkem-strict")).verdict).toBe("pq");
  });
});
