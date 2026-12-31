# TW Framework — Signal Streaming

This document covers one thing completely: Signal Streaming — the `render signalStream` mode where server-side signal updates stream to connected browsers and patch the page in place, no page reload, no manual wiring.

---



## The Model

```tw
page {
  title "Live Prices"
  render signalStream
}

state {
  price = publicSignal(150.25)
  trend = privateSignal("neutral")
  secret = serverOnlySignal(0)
}

div.live {
  h1 "Live ticker"
  h2 "Price: {price}"
  h3 "Trend: {trend}"
}
```

A route module pushes an update:

```twm
import { setSignal } from "tw";

fn post(request) {
  const value = Number(request.body?.price ?? 0);
  setSignal("price", value);
  // Per-user scope: pass the request and the update goes only to the
  // caller's session (private signals).
  setSignal("balance", 100, { request });
  return { status: 200, json: { ok: true } };
}
```

Every connected browser watching `price` receives the update and the `<h2>` re-renders — the developer wrote no event code, no DOM code, no transport code.

## Signal Kinds

| Declaration | Seeded into the page | Streamed | Notes |
|-------------|---------------------|----------|-------|
| `publicSignal(v)` | yes | to every client | broadcast; arrays and objects work as initial values |
| `privateSignal(v)` | yes | to clients that declare it | `setSignal(name, v, { request })` scopes delivery to the caller's `tw_session`; **without `{ request }` any client that sends `?s=<name>` receives it** |
| `serverOnlySignal(v)` | never | never | no markup, no seed, no manifest entry |
| `derivedSignal("expr")` | evaluated at build time | never (computed) | recomputed on the client whenever its inputs change |
| `signal(v)` / plain state | yes | no | ordinary client-side state |

## Guard — Per-Signal Access

`signalStream.guard` in `tw.config.ts` decides, per signal name, whether a
client may receive it:

```ts
export default {
  signalStream: {
    async guard(name: string, request: Request) {
      const cookie = request.headers.get("cookie") ?? "";
      return cookie.includes("tw_session=");
    },
  },
};
```

- The guard runs once per connection, for every name the client could receive
  (the names it declared, the hub's values, the page's own defaults). Its
  answer is kept for that connection.
- A denied signal is filtered out of the initial snapshot and out of later
  updates; the rest of the stream carries on. Nothing is sent to say why.
- A guard that throws denies. The answer is awaited, so an async guard that
  returns `false` really denies — a `Promise` is never read as a yes.
- With no `guard`, every signal is public — the behaviour without one.
- The decision is taken at connect time: a client that logs out keeps the
  access it had until it reconnects. Close and reopen the stream if access
  changes mid-session.
- The guard sees only the name and the request. Per-user data still needs a
  check inside it that the signal belongs to that user.
- Middleware is the other door: a `middleware.twm` rule with
  `match "/_tw/**"` runs for the stream request too and can answer 401. Use
  the guard for per-signal rules and middleware for the whole endpoint.

## What the Compiler Emits

Interpolations of streamed signals become live bindings:

```html
<h2>Price: <span data-tw-i="price" data-tw-s="price">150.25</span></h2>
```

`data-tw-s` names the signal the element is bound to. The page also carries a manifest:

```html
<script id="__TW_SIGNALS__" type="application/json">
  {"v":1,"route":"/live","signals":{"price":"public","trend":"private"}}
</script>
```

The client runtime reads the manifest, seeds state from the initial values, and opens the stream.

## The Stream Protocol

`GET /_tw/stream?s=price,trend&since=0` — a persistent HTTP response (`text/event-stream`):

```
data: {"v":1,"seq":1842,"updates":[["price",151.2]]}

data: {"v":1,"seq":1843,"updates":[["price",151.2],["trend","bullish"]]}
```

- **Batching**: updates set within the same 100ms window leave as one frame — the last write per signal wins.
- **Sequence numbers**: every frame carries `seq`; the client tracks the last applied value.
- **First frame**: a connect (`since=0`) always answers with one snapshot frame, even when the hub holds no value yet — the page's own defaults (`__tw_state`) fill the names the hub has not seen. The client sends `&route=` so the server can find that page.
- **Resume**: on disconnect the client reconnects with `&since=<lastSeq>`. If the server's history window (1000 frames) still covers the gap, the missed frames replay; otherwise the client receives one snapshot frame (`{"snapshot":{"price":151.2}}`) and continues live.
- **Permissions**: a `publicSignal` update goes to every connected client — anyone who can request `/_tw/stream?s=<name>` reads it, with no login and no cookie. A `privateSignal` update is scoped to a session only when the push carries `{ request }`; then the client's `tw_session` cookie must match the caller's. Without `{ request }` it behaves like a public one — the `?s=` list a client sends is not an authorisation check. For secrets or per-user data use `serverOnlySignal`, or `privateSignal` with `{ request }`. A `signalStream.guard` in `tw.config.ts` adds a per-signal check on top of this (see Guard below).
- **Keep-alive**: a comment frame every 25 seconds keeps proxies from idling the connection.

## Runtime API

| Function | Where | Purpose |
|----------|-------|---------|
| `setSignal(name, value)` | `.twm` route modules (`import { setSignal } from "tw"`) | queue a server-side signal update |
| `window.__tw.signalStream` | browser | `{ reconnect(), lastSeq() }` — debug/manual control |

## Page Lifecycle

1. The build pre-renders the page (like `static`) with initial values baked in — first paint needs no connection.
2. On load, the runtime opens `/_tw/stream` with the page's declared signals (and `&route=`); the first frame is a snapshot carrying the page defaults, so the page has values even before any `setSignal()`.
3. Frames apply to the signal state; bindings refresh in place.
4. SPA navigation closes the previous page's connection and opens one for the new page's manifest (or none, if the next page does not stream).

## When to Use It

| Situation | Why |
|-----------|-----|
| live dashboards, tickers, scores | data changes land without polling |
| notifications | push straight into the page |
| admin panels | shared state visible across operators |

Not the tool for form submissions or one-shot fetches — those remain plain API routes.

## Reference

- docs/render-modes.md — the full mode map
- docs/streaming.md — response streaming (`render stream`), a different feature
- docs/suspense.md — deferred content boundaries

---

## Transports — SSE, WebSocket, long-poll

Every transport carries the **same frame protocol**
(`{"v":1,"seq":N,"updates":[[name,value]]}` or `{"v":1,"seq":N,"snapshot":{...}}`),
so switching transport never touches app code.

| Transport | Endpoint | Notes |
|-----------|----------|-------|
| `sse` (default) | `/_tw/stream?s=...&since=N` | one long HTTP stream, proxy-friendly; `id:` lines give `Last-Event-ID` resume |
| `ws` | `/_tw/ws?s=...&since=N` | WebSocket; served by Bun's native WebSocket server. Client→server writes ride the same gated path as `POST /_tw/signal` |
| `long-poll` | `/_tw/poll?s=...&since=N` | answers `{"v":1,"frames":[...]}`; holds the request briefly, client re-polls immediately — for networks where streaming is blocked |

Pick one:

```ts
// tw.config.ts
export default { strategies: { signals: { transport: "ws" } } };
```

```bash
tw build --signals=long-poll
tw doctor --signals=ws        # shows availability (Bun vs the `ws` package)
```

The chosen transport is written into each streamed page's
`<script id="__TW_SIGNALS__">` manifest (`{"v":1,"transport":"ws",...}`), and
the client runtime opens that transport. All three honour `?since=`, the
`Last-Event-ID` header, session-scoped `privateSignal` delivery and the
1000-frame history window.
