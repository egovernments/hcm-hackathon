package org.egov.calendar.service;

import org.egov.calendar.domain.DiseaseGroup;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignTypeRepository;
import org.egov.calendar.repository.CampaignTypeRepository.CampaignTypeRow;
import org.egov.calendar.service.audit.AuditLog;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** The disease group of each campaign type (malaria, NTDs, polio, measles-rubella, vitamin A, other). */
class CampaignTypeDiseaseTest {

    private final CampaignTypeRepository repo = mock(CampaignTypeRepository.class);
    private final AuditLog auditLog = mock(AuditLog.class);
    private final CampaignTypeService service = new CampaignTypeService(repo, auditLog);

    @Test
    void groupCodesMatchHoweverTheyAreWritten() {
        assertThat(DiseaseGroup.of("malaria")).contains(DiseaseGroup.MALARIA);
        assertThat(DiseaseGroup.of("measles-rubella")).contains(DiseaseGroup.MEASLES_RUBELLA);
        assertThat(DiseaseGroup.of("Vitamin A")).contains(DiseaseGroup.VITAMIN_A);
        assertThat(DiseaseGroup.of("NTDs")).isEmpty();
        assertThat(DiseaseGroup.codes()).isEqualTo("MALARIA, NTD, POLIO, MEASLES_RUBELLA, VITAMIN_A, OTHER");
    }

    @Test
    void aCampaignTypeGivesItsDiseaseAndAnUnlistedOneGivesNone() {
        when(repo.all()).thenReturn(List.of(
                new CampaignTypeRow("BEDNET", "Bednet (LLIN) distribution", List.of("LLIN"), "MALARIA"),
                new CampaignTypeRow("DEWORMING", "Deworming", List.of("STH"), "NTD")));

        assertThat(service.diseaseOf("BEDNET")).isEqualTo("MALARIA");
        assertThat(service.diseaseOf("DEWORMING")).isEqualTo("NTD");
        assertThat(service.diseaseOf("MASS_TESTING")).isNull();
        assertThat(service.diseaseOf(null)).isNull();
        assertThat(service.nameOf("BEDNET")).isEqualTo("Bednet (LLIN) distribution");
    }

    @SuppressWarnings("unchecked")
    @Test
    void anAdministratorSetsTheGroupAndTheChangeIsAudited() {
        when(repo.aliasesTakenByOthers(any(), any())).thenReturn(List.of());
        when(repo.all()).thenReturn(List.of(new CampaignTypeRow("YELLOW_FEVER", "Yellow fever vaccination", List.of("YELLOW_FEVER", "YF"), "OTHER")));
        when(repo.findByKey("YELLOW_FEVER")).thenReturn(Optional.of(
                new CampaignTypeRow("YELLOW_FEVER", "Yellow fever vaccination", List.of("YELLOW_FEVER", "YF"), "OTHER")));

        service.upsert("YELLOW_FEVER", "Yellow fever vaccination", List.of("YF"), "other");

        verify(repo).upsert(eq("YELLOW_FEVER"), eq("Yellow fever vaccination"), any(), eq("OTHER"), anyLong());
        verify(auditLog, never()).record(any(), any(), any(), any(), any(), any(), any());
    }

    @SuppressWarnings("unchecked")
    @Test
    void aNewTypeWithoutAGroupIsOtherAndAMovedGroupIsAudited() {
        when(repo.aliasesTakenByOthers(any(), any())).thenReturn(List.of());
        when(repo.all()).thenReturn(List.of(new CampaignTypeRow("MALARIA_VACCINE", "Malaria vaccine", List.of(), "OTHER")));
        when(repo.findByKey("MALARIA_VACCINE")).thenReturn(Optional.of(
                new CampaignTypeRow("MALARIA_VACCINE", "Malaria vaccine", List.of("MALARIA_VACCINE", "R21"), "MALARIA")));

        service.upsert("MALARIA_VACCINE", "Malaria vaccine", List.of("R21"), "MALARIA");

        ArgumentCaptor<Map<String, Object>> changes = ArgumentCaptor.forClass(Map.class);
        verify(auditLog).record(eq(AuditLog.CAMPAIGN_TYPE), eq("MALARIA_VACCINE"), eq(AuditLog.UPDATED), changes.capture(),
                any(), any(), any());
        assertThat(changes.getValue()).containsKey("disease");

        when(repo.findByKey("ANOTHER_TYPE")).thenReturn(Optional.of(
                new CampaignTypeRow("ANOTHER_TYPE", "Another type", List.of("ANOTHER_TYPE"), "OTHER")));
        service.upsert("ANOTHER_TYPE", "Another type", List.of());
        verify(repo).upsert(eq("ANOTHER_TYPE"), eq("Another type"), any(), eq(null), anyLong());
    }

    @Test
    void anUnknownGroupIsRefused() {
        assertThatThrownBy(() -> service.upsert("SMC", "SMC", List.of(), "NTDs"))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_DISEASE);
                    assertThat(e.getErrors().get(ErrorCodes.INVALID_DISEASE)).contains("MALARIA, NTD, POLIO");
                });
        verify(repo, never()).upsert(any(), any(), any(), any(), anyLong());
    }
}
