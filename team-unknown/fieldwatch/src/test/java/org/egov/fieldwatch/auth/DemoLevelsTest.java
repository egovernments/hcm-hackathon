package org.egov.fieldwatch.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.List;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.Test;

/** The optional FIELDWATCH_DEMO_LEVELS and FIELDWATCH_ROLES settings. Made-up area paths. */
class DemoLevelsTest {
    private static final String PATH = "s1/d1/b1/a1/";

    static DemoSupervisors with(List<String> demoLevels) {
        FieldWatchProperties fieldwatch = new FieldWatchProperties(null, null, null, null, null,
                List.of("two", "three", "four", "five"), List.of(), 0, 0, null);
        return new DemoSupervisors(new DemoProperties(true, "", "", demoLevels), fieldwatch, null);
    }

    @Test
    void unsetKeepsTheDefault() {
        DemoSupervisors demo = with(List.of());
        assertThat(demo.block(PATH)).isEqualTo("s1/d1/b1/");
        assertThat(demo.district(PATH)).isEqualTo("s1/");
    }

    @Test
    void aMissingLevelDoesNotWidenTheArea() {
        DemoSupervisors demo = with(List.of());
        assertThat(demo.block("d1/b1//")).isEqualTo("d1/b1/"); // not the whole of d1
        assertThat(demo.district("d1/b1//")).isEqualTo("d1/");
        assertThat(demo.block("d1/")).isEqualTo("d1/");
        assertThat(demo.block("///")).isEqualTo("//"); // a project above every level: its own area, and no crash
        assertThat(demo.district("///")).isEqualTo("/");
    }

    @Test
    void namedLevelsCutThePathThere() {
        DemoSupervisors demo = with(List.of("four", "three"));
        assertThat(demo.block(PATH)).isEqualTo("s1/d1/b1/");
        assertThat(demo.district(PATH)).isEqualTo("s1/d1/");
        assertThat(with(List.of("three", "two")).block(PATH)).isEqualTo("s1/d1/");
    }

    @Test
    void refusesLevelsThatDoNotFit() {
        assertThatThrownBy(() -> with(List.of("three", "four"))).hasMessageContaining("FIELDWATCH_DEMO_LEVELS");
        assertThatThrownBy(() -> with(List.of("six", "three"))).hasMessageContaining("FIELDWATCH_DEMO_LEVELS");
        assertThatThrownBy(() -> with(List.of("four"))).hasMessageContaining("FIELDWATCH_DEMO_LEVELS");
    }

    @Test
    void rolesFollowTheLevel() {
        AuthProperties auth = new AuthProperties(List.of(), Duration.ofHours(12), 5, Duration.ofMinutes(30),
                List.of("FIELD_SUPERVISOR", "DISTRICT_SUPERVISOR", "NATIONAL_SUPERVISOR"));
        assertThat(auth.roleOf(1)).isEqualTo("FIELD_SUPERVISOR");
        assertThat(auth.roleOf(3)).isEqualTo("NATIONAL_SUPERVISOR");
        assertThat(auth.roleOf(4)).isEqualTo("LEVEL_4");
    }
}
