/** Summarize what a pull request changes in the registry, as Markdown for a PR comment. */

import type { Aspect, Component, EntryData } from "./model.ts";
import { ASPECT_LABELS, MECHANISMS, aspectAnswer, headline, type Answer } from "./verdict.ts";

export const MARKER = "<!-- isitpq-pr-report -->";
const DATA_PREFIX = "data/entries/";

export interface ChangedFile {
  status: "A" | "M" | "D" | "R";
  path: string;
}

export interface EntryChange {
  slug: string;
  kind: "added" | "removed" | "changed";
  before?: EntryData;
  after?: EntryData;
}

export interface LinkResult {
  url: string;
  ok: boolean;
  detail: string;
}

export interface ReportInput {
  files: ChangedFile[];
  /** Validation errors of the PR's data, empty when valid. */
  errors: string[];
  entryCount: number;
  changes: EntryChange[];
  links?: LinkResult[];
  /** Leave out the warning about non-data files (CI adds its own, from the GitHub API). */
  skipFileWarning?: boolean;
}

export const isDataFile = (p: string) => p.startsWith(DATA_PREFIX) && p.endsWith(".yaml");

type AspectKey = string; // "<component id>/<aspect type>"

function aspects(d?: EntryData): Map<AspectKey, { c: Component; a: Aspect }> {
  const m = new Map<AspectKey, { c: Component; a: Aspect }>();
  for (const c of d?.components ?? [])
    for (const a of c.aspects) m.set(`${c.id}/${a.type}`, { c, a });
  return m;
}

const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
const sourceUrls = (a?: Aspect) => new Set((a?.sources ?? []).map((s) => s.url));

function fmtAnswer(a: Aspect): string {
  const ans: Answer = aspectAnswer(a);
  const since = a.since ? ` since ${a.since}` : a.since_date ? ` since ${a.since_date}` : "";
  const how = a.mechanism ? ` (${MECHANISMS[a.mechanism].label.toLowerCase()})` : "";
  return `${ans.icon} ${ans.label}${how}${since}`;
}

const code = (xs?: string[]) => (xs?.length ? xs.map((x) => `\`${x}\``).join(", ") : "–");
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Field-level differences of one aspect, for the "Changes" column. */
function aspectDiff(b: Aspect, a: Aspect): string[] {
  const out: string[] = [];
  const fields: (keyof Aspect)[] = [
    "status",
    "default",
    "mechanism",
    "since",
    "since_date",
    "opt_in_since",
    "conditions",
  ];
  for (const f of fields) {
    if (!same(b[f], a[f])) out.push(`${f}: ${b[f] ?? "–"} → ${a[f] ?? "–"}`);
  }
  if (!same(b.algorithms, a.algorithms))
    out.push(`algorithms: ${code(b.algorithms)} → ${code(a.algorithms)}`);
  if (!same(b.via, a.via)) {
    out.push(`via: ${JSON.stringify(b.via ?? null)} → ${JSON.stringify(a.via ?? null)}`);
  }
  if (!same(b.standards, a.standards)) {
    out.push(`standards: ${code(b.standards)} → ${code(a.standards)}`);
  }
  if (!same(b.notes, a.notes)) out.push("notes changed");
  if (!same(b.history, a.history)) out.push("history changed");
  const bs = sourceUrls(b);
  const as = sourceUrls(a);
  const added = [...as].filter((u) => !bs.has(u)).length;
  const removed = [...bs].filter((u) => !as.has(u)).length;
  if (added || removed) out.push(`sources: +${added} −${removed}`);
  return out;
}

/** Fields whose change alters what the page claims. */
const CLAIM_FIELDS: (keyof Aspect)[] = [
  "status",
  "default",
  "mechanism",
  "since",
  "since_date",
  "opt_in_since",
  "algorithms",
];

export function warnings(input: ReportInput): string[] {
  const w: string[] = [];
  const other = input.files.filter((f) => !isDataFile(f.path));
  if (other.length && !input.skipFileWarning) {
    w.push(
      `This PR changes ${other.length} file(s) outside \`${DATA_PREFIX}\`. A maintainer must review them separately:\n` +
        other.map((f) => `  - \`${f.path}\` (${f.status})`).join("\n"),
    );
  }
  for (const ch of input.changes) {
    if (ch.kind !== "changed" || !ch.before || !ch.after) continue;
    if (ch.before.last_verified === ch.after.last_verified) {
      w.push(`\`${ch.slug}\`: \`last_verified\` is unchanged.`);
    }
    const before = aspects(ch.before);
    for (const [key, { a }] of aspects(ch.after)) {
      const b = before.get(key)?.a;
      if (!b) continue;
      const claimChanged = CLAIM_FIELDS.some((f) => !same(b[f], a[f]));
      const newSource = [...sourceUrls(a)].some((u) => !sourceUrls(b).has(u));
      if (claimChanged && !newSource) {
        w.push(
          `\`${ch.slug}\` ${key}: the claim changed but no source was added. Check that an existing source supports it.`,
        );
      }
    }
  }
  for (const l of input.links ?? []) {
    if (!l.ok) w.push(`Source link could not be confirmed: ${l.url} (${l.detail})`);
  }
  return w;
}

