-- A message from one partner to another campaign's owner is answered to the partner, not to the calendar.
ALTER TABLE calendar_email ADD COLUMN IF NOT EXISTS reply_to VARCHAR(320);
