CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS airtime_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  idempotency_key text NOT NULL,
  agent_id text NOT NULL,
  wallet_address text NOT NULL,
  network text NOT NULL CHECK (network = 'MTN'),
  service text NOT NULL CHECK (service = 'airtime'),
  phone text NOT NULL,
  amount_ngn integer NOT NULL CHECK (amount_ngn BETWEEN 50 AND 5000),
  asset text NOT NULL CHECK (asset = 'cNGN'),
  status text NOT NULL,
  cap_day date NOT NULL,
  expires_at timestamptz NOT NULL,
  payment_required jsonb NOT NULL,
  payment_payload jsonb,
  settlement_tx text,
  vtpass_request_id text UNIQUE,
  vtpass_transaction_id text,
  provider_status text,
  failure_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS airtime_orders_user_day_idx
  ON airtime_orders (user_id, cap_day, status);

CREATE TABLE IF NOT EXISTS airtime_order_events (
  id bigserial PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES airtime_orders(id),
  event_type text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS airtime_order_events_order_idx
  ON airtime_order_events (order_id, created_at);
