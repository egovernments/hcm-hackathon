-- Each saved clash keeps its reason as a code plus values, so screens can show it in their own language.
ALTER TABLE calendar_clash ADD COLUMN IF NOT EXISTS reason_code VARCHAR(64);
ALTER TABLE calendar_clash ADD COLUMN IF NOT EXISTS reason_params JSONB;
