-- Gaps and outliers by area. An area is a ward within one campaign.
-- Each area is compared with its whole campaign on three shares. An area is flagged when its share is worse than the
-- campaign's by at least 3 standard errors AND at least 10 points, and it has at least 30 households or visits.
-- Everything here is plain counting: no AI. Reads fact_household and fact_task (facts.sql).

CREATE OR REPLACE TABLE fact_area_household AS
SELECT h.*, h.ward AS area, CASE WHEN EXISTS (SELECT 1 FROM fact_task t WHERE t.householdid = h.id) THEN 1 ELSE 0 END AS visited
FROM fact_household h;

CREATE OR REPLACE TABLE fact_area_check AS
WITH facts AS (
  SELECT tenantid, campaign, area, 'Households not visited' AS check_name, count(*) AS n, sum(1 - visited) AS bad
  FROM fact_area_household GROUP BY 1, 2, 3
  UNION ALL
  SELECT tenantid, campaign, ward, 'Visits refused', count(*), sum(CASE WHEN status = 'BENEFICIARY_REFUSED' THEN 1 ELSE 0 END)
  FROM fact_task GROUP BY 1, 2, 3
  UNION ALL
  SELECT tenantid, campaign, ward, 'Visits without success', count(*), sum(CASE WHEN status = 'ADMINISTRATION_SUCCESS' THEN 0 ELSE 1 END)
  FROM fact_task GROUP BY 1, 2, 3
), whole AS (
  SELECT tenantid, campaign, check_name, sum(bad) * 1.0 / sum(n) AS usual FROM facts GROUP BY 1, 2, 3
), scored AS (
  SELECT f.*, w.usual, f.bad * 1.0 / f.n AS share,
         CASE WHEN w.usual > 0 AND w.usual < 1 THEN (f.bad * 1.0 / f.n - w.usual) / sqrt(w.usual * (1 - w.usual) / f.n) ELSE 0 END AS score
  FROM facts f JOIN whole w USING (tenantid, campaign, check_name)
), judged AS (
  SELECT *, CASE WHEN area IS NOT NULL AND n >= 30 AND score >= 3 AND share - usual >= 0.10 THEN 1 ELSE 0 END AS flagged FROM scored
)
SELECT j.campaign || '/' || coalesce(j.area, '-') || '/' || check_name AS id, j.tenantid, j.campaign, p.campaign_type, p.country, p.state, p.lga, p.ward,
       coalesce(j.area, 'No area recorded') AS area, check_name, n, bad, share, usual, score, flagged,
       CASE WHEN n < 30 THEN 'Too few to judge' WHEN flagged = 1 THEN 'Needs a look' ELSE 'Within the usual range' END AS result,
       CAST(round(share * 100) AS INTEGER) || '% (' || CAST(bad AS BIGINT) || ' of ' || n || '); campaign: ' || CAST(round(usual * 100) AS INTEGER) || '%' AS reason,
       -- the same note without the campaign's figure, for people who see one area only. Empty when the area isn't known
       CASE WHEN p.lga IS NOT NULL THEN printf('%d%% (%d of %d)', round(share * 100)::INTEGER, bad::BIGINT, n) END AS reason_own
FROM judged j LEFT JOIN (SELECT p.ward, p.country, p.state, p.lga, c.type AS campaign_type FROM place p JOIN v_campaign c ON c.id = p.campaignid WHERE p.level = 'Ward') p ON p.ward = j.area
ORDER BY 1;
