// A minimal TLS 1.3 ClientHello builder and ServerHello parser for the website check.
//
// The check sends one ClientHello whose only key share is X25519MLKEM768 and reads the
// server's first reply. It never completes the handshake: the group in the ServerHello
// or HelloRetryRequest is all we need. No cryptography runs on our side.

import { X25519MLKEM768_SHARE_HEX } from "./keyshare.ts";

export const GROUPS = {
  secp256r1: 0x0017,
  secp384r1: 0x0018,
  x25519: 0x001d,
  SecP256r1MLKEM768: 0x11eb,
  X25519MLKEM768: 0x11ec,
  SecP384r1MLKEM1024: 0x11ed,
} as const;

const PQ_GROUPS = new Set<number>([
  GROUPS.SecP256r1MLKEM768,
  GROUPS.X25519MLKEM768,
  GROUPS.SecP384r1MLKEM1024,
  0x0200, // MLKEM512
  0x0201, // MLKEM768
  0x0202, // MLKEM1024
]);

export const isPQGroup = (g: number) => PQ_GROUPS.has(g);

export function groupName(g: number): string {
  const name = Object.entries(GROUPS).find(([, v]) => v === g)?.[0];
  return name ?? `0x${g.toString(16).padStart(4, "0")}`;
}

/** Groups we list in supported_groups, in preference order. */
export const OFFERED_GROUPS = [
  GROUPS.X25519MLKEM768,
  GROUPS.SecP256r1MLKEM768,
  GROUPS.x25519,
  GROUPS.secp256r1,
  GROUPS.secp384r1,
];

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export const X25519MLKEM768_SHARE = hexToBytes(X25519MLKEM768_SHARE_HEX);

// TLS 1.3 suites, then ECDHE suites so that a TLS 1.2-only server answers with a
// ServerHello instead of a handshake_failure alert.
const CIPHER_SUITES = [0x1301, 0x1302, 0x1303, 0xc02b, 0xc02f, 0xc02c, 0xc030, 0xcca9, 0xcca8];
const SIGNATURE_ALGORITHMS = [
  0x0403, 0x0804, 0x0401, 0x0503, 0x0805, 0x0501, 0x0806, 0x0601, 0x0807,
];

// Fixed client random and legacy session ID. A probe that stops after the ServerHello
// gains nothing from fresh randomness.
const CLIENT_RANDOM = new Uint8Array(32).fill(0x51);
const SESSION_ID = new Uint8Array(32).fill(0x9c);

