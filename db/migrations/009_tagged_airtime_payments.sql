ALTER TABLE airtime_orders
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'x402',
  ADD COLUMN IF NOT EXISTS submitted_tx_hash text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'airtime_orders_payment_method_check'
      AND conrelid = 'airtime_orders'::regclass
  ) THEN
    ALTER TABLE airtime_orders
      ADD CONSTRAINT airtime_orders_payment_method_check
      CHECK (payment_method IN ('x402', 'direct_tagged'));
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS airtime_orders_settlement_tx_lower_unique
  ON airtime_orders (lower(settlement_tx))
  WHERE settlement_tx IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS airtime_orders_submitted_tx_hash_lower_unique
  ON airtime_orders (lower(submitted_tx_hash))
  WHERE submitted_tx_hash IS NOT NULL;
