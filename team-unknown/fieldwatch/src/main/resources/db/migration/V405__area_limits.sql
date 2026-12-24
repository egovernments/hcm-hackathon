-- Learning per area, and for every limit of a rule.

-- What each condition of the rule compared, by metric, so a later analysis can learn any limit and not only the first. Older flags
-- have only measured.
ALTER TABLE flag ADD COLUMN condition_values jsonb NOT NULL DEFAULT '{}';

-- A suggestion changes one condition of a rule. evidence: how many flags were confirmed, dismissed or dismissed without a clear reason,
-- how many supervisors decided, and the same for each area. Counts only. in_areas: the areas the manager chose. Empty: every area.
ALTER TABLE rule_suggestion ADD COLUMN condition int NOT NULL DEFAULT 0;
ALTER TABLE rule_suggestion ADD COLUMN evidence jsonb NOT NULL DEFAULT '{}';
ALTER TABLE rule_suggestion ADD COLUMN in_areas jsonb NOT NULL DEFAULT '[]';

-- A rejected limit is for one condition. The areas of an accepted one are in its rule, which only this state reads.
ALTER TABLE rule_memory ADD COLUMN condition int NOT NULL DEFAULT 0;
