---
name: adding-registry-entries
description: Use when adding or updating an isitpq.com entry in data/entries/, or when asked whether a product, library, service or app is post-quantum and the answer should go into the registry.
---

# Adding registry entries

Field reference and source rules: `CONTRIBUTING.md`. Enter the dev shell first (`nix-shell`).

Every claim needs a source you opened yourself: each status except `unknown` and
`not-applicable`, each `since`, `default`, algorithm and history event. Keep a list of
claim → URL → supporting sentence while you research; it becomes the PR description.
No source means `unknown`.

## Steps

1. List the entry points (checklists below). Each one becomes a component.
2. For each component, find evidence for `confidentiality` and `authentication`.
3. Write `data/entries/<slug>.yaml`. Copy the closest existing entry as a starting point:
   `openssh.yaml` (versioned tool), `github.com.yaml` (service), `curl.yaml` (inherits
   from a TLS library).
4. `npm run validate && npm test && npm run lint && npm run build`, then read the built page
   in `dist/<slug>/`.
5. Write the PR description as in `CONTRIBUTING.md`, "Pull request description": a
   claims-and-evidence table with the supporting sentence for each claim, measurements
   with command and output, and what is not confirmed. Show it to the user.

## Choosing the structure

| Product | Structure |
| --- | --- |
| Large platform with many services (AWS, Google Cloud, Azure) | One entry per service with `part_of: aws`; the parent entry can stay a stub |
| Product inside another entry's platform (GitHub Container Registry) | A component of the parent, or its own entry with `part_of` if it has many components |
| Operating system or distribution | One entry per supported release (`ubuntu-26.04`, `part_of: ubuntu`); the parent has no components and shows the releases side by side. Components per subsystem (TLS library, SSH, VPN, update signing), with `via: {entry: openssh, version: "10.2p1"}` for the shipped package |
| Protocol (WireGuard, IKEv2, Noise) | `kind: protocol`; `standards: [RFC …]` instead of versions; PQ extensions with a published specification are `supported` with `default: false`. Put the extension's status (draft, unofficial) in `notes`. An academic paper alone is not a specification |
| App that differs per platform | Components with `platforms: [...]` |
| Some components decide whether readers are protected, others do not (a messenger's end-to-end encryption versus its websites; TLS 1.3 versus frozen TLS 1.2) | `primary: true` on the deciding components; the headline uses only those |
| Product with a caveat readers must see first (not end-to-end encrypted by default) | `warning` on the entry, backed by a source on the relevant aspect |
| Wanted but not researched | Stub: `name` and `kind` only |

## Services: what to check

| Component | Check | How |
| --- | --- | --- |
| Website (apex, `www`, login domain) | TLS group, certificate | `pqprobe https://example.com https://login.example.com` |
| API hosts | TLS group, certificate | `pqprobe https://api.example.com` |
| API client authentication | Bearer tokens/API keys (symmetric: fine) or signatures (JWT `RS256`/`ES256`, request signing, mTLS) | Docs: search "authentication", "JWT", "private key", "signature", "client certificate" |
| OAuth/OIDC issuer | Token signing algorithms and key types | `pqprobe` on the issuer origin reads `/.well-known/openid-configuration` and the JWKS |
| Webhooks | HMAC (quantum-safe) or Ed25519/RSA signatures | Docs: search "webhook signature", "verify" |
| SSH (Git, SFTP) | Key exchange offered, host keys | `pqprobe ssh://git@example.com` |
| SSH user keys | Accepted key types | Docs: "SSH key", "supported key types" |
| Sign-in | SAML signing, passkey algorithms | Docs; leave `unknown` if not stated |
| Commit/package/release signing | GPG, SSH, Sigstore, code signing algorithms | Docs: "signature verification", "signing" |
| Mobile/desktop apps, CLI | Usually inherit a TLS library | Docs or release notes; otherwise `unknown` |
| Enterprise, FIPS, regional editions | Often differ (FIPS can disable PQ) | Vendor announcement; add to `conditions` |

Add every component that exists. If you found nothing for it, use `status: unknown`.

## Products with their own protocols: find the crypto spec

Messengers, password managers, VPN apps, video calls, cloud KMS and backup services run
their own protocols on top of (or instead of) TLS. Probing the website says little. Find
the vendor's cryptography specification first, e.g.:

- WhatsApp: "WhatsApp Encryption Overview" technical white paper
- Signal: protocol specifications at signal.org/docs (X3DH, PQXDH, Double Ratchet, SPQR)
- iMessage, iCloud: Apple Platform Security Guide; Apple security research blog (PQ3)
- Password managers, VPNs, video calls: "security white paper", "security design",
  "encryption overview", audit reports

Search: `<product> encryption white paper`, `<product> security whitepaper pdf`,
`<product> cryptography specification`. Download a PDF and read it with `pdftotext`. Copy
quotes from that text: summaries of fetched pages change the wording.

If the apps are open source, their build configuration lists the server hostnames (for
Threema, `app/build.gradle.kts` in the Android repository). Probe those, not only the
website.

Go through the spec layer by layer. Each layer that uses public keys is a component:

| Layer | Look for |
| --- | --- |
| Client to server transport (often Noise or a custom TLS) | Key agreement, server key or certificate |
| Session setup for end-to-end encryption | X3DH vs PQXDH or another KEM, identity key signatures |
| Ongoing messaging (ratchet) | Whether PQ is mixed into the ratchet, or only into session setup |
| Group messaging | Sender keys, group key distribution |
| Calls and media | SRTP key agreement, media key distribution. For WebRTC, the DTLS version and groups in the libwebrtc version the app ships |
| Multi-device and account linking | How devices are added and signed |
| Backups | How backup keys are protected (HSM, password, RSA wrap) |
| Key verification and key transparency | Signature algorithms in the log or safety numbers |
| Metadata protection (sealed sender, anonymous credentials) | Key agreement and the signatures on sender certificates |
| Server-side enclaves (contact discovery, PIN or key recovery) | Key agreement into the enclave, attestation signatures |

Record the spec version or date. Find the client version or rollout date where each change
shipped (release notes, engineering blog); the spec alone often does not say. If the vendor
publishes no client versions, use `since_date` from the announcement and put the versions
of the open-source library that implements it (for example libsignal) in `history`. If the spec
predates a PQ announcement, the spec is outdated for that layer: use the announcement and
mark what is unconfirmed.

## Operating systems and distributions

What matters is what each release ships **today**, with all updates installed, not what it
launched with. Release notes describe launch versions and can disagree with the
archive; the archive wins.

1. **Current package versions per supported release** from the archive itself:
   - Ubuntu: Launchpad API, e.g.
     `curl -s "https://api.launchpad.net/devel/ubuntu/+archive/primary?ws.op=getPublishedSources&source_name=openssl&exact_match=true&status=Published&distro_series=https://api.launchpad.net/devel/ubuntu/<series>"`
     (take the Updates or Security pocket; series names from `https://api.launchpad.net/devel/ubuntu/series`).
   - Debian: `https://tracker.debian.org/pkg/<package>` lists the version in each suite,
     security and backports included, on one page: cite it. `qa.debian.org/madison.php`
     gives the same in one request. `https://sources.debian.org/api/src/<package>/` has the
     source but not -security versions: link code at a version it lists.
   - Fedora: `https://src.fedoraproject.org`.
2. **Distro patches and build options** that change upstream defaults. Read the packaging at
   the shipped version: `debian/patches/series`, `debian/rules` (configure flags),
   `debian/control` (build dependencies, e.g. GnuTLS has ML-KEM only with leancrypto), the
   shipped config files (`openssl.cnf`, `ssh_config`). When git.launchpad.net refuses, fetch
   the `.debian.tar.xz` via the Launchpad API (`sourceFileUrls`).
3. **System-wide crypto policy** (Fedora/RHEL crypto-policies, Ubuntu crypto-config) and
   whether a default install applies one.
4. **Subsystems, one component each:** OpenSSL, GnuTLS, NSS, OpenSSH, libssh, the Go
   toolchain, VPNs (OpenVPN, strongSwan/IPsec, WireGuard), GnuPG, package archive signatures,
   other package formats (snaps, flatpaks), Secure Boot and kernel signing, FIPS variants.
5. **Upstream defaults** from the shipped version's source when docs are silent: default
   group or key exchange lists in the source at the release tag. Mirrors (GitLab, GitHub)
   help when a project's own git web refuses bots.
6. **Archive signatures** are measurable: download `dists/<series>/InRelease` and run
   `gpg --list-packets` on its signature block (`algo 1` is RSA).
7. **Record** one entry per supported release, named for the release (`ubuntu-24.04`,
   `part_of: ubuntu`). Use `via: {entry, version}` with the upstream version the release
   ships today. Use `since` and `history` only for changes within the release, such as a
   backport in an update. Cite the archive's package page as a source. Add an entry for each
   new release when it comes out.

## Versioned software: what to check

| Question | Where |
| --- | --- |
| First version with PQ key exchange; first version where it is the default | Release notes, changelog, NEWS. Quote the sentence. |
| Default, opt-in, or build option (feature flag, provider, compile flag) | Docs on defaults; the default group/algorithm list in source |
| PQ certificates or keys (ML-DSA, SLH-DSA, hybrid SSH keys) | Release notes, API docs |
| Platform differences (desktop vs Android, crypto backends) | Release notes, platform status pages → `conditions` |
| Support comes from another library | `depends_on: [openssl]`, don't repeat its claims |

Manuals often lag the code. When the documentation and the source at the release tag
disagree on a default, the source wins: cite the file at the tag. A mirror (GitHub, GitLab)
of the project's repository is fine when the project's own git web refuses bots. Cite only
files you opened.

## Running pqprobe

```sh
cd tools/pqprobe && go run . https://example.com https://api.example.com ssh://git@example.com
```

- Check the printed **certificate issuer**. If it is not the service's public CA, a proxy
  intercepted the connection and the TLS result is wrong. Ask the user to run the command
  (`! nix-shell ../../shell.nix --run 'go run . <targets>'` from `tools/pqprobe`).
- `not-preferred`: the server accepts PQ but picks classical when offered both. Record
  `supported` with `default: false`.
- A server that accepts a PQ group does not show that the vendor's apps offer it. For the
  connection from an app to its servers, find client evidence: release notes, or the
  default groups in the app's source.
- Measurement as the only evidence: source `title: Measured YYYY-MM-DD`, `url:` the
  measured endpoint. Don't mention the tool in `notes`.
- Source URLs must be `http(s)`. For SSH, use the host's HTTPS URL and name the port in the
  title: `title: "Measured 2026-12-03: SSH on gitlab.com port 22"`, `url: https://gitlab.com`.

## Filling in the fields

| Situation | `status` | `default` |
| --- | --- | --- |
| PQ without configuration | `supported` | `true` |
| PQ needs a flag, config, PQ certificate or new key | `supported` | `false` |
| Only some platforms, regions or builds | `partial` | as it is where available |
| Dated announcement, not shipped | `planned` | – |
| Documented or measured classical | `none` | – |
| No evidence either way | `unknown` | – |
| Post-quantum only through a symmetric key set up in advance | `supported`, `mechanism: pre-shared-key` | `false` |

- Symmetric crypto (AES-128 and up, ChaCha20, SHA-2/3, HMAC) counts as quantum-safe.
  RSA, DH, ECDH, ECDSA, EdDSA do not. Hybrid PQ counts as PQ.
- A feature that is either off or PQ counts as PQ: an opt-in backup that uses PQ once on
  is `default: true`, with the opt-in in `conditions`. An option that only adds PQ to
  something that works without it (a pre-shared key, a `-pq` flag) is `default: false`.
- Authentication is PQ only where the verifier requires it. A verifier that accepts PQ and
  classical signatures can be fooled with a forged classical certificate or key. So
  accepting or presenting ML-DSA is `default: false`, unless the verifier rejects classical
  signatures by default. Say in `conditions` or `notes` that the verifier must require it,
  and how, if a source documents the setting. Never write "PQ when the peer presents an
  ML-DSA certificate".
- `since`: first version where the status holds (for `default: true`, where it became
  the default). Quote it: `"3.5.0"`. Services use `since_date`.
- `history`: earlier steps, oldest first. "Will ship on" is a scheduled date, not a release.
- `algorithms`: as the product spells them (`X25519MLKEM768`, `mlkem768x25519-sha256`).
- `notes`: caveats, limits, deprecations, what users must change. Nothing else.
- `mechanism: pre-shared-key`: the page already says that a leaked key breaks forward
  secrecy, that the key authenticates only among its holders, and that someone must hand
  out keys. Note only what is specific, such as a tool that replaces the key every few
  minutes, or one key shared by many clients.
- `sources`: required for every status except `unknown` and `not-applicable`. Link the
  most specific page (one version's release notes, not the index).
- `last_verified`: today.

## Mistakes to avoid

- Checking only the homepage. APIs, SSH, tokens and webhooks often differ.
- Judging an end-to-end encrypted product by its TLS. Read its crypto spec.
- Calling a messenger PQ because session setup is. Check the ratchet, groups, calls and backups.
- Versions or dates from memory or search snippets. Open the source.
- Recording "supports ML-KEM" as on by default.
- Calling authentication PQ because the peer has an ML-DSA certificate, while the verifier
  still accepts classical ones.
- `none` without evidence. No evidence is `unknown`.
- Unquoted versions; `status: yes` (YAML reads it as a boolean).