class Writer {
  private parts: Uint8Array[] = [];
  u8(v: number) {
    this.parts.push(Uint8Array.of(v & 0xff));
    return this;
  }
  u16(v: number) {
    this.parts.push(Uint8Array.of((v >> 8) & 0xff, v & 0xff));
    return this;
  }
  u24(v: number) {
    this.parts.push(Uint8Array.of((v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff));
    return this;
  }
  bytes(b: Uint8Array) {
    this.parts.push(b);
    return this;
  }
  /** Writes `inner` prefixed with its length in `lenBytes` bytes. */
  vec(lenBytes: 1 | 2 | 3, inner: Writer | Uint8Array) {
    const b = inner instanceof Writer ? inner.done() : inner;
    if (lenBytes === 1) this.u8(b.length);
    else if (lenBytes === 2) this.u16(b.length);
    else this.u24(b.length);
    return this.bytes(b);
  }
  done(): Uint8Array {
    const len = this.parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(len);
    let off = 0;
    for (const p of this.parts) {
      out.set(p, off);
      off += p.length;
    }
    return out;
  }
}

const u16list = (vals: number[]) => {
  const w = new Writer();
  for (const v of vals) w.u16(v);
  return w;
};

const ext = (w: Writer, type: number, body: Writer) => w.u16(type).vec(2, body);

/**
 * Builds a ClientHello TLS record for `host`. Its only key share is X25519MLKEM768;
 * supported_groups also lists classical groups so that a server without post-quantum
 * support answers with a HelloRetryRequest that names its choice.
 */
export function buildClientHello(host: string): Uint8Array {
  const sni = new TextEncoder().encode(host);
  const exts = new Writer();
  ext(exts, 0x0000, new Writer().vec(2, new Writer().u8(0).vec(2, sni))); // server_name
  ext(exts, 0x000a, new Writer().vec(2, u16list(OFFERED_GROUPS))); // supported_groups
  ext(exts, 0x000b, new Writer().vec(1, Uint8Array.of(0))); // ec_point_formats
  ext(exts, 0x000d, new Writer().vec(2, u16list(SIGNATURE_ALGORITHMS))); // signature_algorithms
  const alpn = new Writer();
  for (const p of ["h2", "http/1.1"]) alpn.vec(1, new TextEncoder().encode(p));
  ext(exts, 0x0010, new Writer().vec(2, alpn)); // ALPN
  ext(exts, 0x002b, new Writer().vec(1, u16list([0x0304, 0x0303]))); // supported_versions
  ext(exts, 0x002d, new Writer().vec(1, Uint8Array.of(1))); // psk_key_exchange_modes: psk_dhe_ke
  const share = new Writer().u16(GROUPS.X25519MLKEM768).vec(2, X25519MLKEM768_SHARE);
  ext(exts, 0x0033, new Writer().vec(2, share)); // key_share

  const body = new Writer()
    .u16(0x0303)
    .bytes(CLIENT_RANDOM)
    .vec(1, SESSION_ID)
    .vec(2, u16list(CIPHER_SUITES))
    .vec(1, Uint8Array.of(0))
    .vec(2, exts);
  const hs = new Writer().u8(1).vec(3, body);
  return new Writer().u8(0x16).u16(0x0301).vec(2, hs).done();
}

// SHA-256("HelloRetryRequest"), the ServerHello.random of a HelloRetryRequest (RFC 8446 4.1.3).
const HRR_RANDOM = hexToBytes("cf21ad74e59a6111be1d8c021e65b891c2a211167abb8c5e079e09e2c8a8339c");

export type ServerReply =
  /** Not enough bytes yet. */
  | { kind: "incomplete" }
  | {
      kind: "server_hello" | "hello_retry_request";
      /** Negotiated version: 0x0304 for TLS 1.3. */
      version: number;
      cipherSuite: number;
      /** The selected key exchange group, if the server sent a key_share. */
      group?: number;
    }
  | { kind: "alert"; level: number; description: number }
  | { kind: "malformed"; reason: string };

class Reader {
  constructor(
    private b: Uint8Array,
    public off = 0,
  ) {}
  get left() {
    return this.b.length - this.off;
  }
  need(n: number) {
    if (this.left < n) throw new RangeError("short");
  }
  u8() {
    this.need(1);
    return this.b[this.off++];
  }
  u16() {
    this.need(2);
    const v = (this.b[this.off] << 8) | this.b[this.off + 1];
    this.off += 2;
    return v;
  }
  u24() {
    this.need(3);
    const v = (this.b[this.off] << 16) | (this.b[this.off + 1] << 8) | this.b[this.off + 2];
    this.off += 3;
    return v;
  }
  bytes(n: number) {
    this.need(n);
    const v = this.b.subarray(this.off, this.off + n);
    this.off += n;
    return v;
  }
}

/**
 * Parses the server's first reply from the raw bytes read so far. Handshake messages can
 * span several records, so this collects handshake record payloads until the first
 * handshake message is complete. Returns `incomplete` if more bytes are needed.
 */
export function parseServerReply(data: Uint8Array): ServerReply {
  const records = new Reader(data);
  const hs: Uint8Array[] = [];
  let hsLen = 0;
  while (records.left >= 5) {
    const type = records.u8();
    records.u16(); // legacy record version
    const len = records.u16();
    if (len > 16384 + 256) return { kind: "malformed", reason: "record too long" };
    if (records.left < len) break;
    const payload = records.bytes(len);
    if (type === 0x15) {
      if (len < 2) return { kind: "malformed", reason: "short alert" };
      return { kind: "alert", level: payload[0], description: payload[1] };
    }
    if (type !== 0x16) return { kind: "malformed", reason: `unexpected record type ${type}` };
    hs.push(payload);
    hsLen += payload.length;
    if (hsLen >= 4) {
      const all = concat(hs);
      const msgLen = (all[1] << 16) | (all[2] << 8) | all[3];
      if (all.length >= 4 + msgLen) {
        if (all[0] !== 2) return { kind: "malformed", reason: `handshake type ${all[0]}` };
        return parseServerHello(all.subarray(4, 4 + msgLen));
      }
    }
  }
  return { kind: "incomplete" };
}

function concat(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

const equal = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** Parses a ServerHello body (after the 4-byte handshake header). */
export function parseServerHello(body: Uint8Array): ServerReply {
  try {
    const r = new Reader(body);
    let version = r.u16();
    const random = r.bytes(32);
    r.bytes(r.u8()); // legacy_session_id_echo
    const cipherSuite = r.u16();
    r.u8(); // compression
    let group: number | undefined;
    const hrr = equal(random, HRR_RANDOM);
    if (r.left > 0) {
      const exts = new Reader(r.bytes(r.u16()));
      while (exts.left > 0) {
        const type = exts.u16();
        const e = new Reader(exts.bytes(exts.u16()));
        if (type === 0x002b) version = e.u16();
        else if (type === 0x0033) group = e.u16();
      }
    }
    return {
      kind: hrr ? "hello_retry_request" : "server_hello",
      version,
      cipherSuite,
      group,
    };
  } catch {
    return { kind: "malformed", reason: "truncated ServerHello" };
  }
}

/** Alert descriptions that matter for the check (RFC 8446 6). */
export const ALERTS: Record<number, string> = {
  10: "unexpected_message",
  40: "handshake_failure",
  47: "illegal_parameter",
  50: "decode_error",
  70: "protocol_version",
  71: "insufficient_security",
  80: "internal_error",
  86: "inappropriate_fallback",
  109: "missing_extension",
  110: "unsupported_extension",
  112: "unrecognized_name",
};
