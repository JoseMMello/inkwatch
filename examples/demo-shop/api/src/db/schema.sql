-- orders: one row per checkout
CREATE TABLE orders (
  id          TEXT PRIMARY KEY,
  total_cents INTEGER NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('pending', 'paid'))
);
