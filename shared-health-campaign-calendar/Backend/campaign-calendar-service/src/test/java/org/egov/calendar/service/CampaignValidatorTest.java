package org.egov.calendar.service;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.BoundaryRef;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.Cycle;
import org.egov.calendar.web.models.DeliveryRule;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CampaignValidatorTest {

    private final CampaignValidator validator = new CampaignValidator(new CalendarProperties());

    private static CampaignDetails.CampaignDetailsBuilder valid() {
        return CampaignDetails.builder()
                .tenantId("mz").projectType("SMC").startDate(1000L).endDate(2000L)
                .boundaries(List.of(BoundaryRef.builder().code("MZ_NAMPULA_MOMA").type("District").build()));
    }

    @Test
    void validCheckPasses() {
        assertThatCode(() -> validator.validateForCheck(valid().build())).doesNotThrowAnyException();
    }

    @Test
    void reportsEveryProblemAtOnce() {
        CampaignDetails bad = CampaignDetails.builder().startDate(5L).endDate(1L).build();
        assertThatThrownBy(() -> validator.validateForCheck(bad))
                .isInstanceOf(CustomException.class)
                .satisfies(e -> org.assertj.core.api.Assertions.assertThat(((CustomException) e).getErrors())
                        .containsKeys("INVALID_PROJECT_TYPE", "INVALID_DATES", "INVALID_BOUNDARIES")
                        .doesNotContainKey("INVALID_TENANT_ID"));
    }

    @Test
    void namesInsteadOfCodesAreEnough() {
        CampaignDetails d = valid().boundaries(null).areas(List.of(org.egov.calendar.web.models.AreaPathInput.builder()
                .path(List.of("Nigeria", "Plateau", "Jos North")).build())).tenantId(null).build();
        assertThatCode(() -> validator.validateForCheck(d)).doesNotThrowAnyException();
    }

    @Test
    void stageIsPlannedOrConfirmed() {
        assertThatThrownBy(() -> validator.validateForCheck(valid().stage("ONGOING").build()))
                .isInstanceOf(CustomException.class)
                .hasMessageContaining("PLANNED");
    }

    @Test
    void missingDetailsIsRejected() {
        assertThatThrownBy(() -> validator.validateForCheck(null))
                .isInstanceOf(CustomException.class)
                .hasMessageContaining("CampaignDetails is required");
    }

    @Test
    void deliveryCyclesAreNotChecked() {
        // cycles are ignored: one with a single date, or months outside the campaign, is still accepted
        CampaignDetails d = valid().deliveryRules(List.of(DeliveryRule.builder().cycles(List.of(
                Cycle.builder().id(1).startDate(1000L).build(),
                Cycle.builder().id(2).startDate(99_000_000_000L).endDate(99_900_000_000L).build())).build())).build();
        assertThatCode(() -> validator.validateForCheck(d)).doesNotThrowAnyException();
    }

    @Test
    void boundaryWithoutTypeIsRejected() {
        CampaignDetails d = valid().boundaries(List.of(BoundaryRef.builder().code("X").build())).build();
        assertThatThrownBy(() -> validator.validateForCheck(d)).hasMessageContaining("boundaries[0] needs a code and a type");
    }

    @Test
    void upsertNeedsIdAndName() {
        assertThatThrownBy(() -> validator.validateForUpsert(valid().build()))
                .isInstanceOf(CustomException.class)
                .satisfies(e -> org.assertj.core.api.Assertions.assertThat(((CustomException) e).getErrors())
                        .containsKeys("INVALID_CAMPAIGN_ID", "INVALID_CAMPAIGN_NAME"));
    }

    @Test
    void tooManyBoundariesIsRejected() {
        CalendarProperties props = new CalendarProperties();
        props.getClash().setMaxBoundaries(1);
        CampaignDetails d = valid().boundaries(List.of(
                BoundaryRef.builder().code("A").type("District").build(),
                BoundaryRef.builder().code("B").type("District").build())).build();
        assertThatThrownBy(() -> new CampaignValidator(props).validateForCheck(d)).hasMessageContaining("the limit is 1");
    }

    @Test
    void ownerEmailIsCheckedAndNeverWrittenOut() throws Exception {
        assertThatThrownBy(() -> validator.validateForCheck(valid().ownerEmail("not an email").build()))
                .isInstanceOf(CustomException.class)
                .satisfies(e -> org.assertj.core.api.Assertions.assertThat(((CustomException) e).getErrors()).containsKey("INVALID_EMAIL"));
        assertThatCode(() -> validator.validateForCheck(valid().ownerEmail("").build())).doesNotThrowAnyException();
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        CampaignDetails read = json.readValue("{\"ownerEmail\":\"o@example.org\"}", CampaignDetails.class);
        org.assertj.core.api.Assertions.assertThat(read.getOwnerEmail()).isEqualTo("o@example.org");
        org.assertj.core.api.Assertions.assertThat(json.writeValueAsString(read)).doesNotContain("o@example.org");
    }

    @Test
    void datesMustBeBeforeTheYear2101() {
        long lastDayOf2100 = 4133980799999L;
        assertThatCode(() -> validator.validateForCheck(valid().endDate(lastDayOf2100).build())).doesNotThrowAnyException();
        for (long end : new long[]{4133980800000L, 253402300799999L, Long.MAX_VALUE}) {
            assertThatThrownBy(() -> validator.validateForCheck(valid().endDate(end).build()))
                    .isInstanceOf(CustomException.class)
                    .satisfies(e -> org.assertj.core.api.Assertions.assertThat(((CustomException) e).getErrors())
                            .containsKey("INVALID_DATES"))
                    .hasMessageContaining("before the year 2101");
        }
        assertThatThrownBy(() -> validator.validateForCheck(valid().startDate(Long.MAX_VALUE).endDate(Long.MAX_VALUE).build()))
                .isInstanceOf(CustomException.class).hasMessageContaining("before the year 2101");
    }
}
