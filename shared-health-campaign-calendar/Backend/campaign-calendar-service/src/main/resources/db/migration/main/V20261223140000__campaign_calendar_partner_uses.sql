-- What a partner wants to use the calendar for (sign-up question "What do you want to use DIGIT Campaign Calendar
-- for? Choose all that apply."): codes ADD, FOLLOW, SEE, PLAN. Empty until the partner answers.
ALTER TABLE calendar_user ADD COLUMN IF NOT EXISTS uses TEXT[] NOT NULL DEFAULT '{}';
