package org.egov.fieldwatch.engine;

import com.zaxxer.hikari.HikariDataSource;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Component;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.util.UriUtils;

/** HCM's own Postgres, read only. A check that needs its own data uses this, so checks never share a query. */
@Component
public class HcmDatabase {
    private static final String AREAS = """
            SELECT p.id, concat_ws('|', nullif(b.ancestralmaterializedpath, ''), b.code) AS codes
            FROM eg_cm_campaign_details c
            JOIN project p ON p.tenantid = c.tenantid
                 AND split_part(coalesce(nullif(p.projecthierarchy, ''), p.id), '.', 1) = c.projectid
            JOIN project_address a ON a.projectid = p.id
            JOIN boundary_relationship b ON b.tenantid = c.tenantid AND b.hierarchytype = c.hierarchytype AND b.code = a.boundary
            WHERE c.tenantid = :tenant AND c.campaignnumber = :campaign""";
    // Steps through HCM's index from one account to the next, so it takes seconds where a plain DISTINCT reads every row.
    private static final String ACCOUNTS = """
            WITH RECURSIVE account AS (
                (SELECT createdby AS id FROM project_task WHERE tenantid = :tenant ORDER BY createdby LIMIT 1)
                UNION ALL
                SELECT (SELECT t.createdby FROM project_task t WHERE t.tenantid = :tenant AND t.createdby > account.id
                        ORDER BY t.createdby LIMIT 1)
                FROM account WHERE account.id IS NOT NULL
            )
            SELECT id FROM account WHERE id IS NOT NULL""";
    /** Every account at once, for a query whose rows cannot be added up afterwards. */
    public static final int ALL = Integer.MAX_VALUE;
    private static final List<String> LEVELS =
            List.of("one", "two", "three", "four", "five", "six", "seven", "eight", "nine");
    private static final Pattern WORKER_REF = Pattern.compile("\\bworker_ref\\(([a-z_.]+)\\)");
    private static final Pattern URL = Pattern.compile("postgres(?:ql)?://([^:/@]+):(.*)@([^/@?]+/[^?]+)(\\?.*)?");

    /** Thrown during the rest after a failed read. Nothing was sent to the database. */
    public static class RestingException extends IllegalStateException {
        private static final long serialVersionUID = 1L;

        RestingException() {
            super("The last read from HCM's database failed, waiting before the next");
        }
    }

    private final FieldWatchProperties properties;
    private final CampaignDay day;
    private final TuningProperties.Hcm tuning;
    /** All teams share that database, so it gets a rest after a failed read. */
    Duration rest;
    private volatile Instant restUntil = Instant.MIN;
    private final ThreadLocal<LocalDate> otherDay = new ThreadLocal<>();
    private final ThreadLocal<Window> window = new ThreadLocal<>();
    private final ThreadLocal<Boolean> onlyChanged = ThreadLocal.withInitial(() -> false);
    private HikariDataSource pool;
    private Map<String, String> areas;

    HcmDatabase(FieldWatchProperties properties, CampaignDay day, TuningProperties tuning) {
        this.properties = properties;
        this.day = day;
        this.tuning = tuning.hcm();
        this.rest = this.tuning.restAfterFailure();
    }

    /** SQL that hashes an id column inside the database. Never select a real id. */
    public static String hashed(String column, String prefix) {
        return "'" + prefix + "-' || upper(left(encode(sha256(convert_to(" + column + " || :salt, 'UTF8')), 'hex'), 10))";
    }

    /** The area path of every project in the campaign, by project id. A row of any other project is not ours. */
    public synchronized Map<String, String> areas() {
        if (areas == null) {
            areas = areasOf(properties.campaign());
        }
        return areas;
    }

    /** The same for another campaign of this state. */
    public Map<String, String> areasOf(String campaign) {
        Map<String, String> found = new HashMap<>();
        RowMapper<String> row = (rs, n) -> found.put(rs.getString("id"), areaPath(rs.getString("codes")));
        Map<String, Object> of = Map.of("campaign", campaign == null ? "" : campaign);
        query(AREAS, of, row);
        // Some states have an empty boundary table of their own, which hides the shared one.
        if (found.isEmpty()) query(AREAS.replace("JOIN boundary_relationship", "JOIN public.boundary_relationship"), of, row);
        if (found.isEmpty()) throw new IllegalStateException("No projects found for FIELDWATCH_CAMPAIGN in FIELDWATCH_TENANT");
        return Map.copyOf(found);
    }

