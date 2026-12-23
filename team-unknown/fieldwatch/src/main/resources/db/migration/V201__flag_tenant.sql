-- The state a flag comes from. Empty for flags raised before this column existed.
ALTER TABLE flag ADD COLUMN tenant text;
