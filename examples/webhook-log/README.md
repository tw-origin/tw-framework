# Webhook Log -- A POST Receiver and a Log Viewer

The smallest honest event pipeline: POSTs append to a module log, GETs read it
back. No cache anywhere -- the log IS the fresh data.

## What it teaches

- POST receivers that store (module state, then a real store)
- GET viewers over the same state
- Why this handler must NOT be `fn cached` (request.body is impure -- TW091)

## File map

| Path | What it is |
|------|------------|
| `home/layout.tw` | nav + footer, wraps every page |
| `home/page.tw` | the overview at `/` |
| `home/log/page.tw` | the live log view at `/log` |
| `home/about/page.tw` | what the example teaches |
| `home/not-found.tw` | 404 |
| `home/api/hook/route.twm` | POST appends, GET returns the tail |
| `components/EventRow.tw` | one row of the log |
| `style/` | global, site shell, home, log |

## Run

```sh
npm run dev
```

## Exercises

1. Add a `severity` field to each event and render it as a coloured badge.
2. Add a `DELETE /api/hook` that clears the log.
3. Cap the log at 20 entries instead of 100.
4. Add a `/log/[id]` page that shows one event.
5. Filter the log by event name with a query parameter.
6. Add a second endpoint that counts events per name.
7. Put a cached read-only view alongside and have the POST return `revalidateTag` so it refreshes on write.
8. Move the log from module state to a file under `.tw/` and survive a restart.
