package org.egov.calendar.service.audit;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.egov.calendar.domain.StoredCampaign;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

class CampaignDiffTest {

    private static final String EMAIL = "owner.person@example.org";

    private static StoredCampaign campaign() {
        return StoredCampaign.builder()
                .id(UUID.randomUUID())
                .sourceSystem("HCM")
                .externalId("hcm-1")
                .name("SMC Round 1")
                .projectType("SMC")
                .campaignType("SMC")
                .startDate(100L)
                .endDate(200L)
                .status("PLANNED")
                .ownerStage("PLANNED")
                .organisationName("NMEP")
                .tags(List.of("round-1", "north"))
                .hierarchyType("NIGERIA")
                .countryKey("nigeria")
                .ownerEmail(EMAIL)
                .build();
    }

    private static CampaignDiff.Snapshot snap(StoredCampaign c, List<String> codes, List<String> areas) {
        return CampaignDiff.Snapshot.of(c, codes, areas);
    }

    @Test
    void aSaveThatChangesNothingHasNoChanges() {
        StoredCampaign c = campaign();
        assertThat(CampaignDiff.changes(snap(c, List.of("D1", "D2"), List.of("nigeria/a")),
                snap(c, List.of("D1", "D2"), List.of("nigeria/a")))).isEmpty();
    }

    @Test
    void onlyTheFieldsThatChangedAreKept() {
        StoredCampaign before = campaign();
        StoredCampaign after = before.toBuilder().startDate(150L).endDate(250L).status("CANCELLED").build();
        Map<String, Object> changes = CampaignDiff.changes(snap(before, List.of("D1"), List.of()),
                snap(after, List.of("D1"), List.of()));
        assertThat(changes).containsOnlyKeys("startDate", "endDate", "status");
        assertThat(changes.get("startDate")).isEqualTo(Map.of("from", 100L, "to", 150L));
        assertThat(changes.get("status")).isEqualTo(Map.of("from", "PLANNED", "to", "CANCELLED"));
        assertThat(CampaignDiff.action(false, changes)).isEqualTo(AuditLog.STATUS_CHANGED);
    }

    @Test
    void aChangeWithoutStatusIsAnUpdate() {
        StoredCampaign before = campaign();
        StoredCampaign after = before.toBuilder().name("SMC Round 1 (north)").planUrl("https://plan.example/1").build();
        Map<String, Object> changes = CampaignDiff.changes(snap(before, List.of(), List.of()), snap(after, List.of(), List.of()));
        assertThat(changes).containsOnlyKeys("name", "planUrl");
        assertThat(CampaignDiff.action(false, changes)).isEqualTo(AuditLog.UPDATED);
    }

    @Test
    void listsAreComparedAsSets() {
        StoredCampaign before = campaign();
        StoredCampaign reordered = before.toBuilder()
                .tags(List.of("north", "round-1")).build();
        assertThat(CampaignDiff.changes(snap(before, List.of("D1", "D2", "D3"), List.of("nigeria/a", "nigeria/b")),
                snap(reordered, List.of("D3", "D1", "D2", "D1"), List.of("nigeria/b", "nigeria/a")))).isEmpty();

        Map<String, Object> changes = CampaignDiff.changes(snap(before, List.of("D1", "D2"), List.of("nigeria/a")),
                snap(before, List.of("D2", "D3"), List.of("nigeria/a", "nigeria/b")));
        assertThat(changes).containsOnlyKeys("boundaryCodes", "areas");
        assertThat(changes.get("boundaryCodes")).isEqualTo(Map.of("added", List.of("D3"), "removed", List.of("D1")));
        assertThat(changes.get("areas")).isEqualTo(Map.of("added", List.of("nigeria/b"), "removed", List.of()));
    }

    @Test
    void longCodeListsAreCutWithCounts() {
        StoredCampaign c = campaign();
        List<String> many = IntStream.range(0, 250).mapToObj(i -> "C" + i).toList();
        @SuppressWarnings("unchecked")
        Map<String, Object> codes = (Map<String, Object>) CampaignDiff.changes(snap(c, List.of(), List.of()),
                snap(c, many, List.of())).get("boundaryCodes");
        assertThat((List<?>) codes.get("added")).hasSize(CampaignDiff.MAX_LISTED);
        assertThat(codes).containsEntry("addedCount", 250).containsEntry("removedCount", 0);
    }

    @Test
    void aNewCampaignListsEveryValueFromNothing() {
        StoredCampaign c = campaign();
        Map<String, Object> changes = CampaignDiff.changes(null, snap(c, List.of("D1"), List.of()));
        assertThat(changes).containsKeys("name", "projectType", "campaignType", "startDate", "endDate", "status",
                "ownerStage", "organisationName", "tags", "hierarchyType", "countryKey", "boundaryCodes", "ownerEmail");
        assertThat(changes).doesNotContainKeys("seriesId", "planUrl", "areas");
        assertThat(changes.get("name")).isEqualTo(CampaignDiff.fromTo(null, "SMC Round 1"));
        assertThat(changes.get("ownerEmail")).isEqualTo(Map.of("set", true));
        assertThat(CampaignDiff.action(true, changes)).isEqualTo(AuditLog.CREATED);
    }

    @Test
    void theOwnerEmailIsNeverKept() throws Exception {
        StoredCampaign withEmail = campaign();
        StoredCampaign otherEmail = withEmail.toBuilder().ownerEmail("someone.else@example.org").build();
        StoredCampaign noEmail = withEmail.toBuilder().ownerEmail(null).build();
        ObjectMapper json = new ObjectMapper();

        Map<String, Object> changed = CampaignDiff.changes(snap(withEmail, List.of(), List.of()), snap(otherEmail, List.of(), List.of()));
        Map<String, Object> removed = CampaignDiff.changes(snap(withEmail, List.of(), List.of()), snap(noEmail, List.of(), List.of()));
        Map<String, Object> set = CampaignDiff.changes(snap(noEmail, List.of(), List.of()), snap(withEmail, List.of(), List.of()));
        Map<String, Object> created = CampaignDiff.changes(null, snap(withEmail, List.of(), List.of()));

        assertThat(changed).isEqualTo(Map.of("ownerEmail", Map.of("changed", true)));
        assertThat(removed).isEqualTo(Map.of("ownerEmail", Map.of("removed", true)));
        assertThat(set).isEqualTo(Map.of("ownerEmail", Map.of("set", true)));
        for (Map<String, Object> m : List.of(changed, removed, set, created)) {
            assertThat(json.writeValueAsString(m)).doesNotContain("@").doesNotContain("owner.person")
                    .doesNotContain("someone.else");
        }
        // the same address again is no change
        assertThat(CampaignDiff.changes(snap(withEmail, List.of(), List.of()), snap(withEmail.toBuilder().build(), List.of(), List.of())))
                .isEmpty();
    }
}
