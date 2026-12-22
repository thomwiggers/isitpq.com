# Contributing to isitpq.com

Every page on the site comes from one YAML file in `data/entries/`. The file name is the
URL: `data/entries/openssl.yaml` becomes <https://isitpq.com/openssl/>.

The registry is only useful if readers can trust it. Every claim needs a source that a
reviewer can open and check. Pull requests without sources are not merged.

Ways to contribute:

- **Fix or extend an entry:** "Edit this entry" on any page opens the file on GitHub.
- **Add a product:** "Add a product" on the home page opens a pre-filled template.
- **Report a problem without editing:** "Report a problem" opens an issue. Include a source.

## Sources

### What needs a source

Every claim in an entry, not only "Yes" answers:

- every `status` except `unknown` and `not-applicable` (the schema enforces this);
- `default`, `since`, `since_date` and `algorithms`;
- every `history` event;
- every factual statement in `notes` and `conditions`.

One source may back several claims. Each claim must be backed by at least one source
listed on its aspect.

### What counts as a source

Use, in this order:

1. The vendor's own release notes, changelog, documentation, security white paper or
   protocol specification. For products with their own protocols (messengers, password
   managers, VPNs), the cryptography specification is the main source.
2. Machine-readable documents the service publishes: OIDC discovery documents, JWKS.
3. A measurement of a live endpoint (see below).
4. Standards and the source code, for defaults that the documentation does not state.
   Link to a tag or commit, not to a branch.

Not sources: your memory, AI answers, search-result snippets, news articles, Wikipedia
and blog aggregators. Use them to find a primary source, then cite that.

