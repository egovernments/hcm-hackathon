package org.egov.hcm.report.adapter.platformdb;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.egov.hcm.report.TestPlatformDb;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.UserDirectoryPort.Jurisdiction;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

class PlatformDirectoryTests {

    private static final PlatformDirectory DIRECTORY = TestPlatformDb.directory(TestPlatformDb.url());

    @AfterAll
    static void close() {
        DIRECTORY.close();
    }

    @Test
    void readsActiveJurisdictionsOfTheTenantOnly() {
        assertThat(DIRECTORY.jurisdictions("north", TestPlatformDb.DISTRICT_USER)).containsExactly(new Jurisdiction("N_D1", "LGA"));
        assertThat(DIRECTORY.jurisdictions("south", TestPlatformDb.SOUTH_UNMAPPED_USER)).containsExactly(new Jurisdiction("S_LAND", "Country"));
        assertThat(DIRECTORY.jurisdictions("south", TestPlatformDb.DISTRICT_USER)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {TestPlatformDb.INACTIVE_USER, TestPlatformDb.USER_WITHOUT_HRMS, "' OR 1=1 --"})
    void findsNothingWithoutAnActiveEmployee(String user) {
        assertThat(DIRECTORY.jurisdictions("north", user)).isEmpty();
    }

    @Test
    void readsActiveRolesOfTheTenantOnly() {
        assertThat(DIRECTORY.roles("north", TestPlatformDb.DISTRICT_USER)).containsExactly("DISTRICT_SUPERVISOR");
        assertThat(DIRECTORY.roles("north", TestPlatformDb.INACTIVE_USER)).isEmpty();
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "missing", "bare", "north\"; DROP SCHEMA south; --", "North", "a.b"})
    void unknownOrUnsafeTenantFindsNothing(String tenant) {
        assertThat(DIRECTORY.jurisdictions(tenant, TestPlatformDb.TOP_USER)).isEmpty();
        assertThat(DIRECTORY.roles(tenant, TestPlatformDb.TOP_USER)).isEmpty();
    }

    @Test
    void answersUnavailableWhenTheDatabaseIsDown() {
        try (PlatformDirectory down = TestPlatformDb.directory("jdbc:postgresql://127.0.0.1:9/none")) {
            assertThatThrownBy(() -> down.jurisdictions("north", TestPlatformDb.TOP_USER))
                    .isInstanceOfSatisfying(ReportException.class,
                            e -> assertThat(e.code()).isEqualTo(ErrorCode.SCOPE_SOURCE_UNAVAILABLE));
        }
    }
}
