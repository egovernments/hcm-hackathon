package org.egov.fieldwatch.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

/** Who may sign in, and with which password. All names and passwords are made up. */
class UserDirectoryTest {
    private static final String TEAM = hash("team-password");
    private static final String OWN = hash("own-password");
    private final Assignments assignments = mock(Assignments.class);

    private static String hash(String password) {
        return new BCryptPasswordEncoder(4).encode(password);
    }

    @BeforeEach
    void threePeople() {
        when(assignments.of("tester")).thenReturn(List.of(new Viewer.Area("d1/b1/", 1)));
        when(assignments.of("cm")).thenReturn(List.of(new Viewer.Area("d1/", 3)));
        when(assignments.of("admin")).thenReturn(List.of(new Viewer.Area("d1/", 3)));
    }

    private UserDirectory with(boolean demo, String demoHash, String... users) {
        AuthProperties auth = new AuthProperties(List.of(users), Duration.ofHours(12), 5, Duration.ofMinutes(30), List.of());
        return new UserDirectory(auth, new DemoProperties(demo, demoHash, "", List.of()), assignments);
    }

    @Test
    void theTestLoginCanHaveItsOwnPassword() {
        // The way to publish the tester's password without opening every other demo user.
        UserDirectory users = with(true, TEAM, "tester:" + OWN);
        assertThat(users.passwordMatches("tester", "own-password")).isTrue();
        assertThat(users.passwordMatches("cm", "own-password")).isFalse();
        assertThat(users.passwordMatches("tester", "team-password")).isFalse();
        assertThat(users.passwordMatches("cm", "team-password")).isTrue();
    }

    @Test
    void theDemoPasswordWorksOnlyWhileTheDemoIsOn() {
        assertThat(with(true, TEAM).passwordMatches("tester", "team-password")).isTrue();
        UserDirectory off = with(false, TEAM, "admin:" + OWN);
        assertThat(off.passwordMatches("tester", "team-password")).isFalse();
        assertThat(off.exists("tester")).isFalse();
        assertThat(off.passwordMatches("admin", "own-password")).isTrue();
    }

    @Test
    void anUnknownNameNeverSignsIn() {
        UserDirectory users = with(true, TEAM);
        for (String password : List.of("team-password", "not-a-real-password", "")) {
            assertThat(users.passwordMatches("ghost", password)).isFalse();
        }
        assertThat(users.exists("ghost")).isFalse();
    }

    @Test
    void badEntriesAreRefusedWithoutShowingThem() {
        assertThatThrownBy(() -> with(false, "", "s1:plain-password")).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("user 's1'").hasMessageNotContaining("plain-password");
        assertThatThrownBy(() -> with(false, "", "s 1:" + OWN)).hasMessageEndingWith("user '?'.").hasMessageNotContaining(OWN);
        assertThatThrownBy(() -> with(false, "", "s1")).hasMessageContaining("user_id:bcrypt_hash");
        assertThatThrownBy(() -> with(false, "", "s1:" + OWN, "s1:" + TEAM)).hasMessageContaining("listed twice");
        for (String wrong : List.of("", "plain-password")) {
            assertThatThrownBy(() -> with(true, wrong)).hasMessageContaining("FIELDWATCH_DEMO_PASSWORD_HASH");
        }
    }

    @Test
    void spacesAndATrailingCommaAreFine() {
        assertThat(with(false, "", " admin:" + OWN + " ", "").passwordMatches("admin", "own-password")).isTrue();
    }
}
