// The site's Worker. It serves the static build from dist/ and handles one dynamic
// route: POST /api/check, the website check. See src/check/ for the probe itself.

import { connect } from "cloudflare:sockets";
import { dohAddresses, isCloudflareIP, isPublicIP, normalizeHost } from "../src/check/net.ts";
import { probe, type ProbeResult } from "../src/check/probe.ts";

interface Env {
  ASSETS: Fetcher;
  /** Per visitor IP. */
  CHECK_IP_LIMIT?: RateLimit;
  /** All probes together, per Cloudflare location. Caps what we send to the internet. */
  CHECK_GLOBAL_LIMIT?: RateLimit;
  TURNSTILE_SECRET_KEY?: string;
}

export interface CheckResponse extends Omit<Partial<ProbeResult>, "verdict"> {
  host: string;
  verdict: ProbeResult["verdict"] | "cloudflare";
  checked_at: string;
  cached?: boolean;
}

const CACHE_OK = 24 * 3600;
const CACHE_FAIL = 600;
const TIMEOUT_MS = 3000;

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/api/check") {
      try {
        return await check(req, env, ctx);
      } catch (e) {
        // Prototype: show the error so previews can be debugged without log access.
        console.error(e);
        return fail(500, `Internal error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
const fail = (status: number, error: string) => json({ error }, status);

async function check(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (req.method !== "POST") return fail(405, "Use POST.");
  // Same-origin only: browsers send Origin on POST.
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return fail(403, "Cross-origin request.");

  let body: { host?: unknown; token?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail(400, "Send JSON.");
  }
  const host = typeof body.host === "string" ? normalizeHost(body.host) : undefined;
  if (!host) return fail(400, "Enter a public hostname, like example.com.");

  // Fail closed if a binding is missing, e.g. in an environment without rate limiting.
  if (!env.CHECK_IP_LIMIT || !env.CHECK_GLOBAL_LIMIT)
    return fail(503, "The check is not configured (rate limiting).");
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await env.CHECK_IP_LIMIT.limit({ key: ip })).success)
    return fail(429, "Too many checks. Try again in a minute.");

  // Results are cached per Cloudflare location; the key is a URL we never serve.
  const cacheKey = new Request(`${new URL(req.url).origin}/api/check/cache/${host}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return json({ ...(await hit.json<CheckResponse>()), cached: true });

  if (!env.TURNSTILE_SECRET_KEY)
    return fail(503, "The check is not configured (TURNSTILE_SECRET_KEY is not set).");
  if (
    typeof body.token !== "string" ||
    !(await turnstile(env.TURNSTILE_SECRET_KEY, body.token, ip))
  )
    return fail(403, "The bot check failed. Reload the page and try again.");

  if (!(await env.CHECK_GLOBAL_LIMIT.limit({ key: "all" })).success)
    return fail(429, "The check is busy. Try again in a minute.");

  const result = await run(host);
  if ("error" in result) return fail(result.status, result.error);
  const ttl = result.verdict === "no_answer" ? CACHE_FAIL : CACHE_OK;
  ctx.waitUntil(
    cache.put(
      cacheKey,
      Response.json(result, { headers: { "cache-control": `public, max-age=${ttl}` } }),
    ),
  );
  return json(result);
}

async function run(host: string): Promise<CheckResponse | { status: number; error: string }> {
  const checked_at = new Date().toISOString();
  const addrs = await resolve(host);
  if (addrs === undefined) return { status: 502, error: "DNS lookup failed. Try again later." };
  if (addrs.length === 0) return { status: 404, error: `${host} has no address.` };
  // Refuse the whole name if any address is private: no probing of internal networks.
  if (!addrs.every(isPublicIP)) return { status: 400, error: `${host} has a non-public address.` };
  // Workers cannot connect to Cloudflare. Cloudflare's edge offers X25519MLKEM768 to
  // every site it serves over TLS 1.3.
  if (addrs.some(isCloudflareIP)) return { host, verdict: "cloudflare", checked_at };

  // Connect to the address we checked, not the name, so DNS cannot change in between.
  const sock = connect(
    { hostname: addrs[0], port: 443 },
    { secureTransport: "off", allowHalfOpen: false },
  );
  const result = await probe(sock, host, TIMEOUT_MS);
  return { host, ...result, checked_at };
}

/** A and AAAA records over DoH. Returns undefined if DNS failed. */
async function resolve(host: string): Promise<string[] | undefined> {
  const q = async (type: "A" | "AAAA") => {
    const r = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`,
      { headers: { accept: "application/dns-json" } },
    );
    if (!r.ok) throw new Error(`DoH ${r.status}`);
    const body = await r.json<{ Status?: number }>();
    // NXDOMAIN (3) means no address; other non-zero codes are failures.
    if (body.Status !== 0 && body.Status !== 3) throw new Error(`DNS status ${body.Status}`);
    return dohAddresses(body, type === "A" ? 1 : 28);
  };
  try {
    const [a, aaaa] = await Promise.all([q("A"), q("AAAA")]);
    return [...a, ...aaaa];
  } catch {
    return undefined;
  }
}

async function turnstile(secret: string, token: string, ip: string): Promise<boolean> {
  const form = new FormData();
  form.set("secret", secret);
  form.set("response", token);
  if (ip !== "unknown") form.set("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: form,
  });
  if (!r.ok) return false;
  return (await r.json<{ success?: boolean }>()).success === true;
}
