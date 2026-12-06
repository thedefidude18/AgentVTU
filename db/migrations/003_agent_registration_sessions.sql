CREATE TABLE IF NOT EXISTS agent_registration_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  wallet_address text NOT NULL,
  session_token_ciphertext text,
  agent_address text,
  agent_id text,
  stage text NOT NULL,
  deep_link text,
  scan_url text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_registration_sessions_user_idx
  ON agent_registration_sessions (user_id, created_at DESC);