    /**
     * Runs one SELECT for a group of accounts at a time and returns all rows. It has to start with
     * "FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (... createdby = account.id ...)".
     * HCM's index is on tenant, account and server time. A query with only the time reads the whole table, which takes
     * minutes for a big state. A worker can be in two groups, so the caller adds up the rows of the same worker.
     */
    public <T> List<T> queryByAccount(String sql, int groupSize, RowMapper<T> row) {
        return queryByAccount(sql, groupSize, Map.of(), row);
    }

    /** The same, with values of the caller's own. */
    public <T> List<T> queryByAccount(String sql, int groupSize, Map<String, Object> more, RowMapper<T> row) {
        List<String> all = onlyChanged.get() ? List.copyOf(window.get().accounts()) : query(ACCOUNTS, (rs, n) -> rs.getString("id"));
        List<T> found = new ArrayList<>();
        for (int from = 0; from < all.size(); from += Math.min(groupSize, all.size())) {
            List<String> group = all.subList(from, (int) Math.min((long) from + groupSize, all.size()));
            Map<String, Object> values = new HashMap<>(more);
            values.put("accounts", group.toArray(String[]::new));
            found.addAll(query(sql, values, row));
        }
        return found;
    }

    /** The rows of one read of a signal file, each as JSON. Read by account when the SQL uses :accounts. worker_ref(column) hashes an id. */
    public List<String> rows(String sql, int accountsPerQuery, Map<String, Object> more) {
        String select = asJson(WORKER_REF.matcher(sql).replaceAll(m -> Matcher.quoteReplacement(hashed(m.group(1), "W"))));
        RowMapper<String> row = (rs, n) -> rs.getString(1);
        return sql.contains(":accounts") ? queryByAccount(select, accountsPerQuery, more, row) : query(select, more, row);
    }

    /** Postgres refuses to change data inside such a query, so the SQL of a signal file can only read. */
    public static String asJson(String sql) {
        return "SELECT to_json(found)::text FROM (" + sql + "\n) AS found";
    }

    /** False for a project above the area level, such as a whole district. Its path has an empty part. */
    public static boolean isWholePath(String path) {
        return !path.startsWith("/") && !path.contains("//");
    }

    /** Keeps the configured levels of "country|state|district|...". A missing level is an empty part. */
    private String areaPath(String codes) {
        if (!LEVELS.containsAll(properties.areaLevels())) throw new IllegalStateException("Unknown name in area-levels");
        String[] all = codes.split("\\|");
        return properties.areaLevels().stream().map(LEVELS::indexOf)
                .map(i -> (i < all.length ? all[i].replace('/', '-') : "") + "/").collect(Collectors.joining());
    }

    /** Runs one SELECT. It may use :tenant, :campaign, :salt and the times :day_start, :day_end, :replay_end in milliseconds. */
    public <T> List<T> query(String sql, RowMapper<T> row) {
        return query(sql, Map.of(), row);
    }

    /** The campaign day that every query is about, unless it brings times of its own. */
    public LocalDate day() {
        LocalDate other = otherDay.get();
        return other == null ? day.day() : other;
    }

    /** Everything that is read in here is about another day of the campaign. */
    void about(LocalDate date, Runnable reads) {
        otherDay.set(date);
        try {
            reads.run();
        } finally {
            otherDay.remove();
        }
    }

    /** What the analysis that runs on this thread reads, or null outside one. */
    public Window window() {
        return window.get();
    }

    /** Everything that is read in here belongs to this analysis. */
    void during(Window analysis, Runnable reads) {
        window.set(analysis);
        try {
            reads.run();
        } finally {
            window.remove();
        }
    }

    /** Reads by account in here take only the accounts of the workers with new records. */
    public <T> T onlyChanged(Supplier<T> read) {
        onlyChanged.set(true);
        try {
            return read.get();
        } finally {
            onlyChanged.remove();
        }
    }

    /** Waits until the shared database has had its rest after a failed read. */
    void awaitRest() throws InterruptedException {
        long left = Duration.between(Instant.now(), restUntil).toMillis();
        if (left > 0) Thread.sleep(left);
    }

    /** Midnight at the end of the campaign day that every query is about. */
    Instant dayEnd() {
        return Instant.ofEpochMilli((long) timesOf(day()).get("day_end"));
    }

