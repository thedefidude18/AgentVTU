ALTER TABLE agent_registration_sessions
  ADD COLUMN IF NOT EXISTS session_token_ciphertext text;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'agent_registration_sessions'
      AND column_name = 'session_token'
  ) THEN
    EXECUTE 'UPDATE agent_registration_sessions SET session_token = NULL, stage = ''expired'' WHERE session_token IS NOT NULL';
    EXECUTE 'ALTER TABLE agent_registration_sessions DROP COLUMN session_token';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'agent_registration_sessions'
      AND column_name = 'private_key_ciphertext'
  ) THEN
    EXECUTE 'ALTER TABLE agent_registration_sessions DROP COLUMN private_key_ciphertext';
  END IF;
END
$$;