function aspectTable(d: EntryData): string {
  const rows = [...aspects(d).values()].map(
    ({ c, a }) =>
      `| ${cell(c.name)} | ${ASPECT_LABELS[a.type]} | ${fmtAnswer(a)} | ${code(a.algorithms)} | ${a.sources?.length ?? 0} |`,
  );
  return [
    "| Component | Aspect | Answer | Algorithms | Sources |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

function changeTable(b: EntryData, a: EntryData): string {
  const before = aspects(b);
  const after = aspects(a);
  const rows: string[] = [];
  for (const [key, { c, a: aa }] of after) {
    const bb = before.get(key)?.a;
    if (!bb) {
      rows.push(`| ${cell(c.name)} | ${ASPECT_LABELS[aa.type]} | – | ${fmtAnswer(aa)} | added |`);
    } else {
      const diff = aspectDiff(bb, aa);
      if (diff.length) {
        rows.push(
          `| ${cell(c.name)} | ${ASPECT_LABELS[aa.type]} | ${fmtAnswer(bb)} | ${fmtAnswer(aa)} | ${cell(diff.join("; "))} |`,
        );
      }
    }
  }
  for (const [key, { c, a: bb }] of before) {
    if (!after.has(key))
      rows.push(`| ${cell(c.name)} | ${ASPECT_LABELS[bb.type]} | ${fmtAnswer(bb)} | – | removed |`);
  }
  if (!rows.length) return "No changes to any answer.";
  return [
    "| Component | Aspect | Before | After | Changes |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

function topLevelDiff(b: EntryData, a: EntryData): string[] {
  const fields: (keyof EntryData)[] = [
    "name",
    "kind",
    "vendor",
    "homepage",
    "aliases",
    "depends_on",
    "part_of",
    "end_of_life",
    "summary",
    "warning",
    "last_verified",
  ];
  return fields
    .filter((f) => !same(b[f], a[f]))
    .map((f) =>
      f === "summary" || f === "warning"
        ? `${f} changed`
        : `${f}: ${JSON.stringify(b[f] ?? null)} → ${JSON.stringify(a[f] ?? null)}`,
    );
}

function newSources(ch: EntryChange): string[] {
  const before = new Set(
    (ch.before?.components ?? []).flatMap((c) => c.aspects.flatMap((a) => [...sourceUrls(a)])),
  );
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of ch.after?.components ?? []) {
    for (const a of c.aspects) {
      for (const s of a.sources ?? []) {
        if (!before.has(s.url) && !seen.has(s.url)) {
          seen.add(s.url);
          out.push(`- [${s.title ?? s.url}](${s.url})`);
        }
      }
    }
  }
  return out;
}

export function renderReport(input: ReportInput): string {
  const out: string[] = [MARKER, "## Registry report", ""];
  out.push(
    input.errors.length
      ? `❌ **${input.errors.length} validation error(s).** Fix these before review:\n\n\`\`\`\n${input.errors.join("\n")}\n\`\`\``
      : `✅ All ${input.entryCount} entries are valid.`,
  );

  const w = warnings(input);
  if (w.length) out.push("", "### ⚠️ Warnings", "", ...w.map((x) => `- ${x}`));

  const added = input.changes.filter((c) => c.kind === "added");
  const changed = input.changes.filter((c) => c.kind === "changed");
  const removed = input.changes.filter((c) => c.kind === "removed");
  out.push(
    "",
    `**Entries:** ${added.length} added, ${changed.length} changed, ${removed.length} removed.`,
  );

  for (const ch of added) {
    const d = ch.after!;
    out.push(
      "",
      `### ➕ ${d.name} (\`${ch.slug}\`)`,
      "",
      `**${headline(d)}** · ${d.kind}`,
      "",
      aspectTable(d),
    );
    const src = newSources(ch);
    if (src.length)
      out.push("", "<details><summary>Sources to check</summary>", "", ...src, "", "</details>");
  }
  for (const ch of changed) {
    const a = ch.after!;
    const b = ch.before;
    if (!b) {
      out.push(
        "",
        `### ✏️ ${a.name} (\`${ch.slug}\`)`,
        "",
        "The previous version does not validate against the current schema, so this shows the whole entry.",
        "",
        `**${headline(a)}** · ${a.kind}`,
        "",
        aspectTable(a),
      );
      continue;
    }
    const hb = headline(b);
    const ha = headline(a);
    out.push(
      "",
      `### ✏️ ${a.name} (\`${ch.slug}\`)`,
      "",
      hb === ha ? `**${ha}** (unchanged)` : `**${hb}** → **${ha}**`,
    );
    const top = topLevelDiff(b, a);
    if (top.length) out.push("", ...top.map((t) => `- ${t}`));
    out.push("", changeTable(b, a));
    const src = newSources(ch);
    if (src.length)
      out.push(
        "",
        "<details><summary>New sources to check</summary>",
        "",
        ...src,
        "",
        "</details>",
      );
  }
  for (const ch of removed) {
    out.push("", `### ➖ ${ch.before?.name ?? ch.slug} (\`${ch.slug}\`) removed`);
  }
  if (input.links?.length) {
    const bad = input.links.filter((l) => !l.ok).length;
    out.push(
      "",
      `Checked ${input.links.length} new source link(s): ${bad ? `${bad} could not be confirmed` : "all reachable"}.`,
    );
  }
  out.push(
    "",
    '<sub>Reviewers: open each new source and check that it supports its claim as written. See CONTRIBUTING.md, "Review".</sub>',
  );
  return out.join("\n");
}

/** Every source URL that the PR adds, across entries. */
export function addedSourceUrls(changes: EntryChange[]): string[] {
  const urls = new Set<string>();
  for (const ch of changes) {
    const before = new Set(
      (ch.before?.components ?? []).flatMap((c) => c.aspects.flatMap((a) => [...sourceUrls(a)])),
    );
    for (const c of ch.after?.components ?? []) {
      for (const a of c.aspects) for (const u of sourceUrls(a)) if (!before.has(u)) urls.add(u);
    }
  }
  return [...urls];
}
