package org.egov.fieldwatch.engine;

import com.zaxxer.hikari.HikariDataSource;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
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
    private static final List<String> LEVELS =
            List.of("one", "two", "three", "four", "five", "six", "seven", "eight", "nine");
    private static final Pattern URL = Pattern.compile("postgres(?:ql)?://([^:/@]+):(.*)@([^/@?]+/[^?]+)(\\?.*)?");

    private final FieldWatchProperties properties;
    private final CampaignDay day;
    /** All teams share that database, so it gets a rest after a failed read. */
    Duration rest = Duration.ofMinutes(1);
    private volatile Instant restUntil = Instant.MIN;
    private HikariDataSource pool;
    private Map<String, String> areas;

    HcmDatabase(FieldWatchProperties properties, CampaignDay day) {
        this.properties = properties;
        this.day = day;
    }

    /** SQL that hashes an id column inside the database. Never select a real id. */
    public static String hashed(String column, String prefix) {
        return "'" + prefix + "-' || upper(left(encode(sha256(convert_to(" + column + " || :salt, 'UTF8')), 'hex'), 10))";
    }

    /** The area path of every project in the campaign, by project id. A row of any other project is not ours. */
    public synchronized Map<String, String> areas() {
        if (areas == null) {
            Map<String, String> found = new HashMap<>();
            query(AREAS, (rs, n) -> found.put(rs.getString("id"), areaPath(rs.getString("codes"))));
            if (found.isEmpty()) throw new IllegalStateException("No projects found for FIELDWATCH_CAMPAIGN in FIELDWATCH_TENANT");
            areas = Map.copyOf(found);
        }
        return areas;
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
        if (!properties.hasSource()) throw new IllegalStateException("Set DATABASE_URL, FIELDWATCH_TENANT, FIELDWATCH_CAMPAIGN and FIELDWATCH_DAY");
        if (properties.salt().length() < 16) throw new IllegalStateException("Set FIELDWATCH_SALT to 16 characters or more");
        Map<String, Object> values = Map.of("salt", properties.salt(), "tenant", properties.tenant(),
                "campaign", properties.campaign(), "day_start", day.start().toEpochMilli(),
                "day_end", properties.day().plusDays(1).atStartOfDay(properties.timezone()).toInstant().toEpochMilli(),
                "replay_end", day.end().toEpochMilli());
        HikariDataSource source = pool();
        JdbcTemplate template = new JdbcTemplate(source);
        template.setFetchSize(20_000);
        JdbcClient db = JdbcClient.create(template);
        TransactionTemplate readOnly = new TransactionTemplate(new DataSourceTransactionManager(source));
        readOnly.setReadOnly(true);
        if (Instant.now().isBefore(restUntil)) throw new IllegalStateException("The last read from HCM's database failed, waiting before the next");
        try {
            // Set for this transaction only, because the server's pooler hands the connection to others afterwards.
            return readOnly.execute(tx -> {
                db.sql("SELECT set_config('search_path', ?, true), set_config('statement_timeout', '60s', true)")
                        .param(schema() + ", public").query().singleRow();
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
        if (pool == null) pool = open(properties.databaseUrl());
        return pool;
    }

    /** Opens a small pool from postgresql://user:password@host:port/database. Errors never show the address, it holds a password. */
    static HikariDataSource open(String url) {
        Matcher m = URL.matcher(url.trim());
        if (!m.matches()) throw new IllegalStateException("DATABASE_URL must look like postgresql://user:password@host:5432/database");
        HikariDataSource pool = new HikariDataSource();
        pool.setPoolName("hcm");
        pool.setJdbcUrl("jdbc:postgresql://" + m.group(3) + (m.group(4) == null ? "" : m.group(4)));
        pool.setUsername(decode(m.group(1)));
        pool.setPassword(decode(m.group(2)));
        pool.addDataSourceProperty("prepareThreshold", "0"); // named statements do not survive a pooler
        pool.addDataSourceProperty("socketTimeout", "90"); // longer than statement_timeout, for a connection that was cut silently
        pool.setReadOnly(true);
        pool.setAutoCommit(false);
        // The whole team shares 20 connections, so take few and give them back when idle.
        pool.setMaximumPoolSize(2);
        pool.setMinimumIdle(0);
        pool.setIdleTimeout(30_000);
        pool.setConnectionTimeout(15_000);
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
