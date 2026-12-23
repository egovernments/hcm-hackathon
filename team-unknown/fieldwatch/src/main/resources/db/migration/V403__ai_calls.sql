-- Every call to the AI agent: which job, which model answered, how large it was and how it ended. Never what was sent or answered.
CREATE TABLE ai_call (
  id            bigserial PRIMARY KEY,
  tenant        text NOT NULL,
  job           text NOT NULL,                 -- the agent's call, such as /fieldwatch-agent/flag/v1/_prioritize
  outcome       text NOT NULL,                 -- OK, or a code such as SENSITIVE_DATA, UNAVAILABLE or BAD_ANSWER
  status        int NOT NULL,                  -- the agent's last answer, 0 when it was not reached
  tries         int NOT NULL,
  request_bytes bigint NOT NULL,
  answer_bytes  bigint NOT NULL,
  model         text,                          -- the model that answered, as the agent names it
  input_tokens  bigint NOT NULL,
  output_tokens bigint NOT NULL,
  started_at    timestamptz NOT NULL,
  millis        bigint NOT NULL);
CREATE INDEX ai_call_time ON ai_call (tenant, started_at);

-- Insights now come from the AI agent, whichever model it uses, so their source is AI. Older rows keep CLAUDE.
ALTER TABLE ai_run DROP CONSTRAINT IF EXISTS ai_run_source_check;
ALTER TABLE ai_run ADD CONSTRAINT ai_run_source_check CHECK (source IN ('AI','CLAUDE','STANDARD'));
ALTER TABLE ai_insight DROP CONSTRAINT IF EXISTS ai_insight_source_check;
ALTER TABLE ai_insight ADD CONSTRAINT ai_insight_source_check CHECK (source IN ('AI','CLAUDE','STANDARD'));
