# Error format

Errors are JSON: `{ "error": { "code": "order_not_found", "message": "Order 42 not found" } }`.
Use 4xx for client mistakes, 5xx only for real server failures.
