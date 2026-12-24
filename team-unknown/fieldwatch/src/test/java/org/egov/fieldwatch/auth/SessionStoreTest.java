package org.egov.fieldwatch.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class SessionStoreTest {
    private final Clock clock = mock(Clock.class);
    private final SessionStore sessions = new SessionStore(
            new AuthProperties(List.of(), Duration.ofHours(12), 5, Duration.ofMinutes(30), List.of()), clock);
    private Instant now = Instant.parse("2026-12-22T10:00:00Z");

    @BeforeEach
    void start() {
        when(clock.instant()).thenAnswer(call -> now);
    }

    @Test
    void aTokenLastsTwelveHoursAndNotLonger() {
        String token = sessions.open("s1").token();
        now = now.plus(Duration.ofHours(12)).minusSeconds(1);
        assertThat(sessions.find(token)).get().extracting(SessionStore.Session::userId).isEqualTo("s1");
        now = now.plusSeconds(1);
        assertThat(sessions.find(token)).isEmpty();
    }

    /** Otherwise a manager who goes from one campaign to another would never have to sign in again. */
    @Test
    void goingOnToAnotherCampaignDoesNotMakeTheSignInLonger() {
        Instant until = sessions.open("cm").expiresAt();
        now = now.plus(Duration.ofHours(11));
        String token = sessions.open("cm", until).token();
        now = now.plus(Duration.ofMinutes(59));
        assertThat(sessions.find(token)).isPresent();
        now = now.plus(Duration.ofMinutes(1));
        assertThat(sessions.find(token)).isEmpty();
    }

    @Test
    void signingOutEndsOnlyThatToken() {
        String phone = sessions.open("s1").token();
        String laptop = sessions.open("s1").token();
        assertThat(phone).isNotEqualTo(laptop).hasSizeGreaterThan(40);
        sessions.close(phone);
        assertThat(sessions.find(phone)).isEmpty();
        assertThat(sessions.find(laptop)).isPresent();
    }

    @Test
    void theFifthWrongPasswordLocksForThirtyMinutes() {
        for (int i = 0; i < 4; i++) sessions.recordFailure("s1");
        assertThat(sessions.isLockedOut("s1")).isFalse();
        sessions.recordFailure("s1");
        assertThat(sessions.isLockedOut("s1")).isTrue();
        assertThat(sessions.isLockedOut("s2")).isFalse();
        now = now.plus(Duration.ofMinutes(30));
        assertThat(sessions.isLockedOut("s1")).isFalse();
    }

    @Test
    void afterALockTheCountStartsAgain() {
        for (int i = 0; i < 5; i++) sessions.recordFailure("s1");
        now = now.plus(Duration.ofMinutes(31));
        sessions.recordFailure("s1");
        assertThat(sessions.isLockedOut("s1")).isFalse();
    }

    @Test
    void theRightPasswordClearsTheCount() {
        for (int i = 0; i < 4; i++) sessions.recordFailure("s1");
        sessions.clearFailures("s1");
        sessions.recordFailure("s1");
        assertThat(sessions.isLockedOut("s1")).isFalse();
    }

    @Test
    void anotherPersonSigningInDoesNotSignMeOut() {
        String mine = sessions.open("s1").token();
        now = now.plus(Duration.ofHours(1));
        String theirs = sessions.open("s2").token();
        assertThat(sessions.find(mine)).get().extracting(SessionStore.Session::userId).isEqualTo("s1");
        assertThat(sessions.find(theirs)).get().extracting(SessionStore.Session::userId).isEqualTo("s2");
    }
}
