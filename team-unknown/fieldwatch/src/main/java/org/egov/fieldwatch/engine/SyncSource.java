package org.egov.fieldwatch.engine;

import java.sql.Array;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/**
 * When each worker's records reached the server, around the campaign day. Read once from HCM's Postgres.
 * Holds hashed worker ids, area paths and times only. Any task counts as a sync, not only deliveries.
 */
@Component
public class SyncSource {
    /** One worker. lastSyncBefore is the last arrival before the day, or null. syncs are arrivals from the day on, by minute. */
    public record Worker(String workerRef, String areaPath, boolean workedDayBefore, Instant lastSyncBefore, List<Instant> syncs) {}

    // "The day before" is the 24 hours before midnight, which is right in time zones without daylight saving.
    private static final String SQL = """
            SELECT %s AS worker, projectid,
                   bool_or(clientcreatedtime >= :day_start - 86400000 AND clientcreatedtime < :day_start) AS worked_before,
                   max(createdtime) FILTER (WHERE createdtime < :day_start) AS last_before,
                   array_agg(DISTINCT createdtime / 60000 * 60000) FILTER (WHERE createdtime >= :day_start) AS syncs
            FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                SELECT clientcreatedby, projectid, clientcreatedtime, createdtime FROM project_task
                WHERE tenantid = :tenant AND createdby = account.id AND clientcreatedby <> ''
                  AND createdtime >= :day_start - {days_before} * 86400000 AND createdtime <= :replay_end -- server time, the indexed column
                OFFSET 0) AS task
            GROUP BY 1, 2
            """.formatted(HcmDatabase.hashed("clientcreatedby", "W"));


    private record Row(String worker, String project, boolean workedBefore, Long lastBefore, List<Long> syncs) {}

    private final HcmDatabase hcm;
    private final String sql;
    private final int accountsPerQuery;
    private final PerDay<Map<String, Worker>> workers;

    SyncSource(HcmDatabase hcm, TuningProperties tuning) {
        this.hcm = hcm;
        this.workers = new PerDay<>(hcm);
        this.sql = SQL.replace("{days_before}", String.valueOf(tuning.sync().daysBefore()));
        this.accountsPerQuery = tuning.sync().accountsPerQuery();
    }

    /** Every worker of this campaign who had a record arrive from sync.days-before days before the day to the end of the replay. */
    public Map<String, Worker> workers() {
        return workers.get(() -> Map.copyOf(load()), (before, changed) -> {
            Map<String, Worker> all = new HashMap<>(before);
            hcm.window().workers().forEach(w -> all.computeIfPresent(w, (k, old) -> changed.getOrDefault(w, old)));
            changed.forEach((ref, worker) -> all.putIfAbsent(ref, worker));
            return Map.copyOf(all);
        });
    }

    private Map<String, Worker> load() {
        Map<String, String> areas = hcm.areas();
        Map<String, Worker> merged = new HashMap<>();
        for (Row row : hcm.queryByAccount(sql, accountsPerQuery, (rs, n) -> new Row(rs.getString("worker"), rs.getString("projectid"),
                rs.getBoolean("worked_before"), (Long) rs.getObject("last_before", Long.class), millis(rs.getArray("syncs"))))) {
            String area = areas.get(row.project());
            if (area == null) continue; // another campaign
            Worker found = merged.get(row.worker());
            TreeSet<Instant> syncs = new TreeSet<>();
            row.syncs().forEach(ms -> syncs.add(Instant.ofEpochMilli(ms)));
            Instant last = row.lastBefore() == null ? null : Instant.ofEpochMilli(row.lastBefore());
            if (found != null) {
                syncs.addAll(found.syncs());
                if (last == null || found.lastSyncBefore() != null && found.lastSyncBefore().isAfter(last)) last = found.lastSyncBefore();
                // Keep the area where the worker worked the day before, so a flag lands with the right supervisor.
                if (!row.workedBefore() || found.workedDayBefore()) area = found.areaPath();
            }
            merged.put(row.worker(), new Worker(row.worker(), area,
                    row.workedBefore() || found != null && found.workedDayBefore(), last, List.copyOf(syncs)));
        }
        return merged;
    }

    private static List<Long> millis(Array array) throws SQLException {
        if (array == null) return List.of();
        return new ArrayList<>(Arrays.stream((Object[]) array.getArray()).map(v -> ((Number) v).longValue()).toList());
    }
}
