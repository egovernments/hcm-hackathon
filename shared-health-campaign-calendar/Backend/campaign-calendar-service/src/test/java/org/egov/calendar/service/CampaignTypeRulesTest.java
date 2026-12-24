package org.egov.calendar.service;

import org.egov.calendar.domain.SourceKind;
import org.egov.calendar.domain.Stage;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.repository.CampaignTypeRepository;
import org.egov.calendar.repository.CampaignTypeRepository.CampaignTypeRow;
import org.egov.calendar.service.match.MatchEngine;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Campaign types (sheet rule 4) and the same-campaign warning (Engine rules, step 2). */
class CampaignTypeRulesTest {

    @Test
    void anUploadedFileHasNoPlatformBehindItSoItsDatesAreChangedInTheCalendar() {
        assertThat(SourceKind.of("CSV").where).isEqualTo("the calendar");
        assertThat(SourceKind.of("DHIS2").where).isEqualTo("its own platform");
    }

    @Test
    void typesAreMatchedIgnoringCaseAndPunctuation() {
        assertThat(CampaignTypeService.key("Measles-Rubella")).isEqualTo("MEASLES_RUBELLA");
        assertThat(CampaignTypeService.key(" mr dn ")).isEqualTo("MR_DN");
        assertThat(CampaignTypeService.key("LLIN-mz")).isEqualTo("LLIN_MZ");
        assertThat(CampaignTypeService.key("--")).isEmpty();
        // the UI prototype's type keys
        assertThat(CampaignTypeService.key("ntd-trachoma")).isEqualTo("NTD_TRACHOMA");
        assertThat(CampaignTypeService.key("Trachoma MDA")).isEqualTo("TRACHOMA_MDA");
    }

    @Test
    void partnersMustPickFromTheList_hcmTypesNotOnItAreKept() {
        CampaignTypeRepository repo = mock(CampaignTypeRepository.class);
        when(repo.findByKey(anyString())).thenReturn(Optional.empty());
        when(repo.findByKey("LLIN_MZ")).thenReturn(Optional.of(new CampaignTypeRow("BEDNET", "Bednet", List.of("LLIN_MZ"))));
        when(repo.all()).thenReturn(List.of(new CampaignTypeRow("BEDNET", "Bednet", List.of())));
        CampaignTypeService types = new CampaignTypeService(repo, null);
        assertThat(types.resolve("LLIN-mz", false)).isEqualTo(new CampaignTypeService.Resolved("BEDNET", "Bednet", true));
        assertThat(types.resolve("Malaria pills", true)).isEqualTo(new CampaignTypeService.Resolved("MALARIA_PILLS", "Malaria pills", false));
        assertThatThrownBy(() -> types.resolve("Malaria pills", false))
                .isInstanceOf(CustomException.class)
                .hasMessageContaining("BEDNET");
    }

    private static MatchEngine.Side side(String name, String owner, String type, String first, String last) {
        return new MatchEngine.Side(name, owner, null, SourceKind.OTHER_PLATFORM, Stage.CONFIRMED,
                LocalDate.parse(first), LocalDate.parse(last), type, type);
    }

    private static final StoredCampaign OTHER = StoredCampaign.builder().id(UUID.randomUUID()).name("SMC Kano round 1")
            .organisationName("NMEP").build();

    @Test
    void probablyTheSameCampaignEnteredTwiceIsWarned() {
        MatchEngine.Place same = new MatchEngine.Place(2, 2, 2, 2, "District", false);
        // same type, same areas, same dates
        assertThat(ClashService.duplicateWarning(side("Seasonal chemo", "org:a", "SMC", "2027-03-01", "2027-03-05"),
                side("SMC Kano round 1", "org:b", "SMC", "2027-03-01", "2027-03-05"), same, OTHER)).isPresent();
        // a very similar name at overlapping dates, whatever the type
        assertThat(ClashService.duplicateWarning(side("SMC Kano Round-1", "org:a", "IRS", "2027-03-03", "2027-03-09"),
                side("SMC Kano round 1", "org:b", "SMC", "2027-03-01", "2027-03-05"), new MatchEngine.Place(1, 3, 2, 2, "District", false), OTHER))
                .get().extracting("code").isEqualTo("POSSIBLE_DUPLICATE");
        // different dates and names: no warning
        assertThat(ClashService.duplicateWarning(side("Bednets", "org:a", "SMC", "2027-03-02", "2027-03-05"),
                side("SMC Kano round 1", "org:b", "SMC", "2027-03-01", "2027-03-05"), same, OTHER)).isEmpty();
        // the same organisation's too: a colleague may have added it already
        assertThat(ClashService.duplicateWarning(side("SMC Kano round 1", "MANUAL|", "SMC", "2027-03-01", "2027-03-05"),
                side("SMC Kano round 1", "MANUAL|", "SMC", "2027-03-01", "2027-03-05"), same, OTHER)).isPresent();
    }

    @Test
    void similarNames() {
        assertThat(ClashService.similar("Polio NID - Nampula", "polio nid nampula")).isTrue();
        assertThat(ClashService.similar("Measles-Rubella catch-up", "Measles Rubella catchup!")).isTrue();
        assertThat(ClashService.similar("Polio NID", "Polio NIDS")).isFalse(); // short names must match exactly
        assertThat(ClashService.similar("SMC round 1", "IRS round 1")).isFalse();
    }
}
