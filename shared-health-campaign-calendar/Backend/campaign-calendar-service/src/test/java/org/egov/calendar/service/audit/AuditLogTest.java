package org.egov.calendar.service.audit;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.egov.calendar.domain.ClashStatus;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.repository.AuditRepository;
import org.egov.calendar.repository.AuditRepository.AuditRow;
import org.egov.calendar.repository.AuditRepository.Filter;
import org.egov.calendar.repository.AuditRepository.StoredAuditRow;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRepository;
import org.egov.calendar.repository.ClashRepository.ClashRecord;
import org.egov.calendar.service.CampaignLookup;
import org.egov.calendar.web.models.AuditSearchCriteria;
import org.egov.calendar.web.models.CampaignHistoryItem;
import org.egov.calendar.web.models.ClashHistoryEntry;
import org.egov.calendar.web.models.ClashType;
import org.egov.calendar.web.models.RequestInfo;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AuditLogTest {

    private final AuditRepository repository = mock(AuditRepository.class);
    private final CampaignRepository campaigns = mock(CampaignRepository.class);
    private final ClashRepository clashes = mock(ClashRepository.class);
    private final CampaignLookup lookup = mock(CampaignLookup.class);
    private final AuditLog auditLog = new AuditLog(repository, campaigns, clashes, lookup, new ObjectMapper());

    private static final UUID CAMPAIGN_ID = UUID.fromString("a0000000-0000-4000-8000-000000000001");
    private static final UUID OTHER_ID = UUID.fromString("b0000000-0000-4000-8000-000000000002");
    private static final UUID CLASH_ID = UUID.fromString("c0000000-0000-4000-8000-000000000003");

    private static StoredCampaign stored() {
        return StoredCampaign.builder().id(CAMPAIGN_ID).sourceSystem("HCM").externalId("hcm-1").name("SMC")
                .projectType("SMC").status("PLANNED").startDate(1).endDate(2).ownerEmail("x@example.org").build();
    }

    @SuppressWarnings("unchecked")
    @Test
    void aSaveWritesOneRowWithoutTheEmail() {
        StoredCampaign before = stored();
        StoredCampaign after = before.toBuilder().endDate(5).ownerEmail("y@example.org").build();
        auditLog.campaignSaved(CAMPAIGN_ID, CampaignDiff.Snapshot.of(before, List.of(), List.of()),
                CampaignDiff.Snapshot.of(after, List.of(), List.of()),
                Actor.hcm(RequestInfo.builder().msgId("msg-1").build()), "HCM", null);

        ArgumentCaptor<List<AuditRow>> rows = ArgumentCaptor.forClass(List.class);
        verify(repository).insert(rows.capture());
        AuditRow row = rows.getValue().get(0);
        assertThat(row.entityType()).isEqualTo("CAMPAIGN");
        assertThat(row.entityId()).isEqualTo(CAMPAIGN_ID.toString());
        assertThat(row.action()).isEqualTo("UPDATED");
        assertThat(row.actorKind()).isEqualTo("HCM");
        assertThat(row.requestMsgId()).isEqualTo("msg-1");
        assertThat(row.scope()).isEqualTo("default");
        assertThat(row.changesJson()).contains("\"endDate\":{\"from\":2,\"to\":5}")
                .contains("\"ownerEmail\":{\"changed\":true}").doesNotContain("@");
    }

    @Test
    void aSaveThatChangesNothingWritesNothing() {
        CampaignDiff.Snapshot same = CampaignDiff.Snapshot.of(stored(), List.of("D1"), List.of());
        auditLog.campaignSaved(CAMPAIGN_ID, same, same, Actor.hcm(null), "HCM", "nigeria");
        verify(repository, never()).insert(any());
    }

    @Test
    void searchListsEveryProblemAtOnce() {
        AuditSearchCriteria bad = AuditSearchCriteria.builder().entityType("BOAT").limit(500).offset(-1)
                .fromDate(10L).toDate(5L).actions(List.of(" ")).country(" ").build();
        assertThatThrownBy(() -> auditLog.search(null, bad))
                .isInstanceOf(CustomException.class)
                .satisfies(e -> assertThat(((CustomException) e).getErrors()).containsKeys("INVALID_ENTITY_TYPE",
                        "INVALID_PAGINATION", "INVALID_DATES", "INVALID_AUDIT_ACTION", "INVALID_COUNTRY"));
        assertThatThrownBy(() -> auditLog.search(null, null))
                .isInstanceOf(CustomException.class).hasMessageContaining("SearchCriteria is required");
    }

    @Test
    void anHcmIdIsFoundAsTheCampaign() {
        when(lookup.find("hcm-1", null)).thenReturn(stored());
        when(repository.search(any(), anyInt(), anyInt())).thenReturn(List.of());
        auditLog.search(null, AuditSearchCriteria.builder().entityType("campaign").entityId("hcm-1")
                .actions(List.of("status_changed")).country("Nigeria").build());
        ArgumentCaptor<Filter> filter = ArgumentCaptor.forClass(Filter.class);
        verify(repository).search(filter.capture(), eq(50), eq(0));
        assertThat(filter.getValue().entityType()).isEqualTo("CAMPAIGN");
        assertThat(filter.getValue().entityIds()).containsExactly(CAMPAIGN_ID.toString());
        assertThat(filter.getValue().actions()).containsExactly("STATUS_CHANGED");
        assertThat(filter.getValue().scope()).isEqualTo("nigeria");
    }

    @Test
    void aSettingIsFoundByCountryNameAndACampaignTypeByAnySpelling() {
        when(repository.search(any(), anyInt(), anyInt())).thenReturn(List.of());
        auditLog.search(null, AuditSearchCriteria.builder().entityType("SETTING").entityId("Nigeria").build());
        auditLog.search(null, AuditSearchCriteria.builder().entityType("CAMPAIGN_TYPE").entityId("measles-rubella").build());
        ArgumentCaptor<Filter> filter = ArgumentCaptor.forClass(Filter.class);
        verify(repository, org.mockito.Mockito.times(2)).search(filter.capture(), anyInt(), anyInt());
        assertThat(filter.getAllValues().get(0).entityIds()).containsExactly("nigeria");
        assertThat(filter.getAllValues().get(1).entityIds()).containsExactly("MEASLES_RUBELLA");
    }

    @Test
    void historyMergesChangesAndFlagStepsNewestFirstWithoutWhoDecided() {
        when(lookup.find("hcm-1", null)).thenReturn(stored());
        when(repository.search(any(), anyInt(), anyInt())).thenReturn(List.of(
                new StoredAuditRow(2, "CAMPAIGN", CAMPAIGN_ID.toString(), "STATUS_CHANGED",
                        "{\"status\":{\"from\":\"PLANNED\",\"to\":\"ACTIVE\"}}", "HCM", null, "HCM", null, "default", 300),
                new StoredAuditRow(1, "CAMPAIGN", CAMPAIGN_ID.toString(), "CREATED", "{}", "HCM", null, "HCM", null,
                        "default", 100)));
        when(repository.count(any())).thenReturn(2L);
        ClashRecord flag = new ClashRecord(CLASH_ID, "default", CAMPAIGN_ID, OTHER_ID, ClashType.OVERLAP, ClashStatus.OPEN,
                List.of(), 0, null, null, null, null, null, null, Map.of(), 90, "STRONG", null, null, null, 100, 200, null,
                null, null);
        when(clashes.findForCampaign(CAMPAIGN_ID)).thenReturn(List.of(flag));
        // acted_by is already hidden by the repository for owner decisions (null), "system" for automatic steps
        when(clashes.findHistory(List.of(CLASH_ID))).thenReturn(Map.of(CLASH_ID, List.of(
                ClashHistoryEntry.builder().action("FOUND").actedBy("system").toStatus(ClashStatus.OPEN).time(100L).build(),
                ClashHistoryEntry.builder().action("MARK_CLASH").actingCampaignId(OTHER_ID.toString())
                        .fromStatus(ClashStatus.OPEN).toStatus(ClashStatus.CONFIRMED_CLASH).time(200L).build())));

        var res = auditLog.campaignHistory("hcm-1", null, null);

        assertThat(res.getCampaignId()).isEqualTo(CAMPAIGN_ID.toString());
        assertThat(res.getTotalCount()).isEqualTo(4);
        assertThat(res.getHistory()).extracting(CampaignHistoryItem::getAction)
                .containsExactly("STATUS_CHANGED", "MARK_CLASH", "FOUND", "CREATED");
        CampaignHistoryItem found = res.getHistory().get(2);
        assertThat(found.getKind()).isEqualTo("FLAG");
        assertThat(found.getActorKind()).isEqualTo("SYSTEM");
        assertThat(found.getOtherCampaignId()).isEqualTo(OTHER_ID.toString());
        assertThat(res.getHistory().get(1).getActorKind()).isNull();
        assertThat(res.getHistory().get(0).getChanges()).containsKey("status");
    }

    @Test
    void changesReadBackWithFromBeforeTo() {
        Map<String, Object> read = AuditLog.readable(Map.of("status", Map.of("to", "ACTIVE", "from", "PLANNED"),
                "ownerEmail", Map.of("changed", true)));
        assertThat(read.keySet()).containsExactly("ownerEmail", "status");
        assertThat(((Map<?, ?>) read.get("status")).keySet().stream().map(String::valueOf).toList()).containsExactly("from", "to");
        assertThat(read.get("ownerEmail")).isEqualTo(Map.of("changed", true));
    }

    @Test
    void historyOfAnUnknownCampaignIs404() {
        when(lookup.find(eq("nope"), isNull())).thenReturn(null);
        assertThatThrownBy(() -> auditLog.campaignHistory("nope", null, null))
                .isInstanceOf(CustomException.class)
                .satisfies(e -> assertThat(((CustomException) e).getStatus().value()).isEqualTo(404));
        assertThatThrownBy(() -> auditLog.campaignHistory("hcm-1", null, 0))
                .isInstanceOf(CustomException.class).hasMessageContaining("limit");
    }
}
