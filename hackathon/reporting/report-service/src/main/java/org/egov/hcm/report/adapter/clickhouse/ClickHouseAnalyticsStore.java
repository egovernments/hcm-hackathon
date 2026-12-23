package org.egov.hcm.report.adapter.clickhouse;

import com.clickhouse.client.api.ClickHouseException;
import com.clickhouse.client.api.Client;
import com.clickhouse.client.api.ClientFaultCause;
import com.clickhouse.client.api.ServerException;
import com.clickhouse.client.api.data_formats.ClickHouseBinaryFormatReader;
import com.clickhouse.client.api.enums.Protocol;
import com.clickhouse.client.api.query.QueryResponse;
import com.clickhouse.client.api.query.QuerySettings;
import java.time.Duration;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Predicate;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class ClickHouseAnalyticsStore implements AnalyticsStorePort, AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(ClickHouseAnalyticsStore.class);
    private static final Set<String> RESERVED = Set.of("tenant_id", "context_id", "campaign_number", "scope_codes", "scope_level", "user_id");
    private static final List<String> COMMENTS = List.of("--", "/*", "#");
    private static final Set<Integer> UNAVAILABLE = Set.of(159, 160, 201, 202, 203, 209, 210, 241, 394);

    private final Client client;
    private final Map<Lookup, String> lookups = new ConcurrentHashMap<>();
    private final Duration queryTimeout;
    private final Duration waitTimeout;
    private final int maxResultRows;
    private final Semaphore slots;
    private final Duration maxQueueWait;

    public ClickHouseAnalyticsStore(@Value("${report.analytics.host}") String host,
            @Value("${report.analytics.port}") int port,
            @Value("${report.analytics.secure}") boolean secure,
            @Value("${report.analytics.database}") String database,
            @Value("${report.analytics.username}") String username,
            @Value("${report.analytics.password}") String password,
            @Value("${report.analytics.connect-timeout}") Duration connectTimeout,
            @Value("${report.analytics.query-timeout}") Duration queryTimeout,
            @Value("${report.analytics.max-result-rows}") int maxResultRows,
            @Value("${report.analytics.retries}") int retries,
            @Value("${report.analytics.max-concurrent}") int maxConcurrent,
            @Value("${report.analytics.max-queue-wait}") Duration maxQueueWait) {
        if (maxConcurrent < 1) {
            throw new IllegalStateException("report.analytics.max-concurrent must be at least 1");
        }
        this.slots = new Semaphore(maxConcurrent, true);
        this.maxQueueWait = maxQueueWait;
        this.queryTimeout = queryTimeout;
        this.waitTimeout = queryTimeout.plus(connectTimeout);
        this.maxResultRows = maxResultRows;
        this.client = new Client.Builder()
                .addEndpoint(Protocol.HTTP, host, port, secure)
                .setDefaultDatabase(database)
                .setUsername(username)
                .setPassword(password)
                .setConnectTimeout(connectTimeout.toMillis(), ChronoUnit.MILLIS)
                .setConnectionRequestTimeout(connectTimeout.toMillis(), ChronoUnit.MILLIS)
                .setSocketTimeout(waitTimeout.toMillis(), ChronoUnit.MILLIS)
                .setMaxRetries(retries)
                .retryOnFailures(ClientFaultCause.NoHttpResponse, ClientFaultCause.ConnectTimeout,
                        ClientFaultCause.ConnectionRequestTimeout)
                .build();
    }

    @Override
    public long stream(ResolvedScope scope, String sql, Map<String, Object> params, Predicate<Map<String, Object>> row) {
        return run(sql, scoped(scope, sql, params), row);
    }

    @Override
    public List<Map<String, Object>> list(ResolvedScope scope, String sql, Map<String, Object> params) {
        return collect(sql, scoped(scope, sql, params));
    }

    @Override
    public void register(Lookup lookup, String sql) {
        require(sql, TENANT);
        String registered = lookups.putIfAbsent(lookup, sql);
        if (registered != null && !registered.equals(sql)) {
            throw new IllegalStateException("lookup " + lookup + " is already registered with other SQL");
        }
    }

    @Override
    public List<Map<String, Object>> lookup(Lookup lookup, Caller caller, Map<String, Object> params) {
        String sql = lookups.get(lookup);
        if (sql == null) {
            throw new IllegalStateException("lookup " + lookup + " is not registered");
        }
        Map<String, Object> bound = bind(sql, params);
        bound.put("tenant_id", caller.tenantId());
        if (sql.contains(USER)) {
            if (caller.userUuid() == null) {
                throw new IllegalArgumentException("lookup " + lookup + " needs a user");
            }
            bound.put("user_id", caller.userUuid());
        }
        if (sql.contains(CONTEXT)) {
            if (caller.contextId() == null) {
                throw new IllegalArgumentException("lookup " + lookup + " needs a context");
            }
            bound.put("context_id", caller.contextId());
        }
        return collect(sql, bound);
    }

    private static Map<String, Object> scoped(ResolvedScope scope, String sql, Map<String, Object> params) {
        require(sql, TENANT, SCOPE_CODES);
        if (!sql.contains(CONTEXT) && !sql.contains(CAMPAIGN)) {
            throw new IllegalArgumentException("analytics query refused: it does not use " + CONTEXT + " or " + CAMPAIGN);
        }
        Map<String, Object> bound = bind(sql, params);
        bound.put("tenant_id", scope.tenantId());
        if (sql.contains(CONTEXT)) {
            bound.put("context_id", scope.contextId());
        }
        if (sql.contains(CAMPAIGN)) {
            if (scope.campaign() == null || scope.campaign().number() == null || scope.campaign().number().isBlank()) {
                throw new IllegalStateException("analytics query refused: the campaign has no number");
            }
            bound.put("campaign_number", scope.campaign().number());
        }
        bound.put("scope_codes", scope.codes());
        if (sql.contains(SCOPE_LEVEL)) {
            bound.put("scope_level", scope.level());
        }
        return bound;
    }

    private static void require(String sql, String... placeholders) {
        for (String placeholder : placeholders) {
            if (!sql.contains(placeholder)) {
                throw new IllegalArgumentException("analytics query refused: it does not use " + placeholder);
            }
        }
        if (COMMENTS.stream().anyMatch(sql::contains)) {
            throw new IllegalArgumentException("analytics query refused: it contains a comment");
        }
    }

    private static Map<String, Object> bind(String sql, Map<String, Object> params) {
        Map<String, Object> bound = new HashMap<>();
        params.forEach((name, value) -> {
            if (RESERVED.contains(name)) {
                throw new IllegalArgumentException("analytics query refused: " + name + " is bound by the client");
            }
            if (!sql.contains("{" + name + ":")) {
                throw new IllegalArgumentException("analytics query refused: " + name + " is not used");
            }
            bound.put(name, value);
        });
        return bound;
    }

    private List<Map<String, Object>> collect(String sql, Map<String, Object> params) {
        List<Map<String, Object>> rows = new ArrayList<>();
        run(sql, params, row -> {
            if (rows.size() == maxResultRows) {
                throw new IllegalStateException("analytics result is above report.analytics.max-result-rows");
            }
            return rows.add(row);
        });
        return rows;
    }

    private long run(String sql, Map<String, Object> params, Predicate<Map<String, Object>> row) {
        String queryId = UUID.randomUUID().toString();
        try {
            if (!slots.tryAcquire(maxQueueWait.toMillis(), TimeUnit.MILLISECONDS)) {
                throw failure(new TimeoutException(), queryId);
            }
        } catch (InterruptedException e) {
            throw failure(e, queryId);
        }
        try {
            return send(queryId, sql, params, row);
        } finally {
            slots.release();
        }
    }

    private long send(String queryId, String sql, Map<String, Object> params, Predicate<Map<String, Object>> row) {
        QuerySettings settings = new QuerySettings().setQueryId(queryId)
                .setMaxExecutionTime(Math.toIntExact(queryTimeout.toSeconds())).serverSetting("readonly", "2");
        long count = 0;
        try (QueryResponse response = client.query(sql, params, settings).get(waitTimeout.toMillis(), TimeUnit.MILLISECONDS);
                ClickHouseBinaryFormatReader reader = client.newBinaryFormatReader(response)) {
            while (reader.hasNext()) {
                count++;
                // The reader reuses one map for every row.
                if (!row.test(Collections.unmodifiableMap(new LinkedHashMap<>(reader.next())))) {
                    break;
                }
            }
            return count;
        } catch (Exception e) {
            if (e instanceof RuntimeException own && !(e instanceof ClickHouseException)) {
                throw own;
            }
            throw failure(e, queryId);
        }
    }

    private static RuntimeException failure(Exception e, String queryId) {
        if (e instanceof InterruptedException) {
            Thread.currentThread().interrupt();
        }
        ServerException server = serverCause(e);
        if (server != null && !UNAVAILABLE.contains(server.getCode())) {
            log.error("analytics query failed queryId={} code={}", queryId, server.getCode());
            return new IllegalStateException("analytics query failed with code " + server.getCode());
        }
        log.warn("analytics store unavailable queryId={} code={} cause={}", queryId,
                server == null ? "none" : server.getCode(), e.getClass().getSimpleName());
        return new ReportException(ErrorCode.ANALYTICS_UNAVAILABLE, "Report data is not available right now.",
                "Try again in a few minutes.", Map.of());
    }

    private static ServerException serverCause(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof ServerException server) {
                return server;
            }
        }
        return null;
    }

    @Override
    public void close() {
        client.close();
    }
}
