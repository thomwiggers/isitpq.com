// Report what a pull request changes in the registry, as Markdown.
//
//   node scripts/pr-report.ts --base origin/main                 # this checkout
//   node scripts/pr-report.ts --repo ../pr --base <sha> --out report.md --check-links
//
// --repo is the checkout to report on (default: .). Schemas and code come from the
// directory this script runs in, so CI can judge a PR with the base branch's code.
// Exits 1 when the PR's data does not validate.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import type { EntryData } from "../src/lib/model.ts";
import {
  addedSourceUrls,
  isDataFile,
  renderReport,
  type ChangedFile,
  type EntryChange,
  type LinkResult,
} from "../src/lib/prreport.ts";
import { loadAll, loadEntry, SCHEMA_DIR, ValidationError } from "../src/lib/registry.ts";

const { values: args } = parseArgs({
  options: {
    repo: { type: "string", default: "." },
    base: { type: "string" },
    out: { type: "string" },
    "check-links": { type: "boolean", default: false },
    "skip-file-warning": { type: "boolean", default: false },
  },
});
if (!args.base) {
  console.error(
    "usage: pr-report.ts --base <git ref> [--repo <dir>] [--out <file>] [--check-links]",
  );
  process.exit(2);
}
const repo = path.resolve(args.repo!);
const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });

// Files changed between the merge base and HEAD.
const files: ChangedFile[] = git("diff", "--name-status", "--no-renames", `${args.base}...HEAD`)
  .split("\n")
  .filter(Boolean)
  .map((line) => {
    const [status, p] = line.split("\t");
    return { status: status[0] as ChangedFile["status"], path: p };
  });

// Validate the PR's data with this checkout's schemas.
let errors: string[] = [];
let entryCount = 0;
try {
  entryCount = loadAll(path.join(repo, "data", "entries"), SCHEMA_DIR).size;
} catch (e) {
  if (!(e instanceof ValidationError)) throw e;
  // Show paths relative to the reported checkout.
  const prefix = path.relative(process.cwd(), repo);
  errors = e.problems.map((p) =>
    prefix && p.startsWith(`${prefix}/`) ? p.slice(prefix.length + 1) : p,
  );
}

// Load one side of a changed entry; an invalid file yields undefined (its errors are listed).
const tmp = mkdtempSync(path.join(process.env.TMPDIR ?? tmpdir(), "pr-report-"));
function loadAt(rev: "base" | "head", file: string): EntryData | undefined {
  try {
    const target = path.join(tmp, rev, path.basename(file));
    const content =
      rev === "base" ? git("show", `${args.base}:${file}`) : git("show", `HEAD:${file}`);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
    return loadEntry(target, SCHEMA_DIR).data;
  } catch {
    return undefined;
  }
}

const changes: EntryChange[] = files
  .filter((f) => isDataFile(f.path))
  .map((f): EntryChange => {
    const slug = path.basename(f.path, ".yaml");
    if (f.status === "A") return { slug, kind: "added", after: loadAt("head", f.path) };
    if (f.status === "D") return { slug, kind: "removed", before: loadAt("base", f.path) };
    return { slug, kind: "changed", before: loadAt("base", f.path), after: loadAt("head", f.path) };
  })
  // Entries that fail validation appear under the errors instead.
  .filter((c) => (c.kind === "removed" ? true : c.after !== undefined));

async function checkLink(url: string): Promise<LinkResult> {
  const attempt = async (method: string) =>
    fetch(url, { method, redirect: "follow", signal: AbortSignal.timeout(15_000) });
  try {
    let res = await attempt("HEAD");
    if (res.status === 405 || res.status === 403) res = await attempt("GET");
    return { url, ok: res.ok, detail: `HTTP ${res.status}` };
  } catch (e) {
    return { url, ok: false, detail: (e as Error).message };
  }
}

const links = args["check-links"]
  ? await Promise.all(addedSourceUrls(changes).map(checkLink))
  : undefined;

const report = renderReport({
  files,
  errors,
  entryCount,
  changes,
  links,
  skipFileWarning: args["skip-file-warning"],
});
if (args.out) writeFileSync(args.out, report + "\n");
else console.log(report);
process.exit(errors.length ? 1 : 0);
