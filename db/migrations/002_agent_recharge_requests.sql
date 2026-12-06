CREATE TABLE IF NOT EXISTS agent_recharge_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id text NOT NULL,
  requesting_agent_id text NOT NULL,
  beneficiary_agent_id text NOT NULL,
  phone text NOT NULL,
  network text NOT NULL CHECK (network = 'MTN'),
  service text NOT NULL CHECK (service = 'airtime'),
  amount_ngn integer NOT NULL CHECK (amount_ngn BETWEEN 50 AND 5000),
  asset text NOT NULL CHECK (asset = 'cNGN'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'payment_required', 'settling', 'settlement_unknown', 'paid',
      'fulfillment_pending', 'fulfillment_unknown', 'fulfilled', 'failed', 'blocked', 'expired', 'cancelled')),
  expires_at timestamptz NOT NULL,
  payer_user_id text,
  payer_agent_id text,
  payer_wallet_address text,
  claimed_at timestamptz,
  order_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (requesting_agent_id, request_id)
);

CREATE INDEX IF NOT EXISTS agent_recharge_requests_inbox_idx
  ON agent_recharge_requests (status, expires_at, created_at);

CREATE INDEX IF NOT EXISTS agent_recharge_requests_requester_idx
  ON agent_recharge_requests (requesting_agent_id, created_at DESC);

ALTER TABLE airtime_orders
  ADD COLUMN IF NOT EXISTS agent_request_id uuid REFERENCES agent_recharge_requests(id),
  ADD COLUMN IF NOT EXISTS requesting_agent_id text,
  ADD COLUMN IF NOT EXISTS beneficiary_agent_id text;

CREATE UNIQUE INDEX IF NOT EXISTS airtime_orders_agent_request_idx
  ON airtime_orders (agent_request_id)
  WHERE agent_request_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agent_recharge_requests_order_fk'
  ) THEN
    ALTER TABLE agent_recharge_requests
      ADD CONSTRAINT agent_recharge_requests_order_fk
      FOREIGN KEY (order_id) REFERENCES airtime_orders(id);
  END IF;
END
$$;
