package org.egov.calendar.service;

import org.egov.calendar.domain.CampaignStatus;
import org.egov.calendar.domain.DeliveryWindow;
import org.egov.calendar.web.models.BoundaryRef;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.Cycle;
import org.egov.calendar.web.models.DeliveryRule;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class CampaignMapperTest {

    private static CampaignDetails details(List<DeliveryRule> rules) {
        return CampaignDetails.builder()
                .tenantId("mz").projectType("SMC").startDate(1000L).endDate(9000L)
                .boundaries(List.of(
                        BoundaryRef.builder().code("MZ").type("Country").build(),
                        BoundaryRef.builder().code("MZ_NAMPULA_MOMA").type("District").build(),
                        BoundaryRef.builder().code(" MZ_NAMPULA_MOMA ").type("district").build(),
                        BoundaryRef.builder().code("MZ_NAMPULA_ANGOCHE").type("DISTRICT").build()))
                .deliveryRules(rules)
                .build();
    }

    private static long at(String isoInstant) {
        return java.time.Instant.parse(isoInstant).toEpochMilli();
    }

    @Test
    void datesBecomeWholeDaysInTheConfiguredZone() {
        java.time.ZoneId maputo = java.time.ZoneId.of("Africa/Maputo"); // UTC+2
        // console create: start at UTC midnight (02:00 local), end at the local day end
        DeliveryWindow create = CampaignMapper.wholeDays(at("2027-02-01T00:00:00Z"), at("2027-02-05T21:59:59Z"), maputo);
        assertThat(create).isEqualTo(new DeliveryWindow(at("2027-01-31T22:00:00Z"), at("2027-02-05T21:59:59.999Z")));
        // console edit: start at the local day end gives the same first day
        DeliveryWindow edit = CampaignMapper.wholeDays(at("2027-02-01T21:59:59Z"), at("2027-02-05T21:59:59Z"), maputo);
        assertThat(edit).isEqualTo(create);
    }

    @Test
    void wholeDaysInUtc() {
        DeliveryWindow w = CampaignMapper.wholeDays(at("2027-02-01T13:00:00Z"), at("2027-02-03T01:00:00Z"), java.time.ZoneOffset.UTC);
        assertThat(w).isEqualTo(new DeliveryWindow(at("2027-02-01T00:00:00Z"), at("2027-02-03T23:59:59.999Z")));
        assertThat(ClashRuleEngine.days(w.start(), w.end())).isEqualTo(3);
    }

    @Test
    void deliveryCyclesAreIgnored() {
        org.egov.calendar.config.CalendarProperties props = new org.egov.calendar.config.CalendarProperties();
        CampaignMapper mapper = new CampaignMapper(new com.fasterxml.jackson.databind.ObjectMapper(), props, null);
        DeliveryRule rule = DeliveryRule.builder().cycles(List.of(
                Cycle.builder().id(1).startDate(at("2027-02-02T00:00:00Z")).endDate(at("2027-02-03T00:00:00Z")).build())).build();
        CampaignDetails d = details(List.of(rule));
        d.setStartDate(at("2027-02-01T00:00:00Z"));
        d.setEndDate(at("2027-02-10T00:00:00Z"));
        assertThat(mapper.campaignDays(d)).isEqualTo(new DeliveryWindow(at("2027-02-01T00:00:00Z"), at("2027-02-10T23:59:59.999Z")));
    }

    @Test
    void onlyBoundariesAtTheCheckLevelAreCompared() {
        assertThat(CampaignMapper.codesAtLevel(details(null), "District"))
                .containsExactly("MZ_NAMPULA_MOMA", "MZ_NAMPULA_ANGOCHE");
    }

    @Test
    void hcmStatusesMapToCalendarStatuses() {
        assertThat(CampaignStatus.fromHcm("drafted", null)).isEqualTo(CampaignStatus.DRAFT);
        assertThat(CampaignStatus.fromHcm("created", "draft")).isEqualTo(CampaignStatus.DRAFT);
        assertThat(CampaignStatus.fromHcm("created", "create")).isEqualTo(CampaignStatus.PLANNED);
        assertThat(CampaignStatus.fromHcm("creating", null)).isEqualTo(CampaignStatus.PLANNED);
        assertThat(CampaignStatus.fromHcm("cancelled", null)).isEqualTo(CampaignStatus.CANCELLED);
        assertThat(CampaignStatus.fromHcm(null, null)).isEqualTo(CampaignStatus.PLANNED);
    }

    @Test
    void consolesFinalCreateIsNotADraft() {
        // the console's final Create: action "create" with status "drafted" (transformUpdateCreateData.js)
        assertThat(CampaignStatus.fromHcm("drafted", "create")).isEqualTo(CampaignStatus.PLANNED);
        assertThat(CampaignStatus.fromHcm("drafted", "CREATE")).isEqualTo(CampaignStatus.PLANNED);
        // a saved draft stays a draft
        assertThat(CampaignStatus.fromHcm("drafted", "draft")).isEqualTo(CampaignStatus.DRAFT);
        // the async outcome of a create still counts
        assertThat(CampaignStatus.fromHcm("failed", "create")).isEqualTo(CampaignStatus.FAILED);
        assertThat(CampaignStatus.fromHcm("cancelled", "create")).isEqualTo(CampaignStatus.CANCELLED);
        assertThat(CampaignStatus.fromHcm("created", null)).isEqualTo(CampaignStatus.PLANNED);
        assertThat(CampaignStatus.fromHcm("completed", null)).isEqualTo(CampaignStatus.COMPLETED);
    }

    @Test
    void tagsAreTrimmedLowerCasedAndDeduplicated() {
        assertThat(CampaignMapper.normaliseTags(java.util.Arrays.asList(" Malaria", "Global Fund", "malaria ", "", null)))
                .containsExactly("malaria", "global fund");
        assertThat(CampaignMapper.normaliseTags(null)).isEmpty();
    }
}
