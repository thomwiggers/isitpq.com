import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, MigrationError, type Doc } from "../src/lib/migrations.ts";
import { loadAll, loadEntry, ValidationError } from "../src/lib/registry.ts";
import * as v from "../src/lib/verdict.ts";

const MINIMAL = (aspects: string) => `schema_version: 1
name: Example
kind: library
homepage: https://example.org/
last_verified: "2026-01-01"
components:
  - id: tls
    name: TLS
    aspects:
${aspects
  .trim()
  .split("\n")
  .map((l) => `      ${l}`)
  .join("\n")}
`;

function tmp(): string {
  return mkdtempSync(path.join(process.env.TMPDIR ?? tmpdir(), "isitpq-"));
}

function writeEntry(dir: string, aspects: string, name = "example.yaml", extra = ""): string {
  const file = path.join(dir, name);
  writeFileSync(file, MINIMAL(aspects) + extra);
  return file;
}

function errorsOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof ValidationError) return e.problems.join("\n");
    throw e;
  }
  throw new Error("expected a ValidationError");
}

describe("repository data", () => {
  it("is valid and contains the seed entries", () => {
    const entries = loadAll();
    for (const slug of [
      "googlechrome",
      "openssl",
      "openssh",
      "curl",
      "rustls",
      "golang",
      "github.com",
    ]) {
      expect(entries.has(slug)).toBe(true);
    }
  });
});

describe("validation", () => {
  it("accepts a minimal entry", () => {
    const e = loadEntry(writeEntry(tmp(), "- type: confidentiality\n  status: unknown"));
    expect(e.slug).toBe("example");
    expect(v.overall(e.data)).toBe(v.UNKNOWN);
  });

  it.each([
    [
      "supported without default",
      "- type: confidentiality\n  status: supported",
      "required property 'default'",
    ],
    [
      "unquoted version",
      "- type: confidentiality\n  status: unknown\n  since: 3.5",
      "/since: must be string",
    ],
    [
      "unknown aspect type",
      "- type: quantum-vibes\n  status: unknown",
      "must be equal to one of the allowed values",
    ],
    [
      "none without sources",
      "- type: confidentiality\n  status: none",
      "must have required property 'sources'",
    ],
    ["status: yes", "- type: confidentiality\n  status: yes", "/status: must be equal to one of"],
    [
      "duplicate aspect type",
      "- type: confidentiality\n  status: unknown\n- type: confidentiality\n  status: unknown",
      "duplicate type 'confidentiality'",
    ],
    [
      "duplicate YAML key",
      "- type: confidentiality\n  status: unknown\n  status: unknown",
      "Map keys must be unique",
    ],
  ])("rejects %s", (_name, aspects, message) => {
    expect(errorsOf(() => loadEntry(writeEntry(tmp(), aspects)))).toContain(message);
  });

  it("reports line numbers", () => {
    const msg = errorsOf(() =>
      loadEntry(writeEntry(tmp(), "- type: confidentiality\n  status: yes")),
    );
    expect(msg).toMatch(/: line 11, \/components\/0\/aspects\/0\/status/);
  });

  it("rejects bad slugs and unknown schema versions", () => {
    const dir = tmp();
    expect(
      errorsOf(() =>
        loadEntry(writeEntry(dir, "- type: confidentiality\n  status: unknown", "Bad_Name.yaml")),
      ),
    ).toContain("not a valid slug");
    const future = path.join(dir, "future.yaml");
    writeFileSync(future, "schema_version: 99\n");
    expect(errorsOf(() => loadEntry(future))).toContain("schema_version must be one of");
  });

  it("checks aliases and depends_on across entries", () => {
    const dir = tmp();
    writeEntry(dir, "- type: confidentiality\n  status: unknown", "a.yaml");
    writeEntry(
      dir,
      "- type: confidentiality\n  status: unknown",
      "bb.yaml",
      "aliases: [a]\ndepends_on: [missing]\n",
    );
    const msg = errorsOf(() => loadAll(dir));
    expect(msg).toContain("alias 'a' already used by 'a'");
    expect(msg).toContain("depends_on 'missing' is not an entry");
  });
});

describe("migrations", () => {
  it("chains steps up to the latest version", () => {
    const steps = {
      1: ({ old, ...rest }: Doc) => ({ ...rest, renamed: old }) as Doc,
      2: (d: Doc) => ({ ...d, added: true }),
    };
    expect(migrate({ schema_version: 1, old: "x" }, steps, 3)).toEqual({
      schema_version: 3,
      renamed: "x",
      added: true,
    });
    expect(() => migrate({ schema_version: 1, old: "x" }, { 1: steps[1] }, 3)).toThrow(
      MigrationError,
    );
  });

  it("leaves latest-version documents unchanged", () => {
    expect(migrate({ schema_version: 1, name: "x" })).toEqual({ schema_version: 1, name: "x" });
  });
});

