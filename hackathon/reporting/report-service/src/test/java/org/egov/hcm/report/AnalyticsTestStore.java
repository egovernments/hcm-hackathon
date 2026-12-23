package org.egov.hcm.report;

import java.time.Duration;
import org.egov.hcm.report.adapter.clickhouse.ClickHouseAnalyticsStore;
import org.springframework.boot.test.util.TestPropertyValues;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.utility.MountableFile;

public class AnalyticsTestStore implements ApplicationContextInitializer<ConfigurableApplicationContext> {

    public static final String USER = "reader";
    public static final String PASSWORD = "reader";
    private static final int HTTP = 8123;

    @SuppressWarnings("resource")
    private static final class Holder {
        static final GenericContainer<?> CONTAINER = new GenericContainer<>("clickhouse/clickhouse-server:24.8-alpine")
                .withEnv("CLICKHOUSE_USER", "admin")
                .withEnv("CLICKHOUSE_PASSWORD", "admin")
                .withEnv("CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT", "1")
                .withCopyFileToContainer(MountableFile.forClasspathResource("analytics/seed.sql"),
                        "/docker-entrypoint-initdb.d/seed.sql")
                .withCopyFileToContainer(MountableFile.forClasspathResource("analytics/reports.sql"),
                        "/docker-entrypoint-initdb.d/reports.sql")
                .withCopyFileToContainer(MountableFile.forClasspathResource("analytics/tree.sql"),
                        "/docker-entrypoint-initdb.d/tree.sql")
                .withCopyFileToContainer(MountableFile.forClasspathResource("analytics/labels.sql"),
                        "/docker-entrypoint-initdb.d/labels.sql")
                .withExposedPorts(HTTP)
                .waitingFor(Wait.forHttp("/ping").forPort(HTTP).withStartupTimeout(Duration.ofMinutes(2)));

        static {
            CONTAINER.start();
        }
    }

    public static String host() {
        return Holder.CONTAINER.getHost();
    }

    public static int port() {
        return Holder.CONTAINER.getMappedPort(HTTP);
    }

    public static ClickHouseAnalyticsStore store(Duration queryTimeout, int maxResultRows) {
        return store(host(), port(), queryTimeout, maxResultRows);
    }

    public static ClickHouseAnalyticsStore store(String host, int port, Duration queryTimeout, int maxResultRows) {
        return new ClickHouseAnalyticsStore(host, port, false, "default", USER, PASSWORD, Duration.ofSeconds(2),
                queryTimeout, maxResultRows, 0, 3, Duration.ofSeconds(10));
    }

    public static ClickHouseAnalyticsStore oneAtATime(Duration maxQueueWait) {
        return new ClickHouseAnalyticsStore(host(), port(), false, "default", USER, PASSWORD, Duration.ofSeconds(2),
                Duration.ofSeconds(10), 5, 0, 1, maxQueueWait);
    }

    @Override
    public void initialize(ConfigurableApplicationContext context) {
        TestPropertyValues.of("report.analytics.host=" + host(), "report.analytics.port=" + port()).applyTo(context);
    }
}
