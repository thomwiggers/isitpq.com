# AGENTS.md

isitpq.com is a static registry of post-quantum cryptography support in software and
services. The product is the data: every claim on the site must be correct and sourced.

## Layout

- `data/entries/<slug>.yaml`: one entry per product. The file name is the URL
  (`github.com.yaml` → `/github.com/`).
- `schemas/entry.v<N>.schema.json`: the data format, one file per version.
- `src/lib/registry.ts`: loads, validates and migrates entries. `migrations.ts` upgrades
  older format versions; `verdict.ts` turns statuses into answers.
- `src/pages/`, `src/components/`: the Astro site. `astro.config.mjs` writes
  `dist/_redirects` for aliases.
- `tools/pqprobe/`: Go CLI that probes TLS and SSH endpoints for PQ support.
- `CONTRIBUTING.md`: the data model and contribution rules. Read it before editing data.

## Commands

Enter the dev shell first: `nix-shell` (or direnv). It provides Node 22 and Go.

```sh
npm run validate   # check data/entries/ only; fast
npm test           # vitest
npm run lint       # prettier --check; fix with npm run format
npm run check      # astro check: type-checks .ts and .astro files
npm run build      # Astro build into dist/
cd tools/pqprobe && go vet ./... && go test ./...
```

Run validate, test, lint, check and build before every commit that touches `src/`, `schemas/`
or `data/`. Run the Go checks for changes in `tools/pqprobe/`.

## Data rules

To add or update an entry, follow `.claude/skills/adding-registry-entries/SKILL.md`: it
lists what to check per entry point and how to fill in each field. Write PR descriptions
as in `CONTRIBUTING.md`, "Pull request description".

- **Sources.** Cite primary sources: release notes, changelogs, vendor documentation,
  standards. Never fill in a version, date or algorithm from memory or from a search
  summary. If a source does not confirm a claim, use `status: unknown` or leave the field
  out, and say what is unconfirmed in your reply, not in the entry.
- **Terms.** Aspects are `confidentiality` (key exchange, KEMs, public-key encryption) and
  `authentication` (certificates, host and user keys, signatures, signed tokens).
- **What counts as PQ.** Post-quantum and hybrid algorithms count. Symmetric cryptography
  (AES-128 and up, ChaCha20, SHA-2, SHA-3, HMAC) counts as quantum-safe. Classical
  public-key cryptography does not.
- **Services.** Model each separately deployed endpoint or mechanism as a component (for
  GitHub: website, API, git over HTTPS and SSH, Apps, OIDC tokens, webhooks, commit
  signatures). Look up how the service uses public-key authentication beyond TLS: signed
  tokens (JWT), app keys, SSH keys, signatures.
- **Distributions.** Record what each release ships today, from the package archive, not
  what it launched with. Check distro patches and build options against upstream defaults.
- **Versions.** `since` is the first version in which the status holds; for
  `default: true` it is the first version where PQ is on by default. Quote versions
  (`"3.5.0"`). Earlier steps go in `history`, oldest first.
- **Notes.** Only significant details: caveats, limits, deprecations, what users must
  change. No test commands, no mention of pqprobe or how something was checked, no
  restating the status, `since` or `algorithms`.
- **`last_verified`.** Set it to today's date on every entry you checked against its
  sources.

## Schema changes

Released schema versions are frozen. To change the format, add
`schemas/entry.v<N+1>.schema.json`, register a migration in `src/lib/migrations.ts`, bump
`LATEST`, and update `src/lib/model.ts`. Existing entries must keep validating without
edits. Adding an optional field or an enum value can stay within the current version.

## pqprobe

A probe sees only what a server shows an anonymous client; check documentation for API
authentication and accepted SSH user keys. A TLS-intercepting proxy replaces the
server's certificate and key exchange: check the printed certificate issuer before
trusting a TLS result.

## Writing

Applies to everything a person reads: entry summaries, notes, conditions, history events,
site text, docs, PR descriptions and commit messages. Readers are people deciding whether
they are protected, not cryptographers or distro maintainers.

- **Short and to the point.** One idea per sentence. Lead with the answer, then the
  condition. Cut anything the fields already say.
- **Active voice, plain verbs.** "Ubuntu builds GnuTLS without leancrypto", not "GnuTLS is
  built without leancrypto support". Use verbs like use, ship, offer, support, sign, need,
  enable, replace. Not "leverages", "provides support for", "is utilized".
- **No jargon.** Say what it means for the reader. "The versions you get today with all
  updates installed", not "the versions in the update pockets". Name an algorithm or
  option only where a reader needs it to act or check, and put it in backticks.
- **One term per concept.** Confidentiality and authentication. "Post-quantum" for
  algorithms and support; "quantum-safe" only for the rule that symmetric cryptography
  counts. Not "PQC-ready" or "quantum-resistant". Write "post-quantum" in prose; "PQ" only
  in tables, badges and code.
- **No hedging or filler.** No "arguably", "essentially", "it seems", "note that",
  "clearly". If a claim is uncertain, the status is `unknown`; don't soften the prose.
- **No em-dashes, no semicolon chains.** Split into sentences.
- **US English.** Dates as YYYY-MM-DD.
- **Commit messages** say what changed and why, in the same style. PR descriptions follow
  `CONTRIBUTING.md`.