describe("verdicts", () => {
  it("combines answers", () => {
    expect(v.combine([v.YES, v.YES, v.NOT_APPLICABLE])).toBe(v.YES);
    expect(v.combine([v.YES, v.NO])).toBe(v.PARTIAL);
    expect(v.combine([v.YES, v.UNKNOWN])).toBe(v.PARTIAL);
    expect(v.combine([v.OPT_IN, v.OPT_IN])).toBe(v.OPT_IN);
    expect(v.combine([v.NO, v.PLANNED])).toBe(v.PLANNED);
    expect(v.combine([v.UNKNOWN, v.NOT_APPLICABLE])).toBe(v.UNKNOWN);
  });

  it("writes headlines", () => {
    const e = loadAll().get("googlechrome")!;
    expect(v.headline(e.data)).toBe("Yes, for confidentiality");
    expect(v.summarySince(e.data, "confidentiality")).toBe("124");
  });
});

describe("versions", () => {
  it("compares version strings", () => {
    const lt = (a: string, b: string) => expect(v.compareVersions(a, b)).toBe(-1);
    lt("9.9", "10.0");
    lt("0.23.22", "0.23.27");
    lt("10.6", "10.6p2");
    lt("go1.23.4", "1.24");
    lt("123", "124");
    lt("1.27", "1.27.4");
    expect(v.compareVersions("3.5.0", "3.5.0")).toBe(0);
    expect(v.compareVersions("3.5", "3.5.0")).toBe(0);
    expect(v.compareVersions("3.5.0", "3.5")).toBe(0);
    expect(v.compareVersions("v1.27.4", "1.27")).toBe(1);
  });

  it("lists milestones with versions", () => {
    const e = loadAll().get("openssh")!;
    expect(v.milestones(e.data).map((m) => [m.aspect, m.version])).toEqual([
      ["confidentiality", "9.0"],
      ["authentication", "10.6"],
    ]);
  });

  it("keeps the conditions of a milestone for the version checker", () => {
    const file = writeEntry(
      tmp(),
      `
- type: confidentiality
  status: supported
  default: true
  since: "1.2"
  conditions: Both ends need 1.2.
  sources: [{ url: "https://example.org/" }]`,
    );
    const e = loadEntry(file);
    expect(v.milestones(e.data).map((m) => m.conditions)).toEqual(["Both ends need 1.2."]);
  });
});

describe("answerForVersion", () => {
  const row = { since: "1.4.0", optInSince: "1.3.0", answer: v.YES };
  it("answers opt-in between the first support and the default", () => {
    expect(v.answerForVersion("1.4.1", row)).toBe(v.YES);
    expect(v.answerForVersion("1.3.2", row)).toBe(v.OPT_IN);
    expect(v.answerForVersion("1.2.1", row)).toBe(v.NO);
    expect(v.answerForVersion("1.3.2", { ...row, optInSince: undefined })).toBe(v.NO);
  });
});

