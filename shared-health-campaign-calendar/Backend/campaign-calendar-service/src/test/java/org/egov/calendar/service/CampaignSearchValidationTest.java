package org.egov.calendar.service;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.junit.jupiter.api.Test;

import java.util.Collections;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The limits on free text and the multi-value search filters. */
class CampaignSearchValidationTest {

    private final CampaignValidator validator = new CampaignValidator(new CalendarProperties());

    @Test
    void ordinaryFiltersAreAccepted() {
        assertThatCode(() -> validator.validateSearch(CampaignSearchCriteria.builder()
                .text("polio Kano").countries(List.of("Nigeria", "Chad")).sourceSystems(List.of("HCM", "DHIS2"))
                .organisations(List.of("Malaria Consortium")).build()))
                .doesNotThrowAnyException();
    }

    @Test
    void textLongerThan200IsRefused() {
        CampaignSearchCriteria c = CampaignSearchCriteria.builder().text("x".repeat(201)).build();

        assertThatThrownBy(() -> validator.validateSearch(c))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_FIELD_LENGTH));
    }

    @Test
    void tooManyValuesInOneFilterAreRefused() {
        CampaignSearchCriteria c = CampaignSearchCriteria.builder()
                .countries(Collections.nCopies(CampaignValidator.MAX_FILTER_VALUES + 1, "Nigeria")).build();

        assertThatThrownBy(() -> validator.validateSearch(c))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getMessage()).contains("countries has more than 50 values"));
    }

    @Test
    void aValueThatIsTooLongIsRefused() {
        assertThatThrownBy(() -> validator.validateSearch(CampaignSearchCriteria.builder()
                .sourceSystems(List.of("S".repeat(33))).build()))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getMessage()).contains("sourceSystems"));
        assertThatThrownBy(() -> validator.validateSearch(CampaignSearchCriteria.builder()
                .organisations(List.of("O".repeat(257))).build()))
                .isInstanceOf(CustomException.class);
    }
}
