// Runs the check over any byte stream: a Workers socket in production, a Node socket in
// tests. Sends one ClientHello, reads until the server's first reply is complete, stops.

import { ALERTS, buildClientHello, groupName, isPQGroup, parseServerReply } from "./tls.ts";

export interface Duplex {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close(): Promise<void> | void;
}

export type Verdict =
  /** The server picked a post-quantum group. */
  | "pq"
  /** The server supports TLS 1.3 but asked for a classical group. */
  | "classical"
  /** The server only speaks TLS 1.2 or older. */
  | "tls12"
  /** The server refused the ClientHello with an alert. */
  | "alert"
  /** No usable answer: reset, timeout, garbage. Possibly a middlebox that chokes on a large ClientHello. */
  | "no_answer";

export interface ProbeResult {
  verdict: Verdict;
  /** Selected group name, e.g. X25519MLKEM768. */
  group?: string;
  /** The server sent a HelloRetryRequest instead of a ServerHello. */
  hrr?: boolean;
  alert?: string;
  detail?: string;
}

export const MAX_READ = 8192;

export async function probe(sock: Duplex, host: string, timeoutMs = 3000): Promise<ProbeResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ProbeResult>((resolve) => {
    timer = setTimeout(() => resolve({ verdict: "no_answer", detail: "timeout" }), timeoutMs);
  });
  try {
    return await Promise.race([exchange(sock, host), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    try {
      await sock.close();
    } catch {
      // already closed
    }
  }
}

async function exchange(sock: Duplex, host: string): Promise<ProbeResult> {
  const writer = sock.writable.getWriter();
  try {
    await writer.write(buildClientHello(host));
  } catch (e) {
    return { verdict: "no_answer", detail: `write failed: ${String(e)}` };
  }
  writer.releaseLock();
  const reader = sock.readable.getReader();
  let buf = new Uint8Array(0);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return { verdict: "no_answer", detail: "connection closed" };
      const next = new Uint8Array(buf.length + value.length);
      next.set(buf);
      next.set(value, buf.length);
      buf = next;
      const reply = parseServerReply(buf);
      if (reply.kind === "incomplete") {
        if (buf.length > MAX_READ) return { verdict: "no_answer", detail: "reply too long" };
        continue;
      }
      return classify(reply);
    }
  } catch (e) {
    return { verdict: "no_answer", detail: `read failed: ${String(e)}` };
  } finally {
    reader.releaseLock();
  }
}

export function classify(
  reply: Exclude<ReturnType<typeof parseServerReply>, { kind: "incomplete" }>,
): ProbeResult {
  switch (reply.kind) {
    case "alert":
      return {
        verdict: "alert",
        alert: ALERTS[reply.description] ?? `alert ${reply.description}`,
      };
    case "malformed":
      return { verdict: "no_answer", detail: reply.reason };
    case "server_hello":
    case "hello_retry_request": {
      const hrr = reply.kind === "hello_retry_request";
      if (reply.version !== 0x0304) return { verdict: "tls12" };
      if (reply.group === undefined)
        return { verdict: "no_answer", detail: "TLS 1.3 reply without key_share", hrr };
      return {
        verdict: isPQGroup(reply.group) ? "pq" : "classical",
        group: groupName(reply.group),
        hrr,
      };
    }
  }
}
