package org.egov.calendar.service;

import org.egov.calendar.domain.ClashDecision;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.validator.ClashValidator;
import org.egov.calendar.web.models.ClashDecisionInput;
import org.egov.calendar.web.models.ClashSearchCriteria;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ClashValidatorTest {

    private final ClashValidator validator = new ClashValidator();

    @Test
    void validDecisionPasses() {
        assertThatCode(() -> validator.validateDecision(ClashDecisionInput.builder()
                .clashId("c1000000-0000-4000-8000-000000000001").decision(ClashDecision.MARK_CLASH)
                .actingCampaignId("hcm-demo-smc-r1").build())).doesNotThrowAnyException();
    }

    @Test
    void decisionReportsEveryProblem() {
        assertThatThrownBy(() -> validator.validateDecision(ClashDecisionInput.builder().clashId("not-an-id").build()))
                .isInstanceOf(CustomException.class)
                .satisfies(e -> assertThat(((CustomException) e).getErrors())
                        .containsKeys("INVALID_CLASH_ID", "INVALID_DECISION", "INVALID_ACTING_CAMPAIGN"));
    }

    @Test
    void searchNeedsSanePagingButNoTenant() {
        assertThatThrownBy(() -> validator.validateSearch(ClashSearchCriteria.builder().limit(0).offset(-1).build()))
                .isInstanceOf(CustomException.class)
                .satisfies(e -> assertThat(((CustomException) e).getErrors())
                        .containsKeys("INVALID_PAGINATION").doesNotContainKey("INVALID_TENANT_ID"));
    }
}
