/** Turn aspect statuses into the short answers shown on the site. */

import type { Aspect, AspectType, Component, EntryData, Mechanism } from "./model.ts";

export const ASPECT_LABELS: Record<AspectType, string> = {
  confidentiality: "Confidentiality",
  authentication: "Authentication",
};
export const MECHANISMS: Record<Mechanism, { label: string; caveat: string }> = {
  "pre-shared-key": {
    label: "Pre-shared key",
    caveat:
      "The post-quantum protection comes from a symmetric key that both sides set up in advance. " +
      "An attacker who later steals that key can decrypt recorded traffic once they can break " +
      "the classical key exchange, unless the key is replaced often and old keys are erased. " +
      "Everyone who holds the key can pose as any other holder. " +
      "Someone must hand out and replace the keys, by hand or with a separate tool.",
  },
};

export const ASPECT_ORDER = Object.keys(ASPECT_LABELS) as AspectType[];

export interface Answer {
  /** CSS class and machine-readable value. */
  key: string;
  /** Short text shown in badges. */
  label: string;
  /** Shown next to the label so the answer does not rely on color. */
  icon: string;
  /** Higher is better. */
  rank: number;
}

export const YES: Answer = { key: "yes", label: "Yes", icon: "✔", rank: 5 };
export const OPT_IN: Answer = { key: "opt-in", label: "Opt-in", icon: "◐", rank: 4 };
export const PARTIAL: Answer = { key: "partial", label: "Partial", icon: "◐", rank: 3 };
export const PLANNED: Answer = { key: "planned", label: "Planned", icon: "◷", rank: 2 };
export const NO: Answer = { key: "no", label: "No", icon: "✘", rank: 1 };
export const UNKNOWN: Answer = { key: "unknown", label: "Unknown", icon: "?", rank: 0 };
export const NOT_APPLICABLE: Answer = { key: "n-a", label: "N/A", icon: "–", rank: -1 };

export function aspectAnswer(aspect: Aspect): Answer {
  switch (aspect.status) {
    case "supported":
      return aspect.default ? YES : OPT_IN;
    case "partial":
      return PARTIAL;
    case "planned":
      return PLANNED;
    case "none":
      return NO;
    case "unknown":
      return UNKNOWN;
    case "not-applicable":
      return NOT_APPLICABLE;
  }
}

/**
 * Combine answers for one aspect across components, or for several aspects.
 *
 * All "Yes" gives "Yes", all "Opt-in" gives "Opt-in". A positive answer mixed with
 * anything weaker gives "Partial". Otherwise the best remaining answer wins.
 */
export function combine(answers: Answer[]): Answer {
  const relevant = answers.filter((a) => a !== NOT_APPLICABLE);
  if (!relevant.length) return NOT_APPLICABLE;
  const known = relevant.filter((a) => a !== UNKNOWN);
  if (!known.length) return UNKNOWN;
  if (relevant.every((a) => a === YES)) return YES;
  if (relevant.every((a) => a === OPT_IN)) return OPT_IN;
  if (known.some((a) => a === YES || a === OPT_IN || a === PARTIAL)) return PARTIAL;
  return known.reduce((best, a) => (a.rank > best.rank ? a : best));
}

/** The components the headline and badges use: those marked `primary`, or else all. */
export function headlineComponents(entry: EntryData): Component[] {
  const primary = entry.components.filter((c) => c.primary);
  return primary.length ? primary : entry.components;
}

/** Components shown on the page but left out of the headline. */
export function otherComponents(entry: EntryData): Component[] {
  const used = headlineComponents(entry);
  return entry.components.filter((c) => !used.includes(c));
}

/** Per aspect type, the combined answer over the headline components, in display order. */
export function aspectSummary(entry: EntryData): Map<AspectType, Answer> {
  const byType = new Map<AspectType, Answer[]>();
  for (const c of headlineComponents(entry)) {
    for (const a of c.aspects) {
      byType.set(a.type, [...(byType.get(a.type) ?? []), aspectAnswer(a)]);
    }
  }
  return new Map(
    ASPECT_ORDER.filter((t) => byType.has(t)).map((t) => [t, combine(byType.get(t)!)]),
  );
}

