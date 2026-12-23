-- How many visits were recorded, for questions about the campaign. Only a number for each area and day: no worker, child or single record.
-- It stays after the campaign, so the next one of the same state can be asked how the last one went.
CREATE TABLE visit_count (
  tenant    text NOT NULL,
  campaign  text NOT NULL,
  day       date NOT NULL,
  area_path text NOT NULL,
  visits    int NOT NULL,                        -- children who were given medicine, each once per worker and day
  PRIMARY KEY (tenant, campaign, day, area_path));
