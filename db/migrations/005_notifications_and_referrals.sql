CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS app_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  event_key text NOT NULL,
  type text NOT NULL CHECK (type IN ('order', 'referral', 'account')),
  title text NOT NULL,
  body text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (user_id, event_key)
);

CREATE INDEX IF NOT EXISTS app_notifications_user_created_idx
  ON app_notifications (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS referral_codes (
  user_id text PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^AV-[A-F0-9]{12}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS referral_attributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL REFERENCES referral_codes(code),
  referrer_user_id text NOT NULL REFERENCES referral_codes(user_id),
  referred_user_id text NOT NULL UNIQUE,
  source text NOT NULL CHECK (source IN ('link', 'manual')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (referrer_user_id <> referred_user_id)
);

CREATE INDEX IF NOT EXISTS referral_attributions_referrer_idx
  ON referral_attributions (referrer_user_id, created_at DESC);

DO $$
DECLARE
  created_at_type text;
BEGIN
  SELECT data_type INTO created_at_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'referral_codes'
    AND column_name = 'created_at';

  IF created_at_type = 'integer' THEN
    EXECUTE 'ALTER TABLE referral_codes ALTER COLUMN created_at SET DEFAULT EXTRACT(EPOCH FROM now())::integer';
  ELSE
    EXECUTE 'ALTER TABLE referral_codes ALTER COLUMN created_at SET DEFAULT now()';
  END IF;
END
$$;

ALTER TABLE referral_codes
  DROP CONSTRAINT IF EXISTS referral_codes_user_id_fkey;
