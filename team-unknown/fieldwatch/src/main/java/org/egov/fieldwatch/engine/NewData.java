package org.egov.fieldwatch.engine;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/**
 * Finds what HCM received since the last analysis. HCM keeps one table for all campaigns of a state, without a running number, so the
 * bookmark is a time: the server's own, because a phone can send a morning's records in the evening. Tasks go by the time they were made,
 * for which HCM has an index. Stock goes by its last change, because a receipt is noted in the row of the shipment.
 */
@Component
class NewData {
    private static final int ACCOUNTS_AT_ONCE = 500;
    private static final String COUNTS = """
            count(*) FILTER (WHERE stamped > :since) AS fresh, count(*) FILTER (WHERE stamped <= :since) AS again,
                   count(*) FILTER (WHERE stamped > :tail) AS tail""";
    private static final String TASKS = """
            SELECT account, person, %s AS worker, projectid AS project, %s
            FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                SELECT createdby AS account, clientcreatedby AS person, projectid, createdtime AS stamped FROM project_task
                WHERE tenantid = :tenant AND createdby = account.id AND clientcreatedby <> ''
                  AND createdtime > :read_from AND createdtime <= :read_until -- server time, the indexed column
                OFFSET 0) AS task
            GROUP BY 1, 2, 4""".formatted(HcmDatabase.hashed("person", "W"), COUNTS);
    private static final String STOCK = """
            SELECT person AS account, person, %s AS worker, project, %s
            FROM (SELECT CASE WHEN receivertype = 'STAFF' THEN receiverid WHEN sendertype = 'STAFF' THEN senderid END AS person, referenceid AS project,
                         coalesce(lastmodifiedtime, createdtime) AS stamped FROM stock WHERE tenantid = :tenant) AS movement
            WHERE stamped > :read_from AND stamped <= :read_until
            GROUP BY 1, 4""".formatted(HcmDatabase.hashed("person", "W"), COUNTS);

    /** @param account null for a shipment between two stores */
    private record Row(String account, String person, String worker, long fresh, long again, long tail) {}

    /**
     * @param records how many records are new
     * @param workers how many workers they are from
     * @param tail    records of the last minutes. When the next analysis counts more of them, some were written late
     */
    record Found(long records, int workers, long tail, Window window) {}

    private final HcmDatabase hcm;
    /** The first analysis learns the accounts from this much before its start too, because some checks look at the days before. */
    private final Duration before;
    /** The accounts each worker's records came in with. Nearly always one, but a phone can be used by two people. */
    private final Map<String, Set<String>> accountsOf = new HashMap<>();

    NewData(HcmDatabase hcm, TuningProperties tuning) {
        this.hcm = hcm;
        this.before = Duration.ofDays(tuning.sync().daysBefore());
    }

    /**
     * @param bookmark   everything up to here was read, or null
     * @param begin      where to begin without a bookmark
     * @param tailBefore how many records the last analysis saw in the time before its bookmark that is read again now
     */
    Found since(Instant bookmark, Instant begin, Instant until, Duration overlap, long tailBefore) {
        Instant since = bookmark == null ? begin.minusMillis(1) : bookmark;
        Map<String, Object> times = Map.of("since", since.toEpochMilli(), "read_from", since.minus(bookmark == null ? before : overlap).toEpochMilli(),
                "read_until", until.toEpochMilli(), "tail", until.minus(overlap).toEpochMilli());
        List<Row> rows = new ArrayList<>(hcm.queryByAccount(TASKS, bookmark == null ? ACCOUNTS_AT_ONCE : HcmDatabase.ALL, times, (rs, n) -> ours(rs)));
        rows.addAll(hcm.query(STOCK, times, (rs, n) -> ours(rs)));
        rows.removeIf(r -> r == null);

        long fresh = rows.stream().mapToLong(Row::fresh).sum();
        long late = bookmark == null ? 0 : Math.max(0, rows.stream().mapToLong(Row::again).sum() - tailBefore);
        Set<String> workers = new HashSet<>(), accounts = new HashSet<>(), withFresh = new HashSet<>();
        for (Row r : rows) {
            if (r.account() == null) continue;
            accountsOf.computeIfAbsent(r.worker(), w -> new HashSet<>()).add(r.account());
            if (r.fresh() == 0 && late == 0) continue;
            workers.add(r.worker());
            accounts.addAll(List.of(r.account(), r.person()));
            if (r.fresh() > 0) withFresh.add(r.worker());
        }
        workers.forEach(w -> accounts.addAll(accountsOf.get(w)));
        return new Found(fresh + late, withFresh.size(), rows.stream().mapToLong(Row::tail).sum(),
                new Window(bookmark, until, Set.copyOf(accounts), Set.copyOf(workers), fresh + late > 0));
    }

    /** Null for a record of another campaign of the state. */
    private Row ours(ResultSet rs) throws SQLException {
        return hcm.areas().containsKey(rs.getString("project")) ? new Row(rs.getString("account"), rs.getString("person"), rs.getString("worker"),
                rs.getLong("fresh"), rs.getLong("again"), rs.getLong("tail")) : null;
    }
}