/** True when the entry's end-of-life date has passed (judged at build time). */
export function isEndOfLife(entry: EntryData, today = new Date()): boolean {
  return !!entry.end_of_life && entry.end_of_life.date <= today.toISOString().slice(0, 10);
}

/** A stub entry has no components yet: a placeholder that asks for contributions. */
export const isStub = (entry: EntryData) => entry.components.length === 0;

export function overall(entry: EntryData): Answer {
  if (isStub(entry)) return UNKNOWN;
  return combine([...aspectSummary(entry).values()]);
}

/** The sentence answering "is it post-quantum?". */
export function headline(entry: EntryData): string {
  if (isStub(entry)) return "Not researched yet";
  const summary = aspectSummary(entry);
  const answer = combine([...summary.values()]);
  if (answer === YES) return "Yes";
  const yes = [...summary]
    .filter(([, a]) => a === YES)
    .map(([t]) => ASPECT_LABELS[t].toLowerCase());
  if (yes.length) return `Yes, for ${yes.join(" and ")}`;
  const text: Record<string, string> = {
    "opt-in": "Only if enabled",
    partial: "Partially",
    planned: "Not yet",
    no: "No",
    unknown: "Unknown",
    "n-a": "Not applicable",
  };
  return text[answer.key];
}

/** The version from which an aspect holds, if exactly one headline component defines it. */
export function summarySince(entry: EntryData, type: AspectType): string | undefined {
  const found = headlineComponents(entry)
    .flatMap((c) => c.aspects)
    .filter((a) => a.type === type);
  return found.length === 1 ? (found[0].since ?? found[0].since_date) : undefined;
}

export interface VersionMilestone {
  /** Component name, when the entry has more than one component. */
  component?: string;
  aspect: AspectType;
  answer: Answer;
  /** A product version such as "9.0", if known. */
  version?: string;
  /** A date such as "2025-09-17", if known. */
  date?: string;
  /** The first version with opt-in support, before the one in `version`. */
  optInVersion?: string;
  /** Markdown, e.g. that both ends need this version. */
  conditions?: string;
}

/** Every headline aspect that records when its current status started, in display order. */
export function milestones(entry: EntryData): VersionMilestone[] {
  const components = headlineComponents(entry);
  const multi = components.length > 1;
  return ASPECT_ORDER.flatMap((type) =>
    components.flatMap((c) =>
      c.aspects
        .filter((a) => a.type === type && (a.since || a.since_date))
        .map((a) => ({
          component: multi ? c.name : undefined,
          aspect: type,
          answer: aspectAnswer(a),
          version: a.since,
          date: a.since_date,
          optInVersion: a.opt_in_since,
          conditions: a.conditions,
        })),
    ),
  );
}

/** What the version checker says about one version of the product. */
export function answerForVersion(
  version: string,
  row: { since: string; optInSince?: string; answer: Answer },
): Answer {
  if (compareVersions(version, row.since) >= 0) return row.answer;
  if (row.optInSince && compareVersions(version, row.optInSince) >= 0) return OPT_IN;
  return NO;
}

/**
 * Compare version strings such as "9.0", "10.6p2", "0.23.27" or "go1.24".
 * Numeric runs compare as numbers, letter runs as text.
 */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.replace(/^[^0-9]*/, "").match(/\d+|[a-z]+/gi) ?? [];
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    // A missing numeric part counts as 0 ("3.5" equals "3.5.0"); a missing part before
    // letters sorts first ("10.6" precedes "10.6p2").
    if (pa[i] === undefined) pa[i] = /^\d+$/.test(pb[i]) ? "0" : "";
    if (pb[i] === undefined) pb[i] = /^\d+$/.test(pa[i]) ? "0" : "";
    if (pa[i] === "") return -1;
    if (pb[i] === "") return 1;
    const na = /^\d+$/.test(pa[i]);
    const nb = /^\d+$/.test(pb[i]);
    if (na && nb) {
      const d = Number(pa[i]) - Number(pb[i]);
      if (d) return Math.sign(d);
    } else if (pa[i] !== pb[i]) {
      // A number sorts after letters: "10.6" + "p2" is a patch release of 10.6.
      if (na !== nb) return na ? 1 : -1;
      return pa[i] < pb[i] ? -1 : 1;
    }
  }
  return 0;
}
