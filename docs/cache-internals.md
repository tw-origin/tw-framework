# Cache Internals — Where the Server Cache Lives

The production server keeps its render cache **in process memory**. There is no
shared store, no disk layer, and nothing survives a restart. This page says
exactly what is kept, for how long, and what happens when it fills up.

---

## The render cache

`packages/server/tw/routing/render-pipeline.ts` holds a plain `Map`:

- `renderCache` — `Map<cacheKey, entry>` (`render-pipeline.ts:127`). The key is
  the pathname plus the vary inputs.
- A hit refreshes recency (`render-pipeline.ts:266-270`), so a hot page is not
  evicted by a cold one.
- `cacheTTL` defaults to **60 000 ms** (`render-pipeline.ts:144`), overridden by
  the page's `cache { }` block.

### Size cap and eviction

| Limit | Default | Where |
|-------|---------|-------|
| Entries | 500 (`server.pageCacheMaxEntries`) | `render-pipeline.ts:311` |
| One entry | 1 MB of HTML — larger bodies are **not cached** and a line is logged | `render-pipeline.ts:313-315` |

Eviction is **FIFO by insertion order**: while the map is full the oldest key is
deleted (`render-pipeline.ts:316-319`). A hit moves the entry to the end, so in
practice it behaves like LRU.

### Invalidation

- `revalidatePath(path)` and `revalidateTag(tag)` — exported from
  `@tw/server` (`routing/index.ts:12`), callable from a `.twm` route.
- The page's `cache { revalidate N; expire M; tags [...] }` block — see
  [cache.md](./cache.md).
- The TTL above, when neither of those runs.

There is **no `tw cache purge` command**. The cache is cleared by a restart, by
`revalidatePath`/`revalidateTag`, or by the entry expiring.

---

## The fetch cache

`createServerFetch` (`packages/compiler/tw/server-blocks/server-fetch.ts:99`)
keeps a second in-process map for `fetch()` calls made inside server blocks.

- Only `GET`/`HEAD`, `2xx`, no `Set-Cookie` response is cached
  (`server-fetch.ts:160-162`).
- `server.fetchCacheMaxBytes` (default 1 000 000) caps one response body; a
  larger body is not cached (`server-fetch.ts:101, 162`).
- Entries are keyed by URL and honour the `cache { }` spec's `revalidate` and
  `tag`, with the same FIFO eviction.

---

## The runtime key/value cache

`packages/runtime/tw/cache-manager.ts` is a separate, app-facing store:

- `MemoryCache` — a `Map` with a `maxSize` of **500** entries
  (`cache-manager.ts:56`), LRU eviction (`cache-manager.ts:82`), per-entry TTL,
  and hit/miss/eviction counters.
- It is per process too. `cacheSet` / `cacheGet` see only what this process
  wrote.

See [cache-manager.md](./cache-manager.md) for the API.

---

## Multiple workers

Every cache above is a module-level singleton, so **each worker has its own**.

**The framework does not spawn worker processes.** `server.workers: 4` (or
`server.cluster`) only turns on `Bun.serve`'s `reusePort`, so several
processes you started yourself — PM2, systemd, Docker replicas, k8s replicas —
can share the port. Start N processes yourself.

`reusePort` is **Bun-only**: the Node shim (`apps/cli/tw/node-adapter.ts`)
ignores it, so a second `tw serve` on Node gets `EADDRINUSE`.

- With several workers you get N independent
  caches: a page cached in worker A is a miss in worker B, and a
  `revalidatePath()` call only clears the worker that handled it.
- Shared caching is **not supported** in-process. To get it: run a single
  worker, use sticky sessions so a client stays on one worker, or put the data
  behind an external store you control.
- `cache.type: "redis"` in `tw.config.ts` is a separate layer — it requires
  `REDIS_URL` (`validate.ts`) and is validated at config time.

---

## Restart behaviour

A restart (deploy, `tw serve` restart, SIGTERM) drops everything: the render
cache, the fetch cache and the runtime cache. The first request after a restart
is a cold miss for every route.

---

## Related

- [cache.md](./cache.md) — `cache()`, `cached()`, `draftMode()`
- [cache-manager.md](./cache-manager.md) — the key/value cache API
- [server-data.md](./server-data.md) — server blocks and `fetch()`