Link to the most specific page: the release notes of one version, not the release
index. If the vendor is likely to change or remove the page, add a
[Wayback Machine](https://web.archive.org/) snapshot as a second source.

A page that says "will", "planned" or gives a future date supports `planned`, or a
history event that says "scheduled". It does not support `supported`.

### Measurements

[`tools/pqprobe`](tools/pqprobe/) measures TLS and SSH endpoints. A measurement is a
source for what the endpoint did on that day:

```yaml
sources:
  - title: Measured 2026-12-03
    url: https://api.example.com
```

Source URLs must be `https`. For an SSH measurement, use the host's HTTPS URL and name the
port in the title: `title: "Measured 2026-12-03: SSH on example.com port 22"`.

Put the command and its output in the pull request description. Check the certificate
issuer in the output: a proxy that intercepts TLS shows its own certificate and key
exchange, and the measurement is then worthless.

## Add or update an entry

1. Copy the template below to `data/entries/<name>.yaml`, or start from a similar entry:
   `openssh.yaml` (versioned tool), `github.com.yaml` (service), `curl.yaml` (inherits
   from a TLS library). Names are lowercase letters, digits, `.` and `-`.
2. List the product's entry points: website, API hosts, how API clients authenticate,
   SSH, sign-in, webhooks, signed tokens, apps, packages. Each one is a component. Add the
   ones you could not research with `status: unknown`.
3. Fill in each component from your sources. Set `last_verified` to today.
4. Run `npm run validate` (or let CI run it) and open a pull request with the description
   below.

Editors with the YAML language server (VS Code YAML extension, Neovim `yamlls`,
JetBrains) validate and autocomplete against the schema through the first-line comment.

```yaml
# yaml-language-server: $schema=../../schemas/entry.v1.schema.json
schema_version: 1
name: Example Server
kind:
  tool # application, browser, cloud-service, hardware, language, library,
  # operating-system, protocol, service, tool
vendor: Example Inc. # optional
homepage: https://example.org/
aliases: [example] # optional: extra URLs that redirect here
depends_on: [openssl] # optional: entries whose PQ support this one inherits
summary: >- # optional, Markdown
  One or two sentences for the top of the page.
last_verified: "2026-12-03"
components:
  - id: tls
    name: TLS
    description: optional, Markdown
    aspects:
      - type: confidentiality
        status: supported
        default: true
        since: "2.4.0" # quote versions
        since_date: "2025-06"
        algorithms: [X25519MLKEM768]
        conditions: Only on Linux builds. # optional, one line
        notes: | # optional, Markdown
          Details.
        history: # optional, oldest first
          - version: "2.3.0"
            note: Experimental support behind a flag.
        sources:
          - title: Example 2.3.0 release notes
            url: https://example.org/releases/2.3.0
          - title: Example 2.4.0 release notes
            url: https://example.org/releases/2.4.0
      - type: authentication
        status: none
        sources:
          - title: "Example docs: Certificates"
            url: https://example.org/docs/certificates
```

## What counts as post-quantum

- Post-quantum and hybrid (post-quantum plus classical) algorithms count as post-quantum:
  ML-KEM, ML-DSA, SLH-DSA, `X25519MLKEM768`, `sntrup761x25519-sha512` and so on.
- Symmetric cryptography counts as quantum-safe, including AES-128: AES, ChaCha20, SHA-2,
  SHA-3 and HMAC. A webhook signed with HMAC-SHA256 is post-quantum authentication.
- Classical public-key cryptography does not: RSA, finite-field Diffie-Hellman, ECDH,
  ECDSA, EdDSA.

## The model

An entry has one or more **components**: parts of a product that are deployed or
configured separately. A library usually has one (`tls`). A service like `github.com`
has several (`website`, `api`, `git-https`, `git-ssh`). Each component lists **aspects**:

| `type`            | Meaning                                                                                                                                                                          |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `confidentiality` | Keeping data secret: key exchange or KEMs in protocols (TLS, QUIC, SSH, ...) and public-key encryption of data (HPKE, age, OpenPGP). Protects against harvest-now-decrypt-later. |
| `authentication`  | Everything built on signatures or other public-key authentication: certificates, host and user keys, signed tokens (JWT), commit, package and firmware signatures.               |

| `status`         | Shown as     | Meaning                                                                                       |
| ---------------- | ------------ | --------------------------------------------------------------------------------------------- |
| `supported`      | Yes / Opt-in | PQ or hybrid PQ is implemented. `default: true` gives "Yes", `default: false` gives "Opt-in". |
| `partial`        | Partial      | Only some platforms, regions, builds or code paths.                                           |
| `planned`        | Planned      | Announced with a date or a release, not shipped.                                              |
| `none`           | No           | Classical cryptography only, documented or measured.                                          |
| `unknown`        | Unknown      | Not researched, or the sources do not settle it.                                              |
| `not-applicable` | N/A          | The aspect does not apply.                                                                    |

No evidence is `unknown`, not `none`. Do not write `status: yes` or `no`: YAML reads
those as booleans and validation rejects them.

A feature that is either off or post-quantum counts as post-quantum by default: encrypted
backups that use ML-KEM once turned on are `default: true`. Say in `conditions` that the
feature is opt-in. An option that only adds post-quantum protection to something that
works without it, such as a pre-shared key, is `default: false`.

Authentication is post-quantum only where the verifier requires it. A verifier that
accepts both post-quantum and classical signatures can be fooled by an attacker who forges
a classical certificate or key. So support for ML-DSA certificates or keys is
`default: false`, unless the verifier rejects classical signatures by default. Say in
`conditions` or `notes` that the verifier must require post-quantum signatures, and how,
if a source documents the setting.

`since` is the first version in which the status holds. For `default: true` it is the
first version where PQ is on by default. Record earlier steps under `history`. If users
could turn on standardized support before that, put the first such version in
`opt_in_since`.

Keep `notes` for things that matter to a reader deciding whether they are protected:
caveats, limits, deprecations, and what they must change. Leave out test commands, how
you checked, and anything the status, `since` or `algorithms` already say. How you
checked goes in the pull request.

### Optional fields for harder cases

| Field                   | Where     | Use it for                                                                                                                        |
| ----------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `warning`               | entry     | A caveat readers must see first, e.g. that chats are not end-to-end encrypted by default. Back it with a source on an aspect.     |
| `part_of: <slug>`       | entry     | Splitting a large product into entries: `aws-kms` with `part_of: aws`. The parent page lists its parts.                           |
| `platforms`             | component | When desktop, mobile and web differ: `[web, windows, macos, linux, ios, android, server, cli]`.                                   |
| `primary: true`         | component | The components the headline uses. See the end of this section.                                                                    |
| `via: {entry, version}` | aspect    | Support that comes from another entry: an OS that ships OpenSSH 10.0, Kubernetes built with Go 1.24. `version` is optional.       |
| `standards`             | aspect    | Specifications that define the mechanism: `[RFC 9370]`. Protocol entries (`kind: protocol`) use this instead of product versions. |
| `mechanism`             | aspect    | `pre-shared-key`: the protection comes only from a symmetric key set up in advance. The page explains its weaker properties.      |

`depends_on` links whole entries (curl → OpenSSL). `via` says which version of the other
entry a specific answer rests on.

### Stub entries

To put a product on the site before anyone has researched it, add a stub: `name` and
`kind` only (`homepage` optional, no `components`). The page says "Not researched yet"
and asks visitors to add what they know. Once you add components, `homepage` and
`last_verified` become required.

```yaml
# yaml-language-server: $schema=../../schemas/entry.v1.schema.json
schema_version: 1
name: Example Messenger
kind: application
```

The page headline and the badges combine all components: an aspect is "Yes" only if
every component says "Yes".

When some components decide whether readers are protected and others do not, mark the
deciding ones `primary: true`. The headline and badges then use only those, and the page
lists the others below them. A messenger's end-to-end encryption is primary, its websites
are not. TLS 1.3 is primary, the frozen TLS 1.2 is not.

## Pull request description

Reviewers check every claim against its source. Make that fast. The description has
these parts, and the [pull request template](.github/pull_request_template.md) has
them as headings:

1. **Summary.** The entries you added or changed, in one line each.
2. **Claims and evidence.** One row per claim you added or changed: component, aspect,
   the claim, the source, and the sentence from the source that supports it (or the
   measurement it rests on).

   | Component | Aspect          | Claim                              | Source                     | Evidence                                                                         |
   | --------- | --------------- | ---------------------------------- | -------------------------- | -------------------------------------------------------------------------------- |
   | `ssh`     | confidentiality | supported, default, since `"10.0"` | OpenSSH 10.0 release notes | "the hybrid post-quantum algorithm mlkem768x25519-sha256 is now used by default" |
   | `api`     | confidentiality | none                               | Measured 2026-12-03        | `pqprobe` output below                                                           |

3. **Measurements.** The exact command, the date, and the output, including the
   certificate issuer.
4. **Not confirmed.** What you looked for and did not find, which aspects you left
   `unknown`, and where documentation and measurement disagree.
5. **How you researched it.** Say if an AI tool did part of the research or writing.
   Either way, you must have opened every source yourself.

## Review

Reviewers open each source, find the quoted sentence, and check that it supports the
claim as written: the right version, default versus opt-in, shipped versus announced.
Claims that fail this are changed to what the source supports or set to `unknown`.

## Schema versions

Each file states `schema_version`. The build validates a file against the schema of the
version it declares (`schemas/entry.v<N>.schema.json`) and then upgrades it in memory to
the newest version (`src/lib/migrations.ts`). Old files keep working without edits, so a
format change never needs a pull request that touches every entry.

To change the format: add `schemas/entry.v<N+1>.schema.json` (leave the old file
unchanged), register a `v<N> → v<N+1>` function in `MIGRATIONS`, bump `LATEST`, and
update the types in `src/lib/model.ts` and the pages. Adding a value to an enum or a new
optional field is backward compatible and can stay within the current version.
