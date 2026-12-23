package org.egov.hcm.report.adapter.platformdb;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.validation.annotation.Validated;

@Component
@EnableConfigurationProperties(PlatformDirectory.Settings.class)
public class PlatformDirectory implements UserDirectoryPort, AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(PlatformDirectory.class);
    private static final String NAME = "[A-Za-z_][A-Za-z0-9_]*";
    private static final java.util.regex.Pattern SCHEMA = java.util.regex.Pattern.compile("[a-z][a-z0-9_]{0,62}");

    @Validated
    @ConfigurationProperties("report.platform-db")
    public record Settings(@NotBlank String url, @NotBlank String user, @NotNull String password,
            @Min(1) int poolMax, @NotNull Duration connectTimeout, @NotNull Duration queryTimeout,
            @NotNull @Pattern(regexp = NAME) String individualTable,
            @NotNull @Pattern(regexp = NAME) String employeeTable,
            @NotNull @Pattern(regexp = NAME) String jurisdictionTable,
            @NotNull @Pattern(regexp = NAME) String userTable,
            @NotNull @Pattern(regexp = NAME) String userRoleTable) {
    }

    private final Settings settings;
    private final HikariDataSource pool;
    private final JdbcClient jdbc;

    public PlatformDirectory(Settings settings) {
        this.settings = settings;
        HikariConfig config = new HikariConfig();
        config.setPoolName("platform-db");
        config.setJdbcUrl(settings.url());
        config.setUsername(settings.user());
        config.setPassword(settings.password());
        config.setReadOnly(true);
        config.setMaximumPoolSize(settings.poolMax());
        config.setMinimumIdle(0);
        config.setConnectionTimeout(settings.connectTimeout().toMillis());
        config.setInitializationFailTimeout(-1);
        config.addDataSourceProperty("options", "-c default_transaction_read_only=on -c statement_timeout="
                + settings.queryTimeout().toMillis());
        this.pool = new HikariDataSource(config);
        this.jdbc = JdbcClient.create(pool);
    }

    @Override
    public List<Jurisdiction> jurisdictions(String tenantId, String userUuid) {
        return read(tenantId, List.of(settings.individualTable(), settings.employeeTable(), settings.jurisdictionTable()),
                schema -> jdbc.sql("""
                        SELECT DISTINCT j.boundary, j.boundarytype
                        FROM %1$s.%2$s i
                        JOIN %1$s.%3$s e ON e.uuid = i.id AND e.tenantid = i.tenantid
                        JOIN %1$s.%4$s j ON j.employeeid = e.uuid AND j.tenantid = e.tenantid
                        WHERE i.useruuid = :user AND i.tenantid = :tenant AND i.isdeleted IS NOT TRUE
                          AND e.active AND j.isactive AND j.boundary <> ''
                        ORDER BY j.boundary""".formatted(schema, settings.individualTable(), settings.employeeTable(),
                                settings.jurisdictionTable()))
                        .params(Map.of("user", userUuid, "tenant", tenantId))
                        .query((rs, n) -> new Jurisdiction(rs.getString(1), rs.getString(2))).list());
    }

    @Override
    public List<String> roles(String tenantId, String userUuid) {
        return read(tenantId, List.of(settings.userTable(), settings.userRoleTable()),
                schema -> jdbc.sql("""
                        SELECT DISTINCT r.role_code
                        FROM %1$s.%2$s u
                        JOIN %1$s.%3$s r ON r.user_id = u.id AND r.user_tenantid = u.tenantid
                        WHERE u.uuid = CAST(:user AS character(36)) AND u.tenantid = :tenant AND u.active
                          AND r.role_tenantid = :tenant
                        ORDER BY r.role_code""".formatted(schema, settings.userTable(), settings.userRoleTable()))
                        .params(Map.of("user", userUuid, "tenant", tenantId))
                        .query(String.class).list());
    }

    private <T> List<T> read(String tenantId, List<String> tables, java.util.function.Function<String, List<T>> query) {
        if (tenantId == null || !SCHEMA.matcher(tenantId).matches()) {
            return List.of();
        }
        String schema = '"' + tenantId + '"';
        try {
            for (String table : tables) {
                if (!jdbc.sql("SELECT to_regclass(:name) IS NOT NULL").param("name", schema + "." + table)
                        .query(Boolean.class).single()) {
                    return List.of();
                }
            }
            return query.apply(schema);
        } catch (DataAccessException e) {
            log.warn("platform database unavailable cause={}", e.getClass().getSimpleName());
            throw new ReportException(ErrorCode.SCOPE_SOURCE_UNAVAILABLE, "Your access cannot be checked right now.",
                    "Try again in a few minutes.", Map.of());
        }
    }

    @Override
    public void close() {
        pool.close();
    }
}
