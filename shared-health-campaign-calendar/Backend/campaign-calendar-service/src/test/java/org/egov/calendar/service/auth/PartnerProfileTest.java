package org.egov.calendar.service.auth;

import org.egov.calendar.domain.OrganisationType;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.UserRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.TelemetryService;
import org.egov.calendar.service.audit.AuditLog;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** The partner's profile: organisation and organisation type. */
class PartnerProfileTest {

    private static final UUID ID = UUID.randomUUID();

    private final UserRepository users = mock(UserRepository.class);
    private final AuditLog auditLog = mock(AuditLog.class);
    private final AuthService service = new AuthService(mock(GoogleTokenVerifier.class), mock(SessionTokens.class), users,
            mock(TelemetryService.class), auditLog);

    private static User partner(String organisation, String type) {
        return new User(ID, "sub", "p@example.org", "Partner", organisation, 1L, 1L, type);
    }

    @Test
    void typeCodesMatchHoweverTheyAreWritten() {
        assertThat(OrganisationType.of("ngo")).contains(OrganisationType.NGO);
        assertThat(OrganisationType.of(" un-agency ")).contains(OrganisationType.UN_AGENCY);
        assertThat(OrganisationType.of("Research")).contains(OrganisationType.RESEARCH);
        assertThat(OrganisationType.of("Ministry of health")).isEmpty();
        assertThat(OrganisationType.of(null)).isEmpty();
        assertThat(OrganisationType.codes()).isEqualTo("NGO, GOVERNMENT, UN_AGENCY, DONOR, RESEARCH, OTHER");
    }

    @SuppressWarnings("unchecked")
    @Test
    void theTypeIsSavedAsItsCodeAndAudited() {
        User before = partner("Malaria Consortium", null);
        when(users.findById(ID)).thenReturn(Optional.of(partner("Malaria Consortium", "NGO")));

        User after = service.updateProfile(before, null, "ngo");

        assertThat(after.organisationType()).isEqualTo("NGO");
        verify(users).setOrganisationType(ID, "NGO");
        verify(users, never()).setOrganisation(any(), anyString());
        ArgumentCaptor<Map<String, Object>> changes = ArgumentCaptor.forClass(Map.class);
        verify(auditLog).record(eq(AuditLog.PARTNER_USER), eq(ID.toString()), eq(AuditLog.UPDATED), changes.capture(), any(),
                any(), any());
        assertThat(changes.getValue()).containsOnlyKeys("organisationType");
    }

    @Test
    void bothCanBeSetTogether() {
        when(users.findById(ID)).thenReturn(Optional.of(partner("PSI", "NGO")));

        service.updateProfile(partner(null, null), " PSI ", "NGO");

        verify(users).setOrganisation(ID, "PSI");
        verify(users).setOrganisationType(ID, "NGO");
    }

    @Test
    void everyProblemIsReportedAtOnce() {
        assertThatThrownBy(() -> service.updateProfile(partner(null, null), " ", "SHOP"))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKeys(ErrorCodes.INVALID_FIELD_LENGTH, ErrorCodes.INVALID_ORGANISATION_TYPE);
                    assertThat(e.getErrors().get(ErrorCodes.INVALID_ORGANISATION_TYPE)).contains("NGO, GOVERNMENT, UN_AGENCY");
                });
        assertThatThrownBy(() -> service.updateProfile(partner(null, null), null, null))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getMessage()).contains("Give organisation, organisationType, uses or several of them"));
        verify(users, never()).setOrganisationType(any(), any());
    }

    @Test
    void usesAreSavedOnceEachInAFixedOrderAndAudited() {
        when(users.findById(ID)).thenReturn(Optional.of(partner("PSI", "NGO")));

        service.updateProfile(partner("PSI", "NGO"), null, null, java.util.List.of("plan", " add ", "PLAN", "see"));

        verify(users).setUses(ID, java.util.List.of("ADD", "SEE", "PLAN"));
        verify(auditLog).record(eq(AuditLog.PARTNER_USER), eq(ID.toString()), eq(AuditLog.UPDATED),
                eq(Map.of("uses", org.egov.calendar.service.audit.CampaignDiff.fromTo(java.util.List.of(), java.util.List.of("ADD", "SEE", "PLAN")))),
                any(), any(), any());
    }

    @Test
    void usesMustBeKnownCodesAndAtLeastOne() {
        for (java.util.List<String> bad : java.util.List.of(java.util.List.<String>of(), java.util.List.of("add", "shop"), java.util.List.of(" "))) {
            assertThatThrownBy(() -> service.updateProfile(partner("PSI", "NGO"), null, null, bad))
                    .isInstanceOfSatisfying(CustomException.class, e -> {
                        assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_USES);
                        assertThat(e.getErrors().get(ErrorCodes.INVALID_USES)).contains("ADD, FOLLOW, SEE, PLAN");
                    });
        }
        verify(users, never()).setUses(any(), any());
    }

    @Test
    void theSameUsesInAnotherOrderChangeNothing() {
        User saved = new User(ID, "sub", "p@example.org", "Partner", "PSI", 1L, 1L, "NGO", java.util.List.of("ADD", "SEE"));
        when(users.findById(ID)).thenReturn(Optional.of(saved));

        service.updateProfile(saved, null, null, java.util.List.of("see", "add"));

        verify(users, never()).setUses(any(), any());
        verify(auditLog, never()).record(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void nothingChangedMeansNothingWrittenOrAudited() {
        User same = partner("PSI", "NGO");
        when(users.findById(ID)).thenReturn(Optional.of(same));

        service.updateProfile(same, "PSI", "ngo");

        verify(users, never()).setOrganisation(any(), any());
        verify(users, never()).setOrganisationType(any(), any());
        verify(auditLog, never()).record(any(), any(), any(), any(), any(), any(), any());
    }
}
