// Input and address checks for the website check. They keep the probe from becoming a
// port scanner or a way into private networks: hostnames only, public addresses only.

/**
 * Turns user input ("https://Example.com/path", "example.com") into a lowercase ASCII
 * hostname, or returns undefined if it is not a public DNS name. IP literals, single
 * labels and special-use names are refused.
 */
export function normalizeHost(input: string): string | undefined {
  const s = input.trim();
  if (!s || s.length > 300) return undefined;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return undefined;
  }
  if (url.username || url.password) return undefined;
  if (url.port && url.port !== "443") return undefined;
  const host = url.hostname.replace(/\.$/, "");
  if (host.length > 253) return undefined;
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) return undefined; // IP literal
  const labels = host.split(".");
  if (labels.length < 2) return undefined;
  if (!labels.every((l) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(l) || /^xn--[a-z0-9-]+$/.test(l)))
    return undefined;
  if (/^\d+$/.test(labels[labels.length - 1])) return undefined;
  const special = [
    "localhost",
    "local",
    "internal",
    "arpa",
    "test",
    "invalid",
    "example",
    "onion",
    "home",
    "lan",
    "corp",
    "alt",
  ];
  if (special.includes(labels[labels.length - 1])) return undefined;
  return host;
}

type Cidr = { v6: boolean; bits: bigint; prefix: number };

function parseIPv4(s: string): bigint | undefined {
  const m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return undefined;
  let v = 0n;
  for (const p of m.slice(1)) {
    const n = Number(p);
    if (n > 255) return undefined;
    v = (v << 8n) | BigInt(n);
  }
  return v;
}

function parseIPv6(s: string): bigint | undefined {
  if (!/^[0-9a-f:]+$/i.test(s)) return undefined;
  const halves = s.split("::");
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  let v = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return undefined;
    v = (v << 16n) | BigInt(parseInt(g, 16));
  }
  return v;
}

export function parseIP(s: string): { v6: boolean; bits: bigint } | undefined {
  const v4 = parseIPv4(s);
  if (v4 !== undefined) return { v6: false, bits: v4 };
  const v6 = parseIPv6(s);
  return v6 === undefined ? undefined : { v6: true, bits: v6 };
}

function cidr(s: string): Cidr {
  const [addr, len] = s.split("/");
  const ip = parseIP(addr);
  if (!ip) throw new Error(`bad CIDR ${s}`);
  return { ...ip, prefix: Number(len) };
}

function inRange(ip: { v6: boolean; bits: bigint }, r: Cidr): boolean {
  if (ip.v6 !== r.v6) return false;
  const width = ip.v6 ? 128n : 32n;
  const shift = width - BigInt(r.prefix);
  return ip.bits >> shift === r.bits >> shift;
}

// https://www.cloudflare.com/ips-v4 and /ips-v6, retrieved 2026-12-13. Workers cannot open
// sockets to these addresses.
const CLOUDFLARE = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
].map(cidr);

// IANA special-purpose IPv4 ranges (RFC 6890 and updates).
const NOT_PUBLIC_V4 = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
].map(cidr);

// IPv6: only global unicast (2000::/3), minus documentation, 6to4, Teredo and other
// IETF protocol assignments.
const GLOBAL_V6 = cidr("2000::/3");
const NOT_PUBLIC_V6 = ["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"].map(cidr);

export function isCloudflareIP(s: string): boolean {
  const ip = parseIP(s);
  return !!ip && CLOUDFLARE.some((r) => inRange(ip, r));
}

export function isPublicIP(s: string): boolean {
  const ip = parseIP(s);
  if (!ip) return false;
  if (!ip.v6) return !NOT_PUBLIC_V4.some((r) => inRange(ip, r));
  return inRange(ip, GLOBAL_V6) && !NOT_PUBLIC_V6.some((r) => inRange(ip, r));
}

/** Extracts addresses of `type` (1 = A, 28 = AAAA) from a DNS JSON (DoH) answer. */
export function dohAddresses(json: unknown, type: 1 | 28): string[] {
  const answer = (json as { Answer?: { type?: number; data?: string }[] })?.Answer;
  if (!Array.isArray(answer)) return [];
  return answer
    .filter((a) => a?.type === type && typeof a.data === "string")
    .map((a) => a.data as string);
}
