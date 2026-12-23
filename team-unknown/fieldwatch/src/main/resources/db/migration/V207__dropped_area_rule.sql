-- The check was dropped before its measurement was built, so it never raised a flag. It stays in the history only.
UPDATE rule_version SET status = 'REJECTED', decided_by = 'engine', decided_at = now(), decision_note = 'The check was dropped'
  WHERE rule_id = 'R-AREA-01' AND status = 'PAUSED';
