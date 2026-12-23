package org.egov.hcm.report;

import java.time.Duration;
import org.egov.hcm.report.adapter.platformdb.PlatformDirectory;
import org.testcontainers.postgresql.PostgreSQLContainer;

public final class TestPlatformDb {

    public static final String TOP_USER = "00000000-0000-4000-8000-000000000001";
    public static final String DISTRICT_USER = "00000000-0000-4000-8000-000000000002";
    public static final String INACTIVE_USER = "00000000-0000-4000-8000-000000000003";
    public static final String USER_WITHOUT_HRMS = "00000000-0000-4000-8000-000000000004";
    public static final String TOP_FACILITY_USER = "00000000-0000-4000-8000-000000000005";
    public static final String ELSEWHERE_USER = "00000000-0000-4000-8000-000000000006";
    public static final String STATE_AND_DISTRICT_USER = "00000000-0000-4000-8000-000000000007";
    public static final String TWO_DISTRICTS_USER = "00000000-0000-4000-8000-000000000008";
    public static final String SOUTH_UNMAPPED_USER = "00000000-0000-4000-8000-000000000101";

    private static final PostgreSQLContainer CONTAINER = new PostgreSQLContainer("postgres:17-alpine")
            .withInitScript("platform/directory.sql");

    static {
        CONTAINER.start();
    }

    private TestPlatformDb() {
    }

    public static String url() {
        return CONTAINER.getJdbcUrl();
    }

    public static String user() {
        return CONTAINER.getUsername();
    }

    public static String password() {
        return CONTAINER.getPassword();
    }

    public static PlatformDirectory directory(String url) {
        return new PlatformDirectory(new PlatformDirectory.Settings(url, user(), password(), 2, Duration.ofSeconds(1),
                Duration.ofSeconds(5), "individual", "eg_hrms_employee", "eg_hrms_jurisdiction", "eg_user", "eg_userrole_v1"));
    }
}
