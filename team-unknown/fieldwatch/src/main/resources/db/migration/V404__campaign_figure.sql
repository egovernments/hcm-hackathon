-- Numbers of the campaign, for questions such as "How many visits were recorded?". Only a number for each area and day: no worker, child or
-- single record. They stay after the campaign, so the next one of the same state can be asked how the last one went.
CREATE TABLE campaign_figure (
  tenant    text NOT NULL,
  campaign  text NOT NULL,
  day       date NOT NULL,
  figure    text NOT NULL,                       -- the code in figures/*.yaml, such as refused
  area_path text NOT NULL,                       -- empty in the row which says that this day was read, also when nothing was found
  amount    bigint NOT NULL,
  PRIMARY KEY (tenant, campaign, day, figure, area_path));
