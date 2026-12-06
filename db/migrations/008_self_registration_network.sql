ALTER TABLE agent_registration_sessions
  ADD COLUMN IF NOT EXISTS network text NOT NULL DEFAULT 'mainnet';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agent_registration_sessions_network_check'
      AND conrelid = 'agent_registration_sessions'::regclass
  ) THEN
    ALTER TABLE agent_registration_sessions
      ADD CONSTRAINT agent_registration_sessions_network_check
      CHECK (network IN ('mainnet', 'testnet'));
  END IF;
END
$$;
