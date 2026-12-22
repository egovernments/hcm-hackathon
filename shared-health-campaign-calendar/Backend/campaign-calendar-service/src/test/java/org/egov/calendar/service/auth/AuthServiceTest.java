package org.egov.calendar.service.auth;

import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.UserRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.TelemetryService;
import org.egov.calendar.service.audit.AuditLog;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class AuthServiceTest {

    private final GoogleTokenVerifier google = mock(GoogleTokenVerifier.class);
    private final SessionTokens sessions = mock(SessionTokens.class);
    private final UserRepository users = mock(UserRepository.class);
    private final TelemetryService telemetry = mock(TelemetryService.class);
    private final AuditLog auditLog = mock(AuditLog.class);
    private final AuthService service = new AuthService(google, sessions, users, telemetry, auditLog);

    private static final UUID ID = UUID.randomUUID();

    private static User user(long created, long lastLogin) {
        return new User(ID, "google-sub-1", "partner@example.org", "Partner One", null, created, lastLogin);
    }

    @Test
    void signInIsRefusedWhenGoogleIsNotSetUp() {
        when(google.enabled()).thenReturn(false);

        assertThatThrownBy(() -> service.signIn("token"))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.GOOGLE_SIGN_IN_OFF);
                    assertThat(e.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                });
        verifyNoInteractions(users);
    }

    @Test
    void aGoogleTokenThatDoesNotCheckOutIs401() {
        when(google.enabled()).thenReturn(true);
        when(google.verify("bad")).thenReturn(null);

        assertThatThrownBy(() -> service.signIn("bad"))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.GOOGLE_TOKEN_INVALID);
                    assertThat(e.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED);
                });
        verifyNoInteractions(users);
    }

    @Test
    void firstSignInKeepsThePartnerAndAuditsOnlyTheirId() {
        when(google.enabled()).thenReturn(true);
        when(google.verify("good")).thenReturn(new GoogleTokenVerifier.GoogleUser("google-sub-1",
                "partner@example.org", "  Partner One  "));
        when(users.signedIn(eq("google-sub-1"), eq("partner@example.org"), eq("Partner One"), anyLong()))
                .thenReturn(user(100L, 100L));
        SessionTokens.Issued issued = new SessionTokens.Issued("calendar-token", 999L);
        when(sessions.issue(ID)).thenReturn(issued);

        AuthService.SignedIn signedIn = service.signIn("good");

        assertThat(signedIn.user().id()).isEqualTo(ID);
        assertThat(signedIn.token()).isEqualTo(issued);
        verify(auditLog).record(eq(AuditLog.PARTNER_USER), eq(ID.toString()), eq(AuditLog.SIGNED_UP),
                eq(java.util.Map.of()), any(), any(), any());
        verify(telemetry).record(any(), eq(TelemetryService.PARTNER_SIGNED_IN), any(), any(), any(),
                eq(java.util.Map.of("firstTime", true)));
    }

    @Test
    void laterSignInsAreNotAuditedAgain() {
        when(google.enabled()).thenReturn(true);
        when(google.verify("good")).thenReturn(new GoogleTokenVerifier.GoogleUser("google-sub-1",
                "partner@example.org", "Partner One"));
        when(users.signedIn(anyString(), anyString(), anyString(), anyLong())).thenReturn(user(100L, 200L));
        when(sessions.issue(ID)).thenReturn(new SessionTokens.Issued("calendar-token", 999L));

        service.signIn("good");

        verify(auditLog, never()).record(any(), any(), any(), any(), any(), any(), any());
        verify(telemetry).record(any(), eq(TelemetryService.PARTNER_SIGNED_IN), any(), any(), any(),
                eq(java.util.Map.of("firstTime", false)));
    }

    @Test
    void noHeaderOrANonBearerHeaderMeansNobody() {
        assertThat(service.userFrom(null)).isEmpty();
        assertThat(service.userFrom("  ")).isEmpty();
        assertThat(service.userFrom("Basic abc")).isEmpty();
        verifyNoInteractions(sessions);
    }

    @Test
    void aTokenThatIsNotTheCalendarsMeansNobody() {
        when(sessions.read("digit-token")).thenReturn(new SessionTokens.NotOurs());

        assertThat(service.userFrom("Bearer digit-token")).isEmpty();
    }

    @Test
    void aGoodTokenGivesThePartnerAndBearerIsCaseInsensitive() {
        when(sessions.read("calendar-token")).thenReturn(new SessionTokens.Good(ID));
        when(users.findById(ID)).thenReturn(Optional.of(user(1L, 2L)));

        assertThat(service.userFrom("bearer  calendar-token ")).map(User::id).contains(ID);
    }

    @Test
    void aBadTokenOrAGoneUserIs401() {
        when(sessions.read("bad")).thenReturn(new SessionTokens.Bad());
        when(sessions.read("orphan")).thenReturn(new SessionTokens.Good(ID));
        when(users.findById(ID)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.userFrom("Bearer bad"))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.AUTH_TOKEN_INVALID));
        assertThatThrownBy(() -> service.userFrom("Bearer orphan"))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED));
    }

    @Test
    void requiredSaysSignInFirstWhenNobodyIsSignedIn() {
        assertThatThrownBy(() -> service.required(null))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.SIGN_IN_REQUIRED));
    }

    @Test
    void organisationIsTrimmedAndMustBePresentAndShort() {
        User u = user(1L, 1L);
        when(users.findById(ID)).thenReturn(Optional.of(u));

        service.setOrganisation(u, "  Malaria Consortium ");
        verify(users).setOrganisation(ID, "Malaria Consortium");

        assertThatThrownBy(() -> service.setOrganisation(u, " "))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_FIELD_LENGTH));
        assertThatThrownBy(() -> service.setOrganisation(u, "x".repeat(257)))
                .isInstanceOf(CustomException.class);
    }
}
