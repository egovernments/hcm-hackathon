package org.egov.fieldwatch.ai;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.HashMap;
import java.util.Map;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerDay;
import org.egov.fieldwatch.checks.WorkerPatterns.WorkerPattern;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** What is normal for one worker's day. Saved at the end of a campaign, for the next one of the same state. */
@Repository
class UsualDays {
    /** @param high 95 of 100 worker days were not above it */
    record Usual(int middle, int high) {
        static Usual of(Collection<Integer> values) {
            int[] sorted = values.stream().mapToInt(Integer::intValue).sorted().toArray();
            return new Usual(sorted[sorted.length / 2], sorted[(sorted.length - 1) * 95 / 100]);
        }
    }

    private final JdbcClient db;
    private final FieldWatchProperties properties;

    UsualDays(JdbcClient db, FieldWatchProperties properties) {
        this.db = db;
        this.properties = properties;
    }

    void save(Map<WorkerPattern, Map<WorkerDay, Integer>> measured, Instant now) {
        measured.forEach((pattern, values) -> {
            Usual usual = Usual.of(values.values());
            db.sql("""
                    INSERT INTO usual_day (tenant, campaign, pattern_id, usual, usual_high, worker_days, saved_at) VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (tenant, campaign, pattern_id) DO UPDATE SET usual = EXCLUDED.usual, usual_high = EXCLUDED.usual_high,
                      worker_days = EXCLUDED.worker_days, saved_at = EXCLUDED.saved_at""")
                    .params(properties.tenant(), properties.campaign(), pattern.draft().id(), usual.middle(), usual.high(), values.size(),
                            now.atOffset(ZoneOffset.UTC)).update();
        });
    }

    /** By pattern id, from the newest other campaign of this state. Empty when there is none. */
    Map<String, Usual> lastCampaign() {
        Map<String, Usual> usual = new HashMap<>();
        db.sql("""
                SELECT pattern_id, usual, usual_high FROM usual_day WHERE tenant = :tenant AND campaign = (
                  SELECT campaign FROM usual_day WHERE tenant = :tenant AND campaign <> :campaign ORDER BY saved_at DESC LIMIT 1)""")
                .param("tenant", properties.tenant()).param("campaign", properties.campaign())
                .query(rs -> {
                    usual.put(rs.getString(1), new Usual(rs.getInt(2), rs.getInt(3)));
                });
        return usual;
    }
}