describe("format extensions", () => {
  const stub = (name: string, extra = "") =>
    `schema_version: 1\nname: ${name}\nkind: service\n${extra}`;

  it("accepts stub entries without components, homepage or last_verified", () => {
    const dir = tmp();
    writeFileSync(path.join(dir, "telegram.yaml"), stub("Telegram"));
    const e = loadAll(dir).get("telegram")!;
    expect(e.data.components).toEqual([]);
    expect(v.isStub(e.data)).toBe(true);
    expect(v.headline(e.data)).toBe("Not researched yet");
    expect(v.overall(e.data)).toBe(v.UNKNOWN);
  });

  it("uses only primary components for the headline", () => {
    const dir = tmp();
    const comp = (id: string, status: string, primary = "") =>
      `  - id: ${id}\n    name: ${id}\n${primary}    aspects:\n` +
      `      - type: confidentiality\n        status: ${status}\n` +
      "        sources:\n          - url: https://example.com/\n" +
      (status === "supported" ? "        default: true\n" : "");
    const extra = 'homepage: https://example.com/\nlast_verified: "2026-01-01"\ncomponents:\n';
    writeFileSync(
      path.join(dir, "msg.yaml"),
      stub("Msg", extra + comp("e2e", "none", "    primary: true\n") + comp("web", "supported")),
    );
    writeFileSync(
      path.join(dir, "all.yaml"),
      stub("All", extra + comp("e2e", "none") + comp("web", "supported")),
    );
    const all = loadAll(dir);
    const msg = all.get("msg")!.data;
    expect(v.headlineComponents(msg).map((c) => c.id)).toEqual(["e2e"]);
    expect(v.otherComponents(msg).map((c) => c.id)).toEqual(["web"]);
    expect(v.headline(msg)).toBe("No");
    const mixed = all.get("all")!.data;
    expect(v.otherComponents(mixed)).toEqual([]);
    expect(v.headline(mixed)).toBe("Partially");
  });

  it("requires homepage and last_verified once components exist", () => {
    const dir = tmp();
    writeFileSync(
      path.join(dir, "x.yaml"),
      stub(
        "X",
        "components:\n  - id: a\n    name: A\n    aspects:\n      - type: confidentiality\n        status: unknown\n",
      ),
    );
    const msg = errorsOf(() => loadAll(dir));
    expect(msg).toContain("required property 'homepage'");
    expect(msg).toContain("required property 'last_verified'");
  });

  it("checks part_of and via references", () => {
    const dir = tmp();
    writeFileSync(path.join(dir, "aws.yaml"), stub("AWS", "part_of: aws-kms\n"));
    writeFileSync(path.join(dir, "aws-kms.yaml"), stub("KMS", "part_of: aws\n"));
    writeFileSync(path.join(dir, "orphan.yaml"), stub("Orphan", "part_of: nowhere\n"));
    writeEntry(
      dir,
      '- type: confidentiality\n  status: supported\n  default: true\n  via: {entry: missing, version: "1.0"}\n  sources: [{url: "https://example.org"}]',
      "os.yaml",
    );
    const msg = errorsOf(() => loadAll(dir));
    expect(msg).toContain("part_of forms a cycle");
    expect(msg).toContain("part_of 'nowhere' is not an entry");
    expect(msg).toContain("via 'missing' is not an entry");
  });

  it("accepts warning, platforms, via, standards and mechanism", () => {
    const dir = tmp();
    writeFileSync(path.join(dir, "openssh.yaml"), stub("OpenSSH"));
    writeFileSync(
      path.join(dir, "distro.yaml"),
      `schema_version: 1
name: Distro
kind: operating-system
homepage: https://example.org/
last_verified: "2026-01-01"
warning: Read this first.
components:
  - id: ssh
    name: SSH
    platforms: [linux, server]
    aspects:
      - type: confidentiality
        status: supported
        default: true
        since: "26.04"
        via: { entry: openssh, version: "10.0" }
        standards: [RFC 10042]
        sources: [{ url: "https://example.org/notes" }]
      - type: authentication
        status: supported
        default: false
        mechanism: pre-shared-key
        sources: [{ url: "https://example.org/psk" }]
`,
    );
    const e = loadAll(dir).get("distro")!;
    expect(e.data.warning).toBe("Read this first.");
    expect(e.data.components[0].platforms).toEqual(["linux", "server"]);
    expect(e.data.components[0].aspects[0].via).toEqual({ entry: "openssh", version: "10.0" });
    expect(e.data.components[0].aspects[1].mechanism).toBe("pre-shared-key");
  });

  it("rejects an unknown mechanism", () => {
    const dir = tmp();
    writeFileSync(
      path.join(dir, "vpn.yaml"),
      `schema_version: 1
name: VPN
kind: protocol
homepage: https://example.org/
last_verified: "2026-01-01"
components:
  - id: handshake
    name: Handshake
    aspects:
      - type: confidentiality
        status: supported
        default: false
        mechanism: magic
        sources: [{ url: "https://example.org/" }]
`,
    );
    expect(errorsOf(() => loadAll(dir))).toContain("mechanism");
  });
});

describe("end of life", () => {
  const data = (date?: string) =>
    ({
      ...loadAll().get("ubuntu-24.04")!.data,
      end_of_life: date ? { date, source: { url: "https://example.org" } } : undefined,
    }) as Parameters<typeof v.isEndOfLife>[0];

  it("is judged against the given day", () => {
    const today = new Date("2027-06-01T12:00:00Z");
    expect(v.isEndOfLife(data("2027-06-01"), today)).toBe(true);
    expect(v.isEndOfLife(data("2027-06-02"), today)).toBe(false);
    expect(v.isEndOfLife(data(), today)).toBe(false);
  });

  it("needs a source", () => {
    const dir = tmp();
    writeFileSync(
      path.join(dir, "x.yaml"),
      'schema_version: 1\nname: X\nkind: tool\nend_of_life: { date: "2020-01-01" }\n',
    );
    expect(errorsOf(() => loadAll(dir))).toContain("required property 'source'");
  });
});
