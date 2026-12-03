# isitpq.com

A community registry of post-quantum cryptography support in software, services and
protocols. Each entry says whether a product protects confidentiality (key exchange,
encryption) and authentication (certificates, keys, signatures) against quantum attackers,
since which version, with sources.

- Data: one YAML file per entry in [`data/entries/`](data/entries/), validated against
  [`schemas/`](schemas/). See [CONTRIBUTING.md](CONTRIBUTING.md).
- Site: [Astro](https://astro.build/), static output, hosted on Cloudflare Pages.
- API: `/api/index.json` lists all entries; `/api/<name>.json` has the full entry.

## Layout

| Path                    | Contents                                                        |
| ----------------------- | --------------------------------------------------------------- |
| `data/entries/*.yaml`   | Registry entries. The file name is the URL.                     |
| `schemas/`              | JSON Schema per data format version. Never edit a released one. |
| `src/lib/registry.ts`   | Loads, validates and migrates entries. Used by the build.       |
| `src/lib/migrations.ts` | Upgrades older data format versions to the latest.              |
| `src/lib/verdict.ts`    | Turns statuses into the answers on the page.                    |
| `src/pages/`            | Entry pages, index, JSON API, published schemas.                |
| `tools/pqprobe/`        | CLI that tests TLS and SSH endpoints for PQ support.            |

## Development

Requires Node.js 22.23.4 or later. With Nix, `nix-shell` provides it, or run `direnv allow` once
to load it automatically.

```sh
npm install
npm run dev        # http://localhost:4321
npm run validate   # check data/entries/ only
npm test
npm run build      # into dist/
npm run format
```

## Deployment

The site is a Cloudflare Worker that serves the static build (`wrangler.jsonc`). GitHub
Actions builds and deploys it (`.github/workflows/deploy.yml`), because Cloudflare's own
Git builds cannot clone this repository: it uses SHA-256 object IDs.

- Pushes to `main` deploy production to `isitpq.com`. A daily run redeploys `main`, so
  end-of-life warnings and "possibly outdated" notices stay current without a new commit.
- Pull requests from branches in this repository get a Worker Preview at
  `pr-<number>.preview.isitpq.com`, with its URL in a PR comment. Closing the pull
  request deletes it. Pull requests from forks get no preview; `ci.yml` still checks them.

One-time setup:

1. In the Worker's settings in Cloudflare, disconnect the Git repository (Workers Builds),
   so Cloudflare stops trying to clone it.
2. Create a Cloudflare API token with the template "Edit Cloudflare Workers".
3. In GitHub, add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

Set the custom domains in the Worker's settings in the Cloudflare dashboard: `isitpq.com`
for production, and `preview.isitpq.com` for previews only. They are not in
`wrangler.jsonc`, because with routes in that file `wrangler deploy` needs account-level
permissions. The API token only needs Individual Workers Editor for `isitpq-com`.

The build writes `dist/_redirects` (301s for entry aliases such as `/chrome`).
`public/_headers` sets CORS on `/api/*` and `/schemas/*`. Test locally with
`npm run build && npx wrangler dev`.

## Pull request reports

On every pull request, `.github/workflows/pr-report.yml` validates the data and builds a
report of added, changed and removed entries, with each changed answer, new sources to
check, link checks and warnings (files outside `data/entries/`, claims changed without a
new source, `last_verified` not updated). `.github/workflows/pr-report-comment.yml` posts
it as one PR comment that later runs update. Run it locally with
`npm run pr-report -- --base origin/main`.

`.mcp.json` configures the [Astro Docs MCP server](https://docs.astro.build/en/guides/build-with-ai/)
for AI coding tools.
