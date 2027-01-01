# TW Framework — Guide: Deploying to Vercel

This guide covers one thing completely: putting a TW app on Vercel — setup, config, environment variables, and what runs where.

---

## What Vercel Serves

With static pages only, the Vercel adapter serves the **static build output** (`.tw/`) on Vercel's CDN: static pages, pre-rendered island shells, assets and chunks. When the build has SSR-per-request pages, `.twm` API routes or middleware, `tw adapter vercel` writes a serverless config instead and the full TW server runs as a Vercel function.

---

## Setup

```bash
tw adapter vercel
```

Writes `vercel.json` from `.tw/build-summary.json` — the file `tw build`
writes. Run `tw build` first.

Static pages only:

```json
{
  "buildCommand": "npx tw build",
  "installCommand": "npm install",
  "outputDirectory": ".tw",
  "framework": null
}
```

SSR pages, `.twm` API routes or middleware — a serverless function and a
rewrite of every route to it, plus `api/tw-server.ts`:

```json
{
  "buildCommand": "npx tw build",
  "installCommand": "npm install",
  "functions": { "api/tw-server.ts": { "memory": 512 } },
  "rewrites": [{ "source": "/(.*)", "destination": "/api/tw-server" }]
}
```

Commit it. Then either:

- **Git integration (recommended)** — push the repo to GitHub/GitLab/Bitbucket, click "Add New Project" on Vercel, import the repo. Vercel reads `vercel.json` and builds on every push.
- **CLI** — `npx vercel deploy --prod`

## Static or Serverless

`tw adapter vercel` picks one of two configs from `.tw/build-summary.json`
(what `tw build` wrote) — it never guesses:

| Build summary | `vercel.json` | Also written |
|---------------|---------------|--------------|
| static pages only | `outputDirectory: ".tw"` | — |
| `ssrPages > 0`, `apiRoutes > 0` or `middleware: true` | `functions` + a rewrite of every route to `/api/tw-server` | `api/tw-server.ts` |

`api/tw-server.ts` imports `TWServer` from `tw-framework/server` and hands each
request to `server.handleRequest(request)`, so SSR pages, `.twm` API routes and
middleware run as one Vercel function.

Without a summary (you ran `tw adapter vercel` before `tw build`) the static
config is written and an SSR/API app would answer 404 — the adapter prints a
warning when that happens.

What the serverless path does **not** give you, from the code:

- The caches are in-process (see [cache-internals.md](./cache-internals.md)),
  so they do not persist between function invocations — every cold start is a
  miss.
- `render signalStream` needs a long-lived connection. Whether Vercel keeps an
  SSE stream open is **not verified here** — treat signal streaming as
  unsupported on Vercel and use a long-running host for it.
- `signals.transport: "ws"` needs a WebSocket server, which a Vercel function
  does not provide.
- Every request pays the function start-up, including middleware and API
  routes.

---

## Local Preview

```bash
npx vercel dev        # runs the Vercel build pipeline locally
```

## Environment Variables

Set in the Vercel dashboard (Project → Settings → Environment Variables) per environment (Production / Preview / Development). Values never appear in the built static output — they exist only for the build step.

## Domains and HTTPS

Project → Settings → Domains → add yours. TLS is automatic, including renewals. Vercel issues the certificate and serves HTTPS at the edge.

## Caching

Hashed assets (`/assets/*.css`, `/js/*.js`) are fingerprinted — Vercel's CDN serves them with long-lived caching. HTML is served fresh. The adapter's config keeps this working with zero tuning.

## Deploy Checklist

```
□ tw build passes locally with zero errors
□ tw test passes
□ vercel.json committed at the repo root
□ No .twm APIs on the deployed paths (or move to a container platform)
□ Environment variables set for the build
```

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| Build fails with "tw: command not found" | ensure `tw-framework` is in `dependencies`, the install command runs `bun install` |
| 404 on all pages | check the build log — did `tw build` emit `.tw/`? |
| Old version live | check that the latest commit built; deployments are immutable per-URL |
| Assets 404 after deploy | make sure `public/` files are committed — the build copies them into the output |

## Related

- [Deployment Adapters](./deployment-adapters.md)
- [Choosing a Platform](./guide-deployment-choose.md)
- [Netlify](./guide-netlify.md) — the same workflow on Netlify
