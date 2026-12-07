# demo-shop

A tiny, fictional online shop used to demo and test inkwatch. Nothing here runs in production;
the code is small on purpose so screenshots stay readable.

- `web/`: the storefront (React-ish front end)
- `api/`: the orders API (Node), with its database schema in `api/src/db/`
- `worker/`: background jobs (sends receipts)
- `infra/queue.yaml`: the job queue between the API and the worker
- `payments-stub/`: a stand-in for an external payments provider

`system-map.json` describes these services for the inkwatch **map** tab.
