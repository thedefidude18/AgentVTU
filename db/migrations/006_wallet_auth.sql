CREATE TABLE IF NOT EXISTS wallet_auth_challenges (
  nonce text PRIMARY KEY,
  wallet_address text NOT NULL CHECK (wallet_address ~ '^0x[0-9a-f]{40}$'),
  message text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE
  expires_at_type text;
  consumed_at_type text;
BEGIN
  SELECT data_type INTO expires_at_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'wallet_auth_challenges'
    AND column_name = 'expires_at';

  IF expires_at_type = 'integer' THEN
    ALTER TABLE wallet_auth_challenges
      ALTER COLUMN expires_at TYPE timestamptz USING to_timestamp(expires_at);
  ELSIF expires_at_type <> 'timestamp with time zone' THEN
    RAISE EXCEPTION 'Unsupported wallet_auth_challenges.expires_at type: %', expires_at_type;
  END IF;

  SELECT data_type INTO consumed_at_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'wallet_auth_challenges'
    AND column_name = 'consumed_at';

  IF consumed_at_type = 'integer' THEN
    ALTER TABLE wallet_auth_challenges
      ALTER COLUMN consumed_at TYPE timestamptz USING to_timestamp(consumed_at);
  ELSIF consumed_at_type <> 'timestamp with time zone' THEN
    RAISE EXCEPTION 'Unsupported wallet_auth_challenges.consumed_at type: %', consumed_at_type;
  END IF;
END
$$;

ALTER TABLE wallet_auth_challenges
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'wallet_auth_challenges'::regclass
      AND conname = 'wallet_auth_challenges_wallet_address_check'
  ) THEN
    ALTER TABLE wallet_auth_challenges
      ADD CONSTRAINT wallet_auth_challenges_wallet_address_check
      CHECK (wallet_address ~ '^0x[0-9a-f]{40}$');
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS wallet_auth_challenges_expiry_idx
  ON wallet_auth_challenges (expires_at);

CREATE INDEX IF NOT EXISTS wallet_auth_challenges_wallet_created_idx
  ON wallet_auth_challenges (wallet_address, created_at DESC);