    /** The values of :day_start, :day_end and :replay_end for a day of the campaign. An analysis on demand never reads past its own end. */
    public Map<String, Object> timesOf(LocalDate date) {
        Instant start = date.atStartOfDay(properties.timezone()).toInstant(), end = start.plus(day.replayLength());
        Instant limit = window.get() != null ? window.get().until() : day.analysedUntil();
        return Map.of("day_start", start.toEpochMilli(), "day_end", date.plusDays(1).atStartOfDay(properties.timezone()).toInstant().toEpochMilli(),
                "replay_end", (limit != null && limit.isBefore(end) ? limit : end).toEpochMilli());
    }

    /** The same, with values of the caller's own. */
    <T> List<T> query(String sql, Map<String, Object> more, RowMapper<T> row) {
        if (!properties.hasSource()) throw new IllegalStateException("Set DATABASE_URL, FIELDWATCH_TENANT, FIELDWATCH_CAMPAIGN and FIELDWATCH_DAY");
        if (properties.salt().length() < 16) throw new IllegalStateException("Set FIELDWATCH_SALT to 16 characters or more");
        Map<String, Object> values = new HashMap<>(timesOf(day()));
        values.putAll(Map.of("salt", properties.salt(), "tenant", properties.tenant(), "campaign", properties.campaign()));
        values.putAll(more);
        HikariDataSource source = pool();
        JdbcTemplate template = new JdbcTemplate(source);
        template.setFetchSize(tuning.fetchSize());
        JdbcClient db = JdbcClient.create(template);
        TransactionTemplate readOnly = new TransactionTemplate(new DataSourceTransactionManager(source));
        readOnly.setReadOnly(true);
        if (Instant.now().isBefore(restUntil)) throw new RestingException();
        try {
            // Set for this transaction only, because the server's pooler hands the connection to others afterwards.
            return readOnly.execute(tx -> {
                db.sql("SELECT set_config('search_path', ?, true), set_config('statement_timeout', ?, true)")
                        .param(schema() + ", public").param(tuning.statementTimeout().toMillis() + "ms").query().singleRow();
                return db.sql(sql).params(values).query(row).list();
            });
        } catch (DataAccessException | TransactionException e) {
            restUntil = Instant.now().plus(rest);
            throw e;
        }
    }

    /** Each state has its own schema, named after the first part of its tenant id. */
    private String schema() {
        String schema = properties.tenant().split("\\.")[0];
        if (!schema.matches("[a-z][a-z0-9_]*")) throw new IllegalStateException("FIELDWATCH_TENANT is not a valid tenant id");
        return schema;
    }

    // Not a Spring bean: a second DataSource bean would switch off the one for our own database.
    private synchronized HikariDataSource pool() {
        if (pool == null) pool = open(properties.databaseUrl(), tuning);
        return pool;
    }

    /** Opens a small pool from postgresql://user:password@host:port/database. Errors never show the address, it holds a password. */
    static HikariDataSource open(String url, TuningProperties.Hcm tuning) {
        Matcher m = URL.matcher(url.trim());
        if (!m.matches()) throw new IllegalStateException("DATABASE_URL must look like postgresql://user:password@host:5432/database");
        HikariDataSource pool = new HikariDataSource();
        pool.setPoolName("hcm");
        pool.setJdbcUrl("jdbc:postgresql://" + m.group(3) + (m.group(4) == null ? "" : m.group(4)));
        pool.setUsername(decode(m.group(1)));
        pool.setPassword(decode(m.group(2)));
        pool.addDataSourceProperty("prepareThreshold", "0"); // named statements do not survive a pooler
        pool.addDataSourceProperty("socketTimeout", String.valueOf(tuning.socketTimeout().toSeconds()));
        pool.setReadOnly(true);
        pool.setAutoCommit(false);
        // All teams share that database, so take few connections and give them back when idle.
        pool.setMaximumPoolSize(tuning.poolSize());
        pool.setMinimumIdle(0);
        pool.setIdleTimeout(tuning.idleTimeout().toMillis());
        pool.setConnectionTimeout(tuning.connectionTimeout().toMillis());
        return pool;
    }

    private static String decode(String part) {
        try {
            return UriUtils.decode(part, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            return part; // a plain % in the password
        }
    }

    @PreDestroy
    synchronized void close() {
        if (pool != null) pool.close();
    }
}
