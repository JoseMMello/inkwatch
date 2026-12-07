# payments-stub

Stand-in for an external payments provider (another company). Accepts `POST /charges`
and declines any amount above 100000 cents. Treat its API as read-only.
