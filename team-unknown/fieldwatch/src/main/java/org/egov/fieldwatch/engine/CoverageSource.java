package org.egov.fieldwatch.engine;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BinaryOperator;
import org.egov.fieldwatch.checks.AreaCoverage;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/**
 * Children (or households, in a bednet campaign) planned and visited per area, in the treatment round the campaign day belongs to. Read once from HCM's Postgres.
 * A visit is any recorded result, also when the child was absent or the family refused.
 * HCM keeps the round's dates in the project type, but in the hackathon copy they do not match the records.
 * So the round's first day is found from the records themselves.
 */
@Component
public class CoverageSource {
    // {days} is a number of days before the campaign day. {sync_ms} is the time phones get to sync after it
    // (fieldwatch.tuning.coverage.time-to-sync; on the real day 16,000 of 410,000 children arrived in the first 12 hours).
    private static final String VISITS = """
            FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                SELECT t.projectid, t.projectbeneficiaryclientreferenceid, t.clientcreatedtime FROM project_task t
                WHERE t.tenantid = :tenant AND t.createdby = account.id
                  AND t.createdtime >= :day_start - {days} * 86400000 AND t.createdtime < :day_end + {sync_ms} -- server time, the indexed column
                  AND t.projectid <> '' AND t.projectbeneficiaryclientreferenceid <> ''
                  AND t.status IN ('ADMINISTRATION_SUCCESS', 'BENEFICIARY_REFUSED', 'BENEFICIARY_ABSENT', 'BENEFICIARY_REFERRED')
                  AND t.clientcreatedtime >= :day_start - {days} * 86400000 AND t.clientcreatedtime < :day_end
                  AND t.createdtime >= t.clientcreatedtime
                OFFSET 0) AS t
            """;
    private static final String PER_DAY =
            "SELECT floor((t.clientcreatedtime - :day_start) / 86400000.0)::int AS day, count(*) AS records " + VISITS + "GROUP BY 1";
    private static final String CHILDREN = "SELECT projectid, count(*) AS children FROM (SELECT DISTINCT t.projectid, "
            + "t.projectbeneficiaryclientreferenceid " + VISITS + ") AS child GROUP BY 1";
    // A bednet campaign visits households, so there a visit is compared with the target for households, not for people.
    private static final String BENEFICIARY_TYPE = """
            SELECT p.additionaldetails #>> '{projectType,beneficiaryType}' AS type
            FROM eg_cm_campaign_details c JOIN project p ON p.id = c.projectid
            WHERE c.tenantid = :tenant AND c.campaignnumber = :campaign""";
    private static final String TARGETS =
            "SELECT projectid, targetno FROM project_target WHERE beneficiarytype = '{type}' AND isdeleted IS NOT TRUE AND targetno > 0";

    private final HcmDatabase hcm;
    private final TuningProperties.Coverage tuning;
    private List<AreaCoverage> areas;

    CoverageSource(HcmDatabase hcm, TuningProperties tuning) {
        this.hcm = hcm;
        this.tuning = tuning.coverage();
    }

    /** Every area with a target, also those without a single visit. */
    public synchronized List<AreaCoverage> areas() {
        if (areas == null) areas = load();
        return areas;
    }

    private List<AreaCoverage> load() {
        Map<String, String> paths = hcm.areas();
        Map<Integer, Long> perDay = new HashMap<>();
        hcm.queryByAccount(within(PER_DAY, tuning.daysBack()), HcmDatabase.ALL, (rs, n) -> perDay.put(rs.getInt("day"), rs.getLong("records")));
        int daysAgo = roundBegan(perDay, tuning);

        Map<String, Integer> targets = new HashMap<>(), visited = new HashMap<>();
        // A facility's target is stored again on the communities below it. They share one path, so the largest is the facility's.
        boolean households = hcm.query(BENEFICIARY_TYPE, (rs, n) -> "HOUSEHOLD".equals(rs.getString("type"))).contains(true);
        String targetsOf = TARGETS.replace("{type}", households ? "HOUSEHOLD" : "INDIVIDUAL");
        hcm.query(targetsOf, (rs, n) -> add(targets, paths.get(rs.getString("projectid")), rs.getInt("targetno"), Math::max));
        hcm.queryByAccount(within(CHILDREN, daysAgo), HcmDatabase.ALL,
                (rs, n) -> add(visited, paths.get(rs.getString("projectid")), rs.getInt("children"), Integer::sum));
        return targets.entrySet().stream()
                .map(t -> new AreaCoverage(t.getKey(), households, daysAgo + 1, t.getValue(), visited.getOrDefault(t.getKey(), 0)))
                .toList();
    }

    /** Skips other campaigns, and projects above the area level, whose path has an empty part. */
    private static Integer add(Map<String, Integer> to, String path, int value, BinaryOperator<Integer> how) {
        return path == null || !HcmDatabase.isWholePath(path) ? null : to.merge(path, value, how);
    }

    private String within(String sql, int days) {
        return sql.replace("{days}", String.valueOf(days)).replace("{sync_ms}", String.valueOf(tuning.timeToSync().toMillis()));
    }

    /**
     * How many days before the campaign day the round began. Goes back from the last busy day until rest-days quiet days in a
     * row. A day is busy with at least 1/busy-share of the busiest day's records, so a few test records do not start a round.
     */
    static int roundBegan(Map<Integer, Long> recordsPerDay, TuningProperties.Coverage tuning) {
        long busy = Math.max(1, recordsPerDay.values().stream().mapToLong(Long::longValue).max().orElse(0) / tuning.busyShare());
        int first = 0;
        while (first > -tuning.daysBack() && recordsPerDay.getOrDefault(first, 0L) < busy) first--;
        for (int day = first; day >= -tuning.daysBack() && first - day <= tuning.restDays(); day--) {
            if (recordsPerDay.getOrDefault(day, 0L) >= busy) first = day;
        }
        return -first;
    }
}
