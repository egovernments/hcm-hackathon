package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.ReportSpec;
import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

class ScheduleDispatchTests extends ScheduleTestSupport {

    @Test
    void aRepeatedDispatchCreatesNothingNew() throws Exception {
        String id = created(owner, "key-dispatch-01", daily("08:00", "UTC")).get("id").asString();

        JsonNode first = dispatch("2031-01-05T08:01:00Z");
        List<JsonNode> runs = dispatchedFor(first, id);
        assertThat(runs).hasSize(1);
        assertThat(runs.getFirst().get("dueAt").asString()).isEqualTo("2031-01-05T08:00:00Z");
        assertThat(runs.getFirst().get("tenantId").asString()).isEqualTo(tenant);
        assertThat(runs.getFirst().get("created").asBoolean()).isTrue();

        assertThat(dispatchedFor(dispatch("2031-01-05T08:01:00Z"), id)).isEmpty();
        assertThat(runs(id)).isEqualTo(1);
        JsonNode schedule = stored(id);
        assertThat(schedule.get("nextRunAt").asString()).isEqualTo("2031-01-06T08:00:00Z");
        assertThat(schedule.get("lastRunId").asString()).isEqualTo(runs.getFirst().get("runId").asString());
        String status = jdbc.sql("SELECT status FROM report_run WHERE schedule_id = :id").param("id", UUID.fromString(id))
                .query(String.class).single();
        assertThat(status).isEqualTo("QUEUED");
    }

    @Test
    void missedDueTimesGiveOneRunForTheLatest() throws Exception {
        String id = created(owner, "key-missed-01", daily("08:00", "UTC")).get("id").asString();
        List<JsonNode> runs = dispatchedFor(dispatch("2031-01-08T09:00:00Z"), id);
        assertThat(runs).hasSize(1);
        assertThat(runs.getFirst().get("dueAt").asString()).isEqualTo("2031-01-08T08:00:00Z");
        assertThat(stored(id).get("nextRunAt").asString()).isEqualTo("2031-01-09T08:00:00Z");
        assertThat(runs(id)).isEqualTo(1);
    }

    @Test
    void aScheduleAfterTheCampaignEndEnds() throws Exception {
        String id = created(owner, "key-ended-01", daily("08:00", "UTC")).get("id").asString();
        access.put(owner, new Access("NATIONAL_SUPERVISOR", 1, "BND_COUNTRY_A", LocalDate.parse("2031-01-04")));

        JsonNode response = dispatch("2031-01-05T09:00:00Z");
        assertThat(listed(response, "ended", id)).isTrue();
        assertThat(dispatchedFor(response, id)).isEmpty();
        assertThat(runs(id)).isZero();
        JsonNode schedule = stored(id);
        assertThat(schedule.get("status").asString()).isEqualTo("ENDED");
        assertThat(schedule.get("endReason").asString()).isEqualTo("CAMPAIGN_END");
        assertThat(schedule.get("effectiveEndDate").asString()).isEqualTo("2031-01-04");
        assertThat(schedule.has("nextRunAt")).isFalse();
    }

    @Test
    void anExtendedCampaignKeepsItsSchedule() throws Exception {
        String id = created(owner, "key-extended-01", daily("08:00", "UTC")).get("id").asString();
        access.put(owner, new Access("NATIONAL_SUPERVISOR", 1, "BND_COUNTRY_A", CAMPAIGN_END.plusMonths(1)));
        assertThat(dispatchedFor(dispatch("2031-01-05T09:00:00Z"), id)).hasSize(1);
        assertThat(stored(id).get("effectiveEndDate").asString()).isEqualTo(CAMPAIGN_END.plusMonths(1).toString());
    }

    @Test
    void anOwnerWithoutScopeIsSuspendedAndAudited() throws Exception {
        String id = created(owner, "key-suspend-01", daily("08:00", "UTC")).get("id").asString();
        access.remove(owner);

        JsonNode response = dispatch("2031-01-05T09:00:00Z");
        assertThat(listed(response, "suspended", id)).isTrue();
        assertThat(runs(id)).isZero();
        JsonNode schedule = stored(id);
        assertThat(schedule.get("status").asString()).isEqualTo("SUSPENDED");
        assertThat(schedule.get("suspendedReason").asString()).isEqualTo("SCOPE_DENIED");
        String outcome = jdbc.sql("SELECT outcome || ':' || reason_code || ':' || actor_uuid FROM audit_event"
                        + " WHERE object_id = :id AND action = 'SCOPE_REFUSED' AND object_type = 'SCHEDULE'")
                .param("id", id).query(String.class).single();
        assertThat(outcome).isEqualTo("REFUSED:SCOPE_DENIED:" + owner);
        assertThat(listed(dispatch("2031-01-05T09:00:00Z"), "suspended", id)).isFalse();
    }

    @Test
    void anUnknownStoredRoleIsDenied() throws Exception {
        String id = created(owner, "key-role-01", daily("08:00", "UTC")).get("id").asString();
        jdbc.sql("UPDATE report_schedule SET role_code = 'NOT_A_MAPPED_ROLE' WHERE id = :id").param("id", UUID.fromString(id)).update();
        assertThat(listed(dispatch("2031-01-05T09:00:00Z"), "suspended", id)).isTrue();
    }

    @Test
    void oneBadScheduleDoesNotStopTheOthers() throws Exception {
        String bad = created(owner, "key-bad-01", daily("08:00", "UTC")).get("id").asString();
        String good = created(peer, "key-good-01", daily("08:00", "UTC")).get("id").asString();
        doAnswer(call -> {
            Identity identity = call.getArgument(0);
            if (identity.uuid().equals(owner)) {
                throw new IllegalStateException("boom");
            }
            return scope(identity, call.getArgument(1));
        }).when(resolver).resolve(any(), anyString());

        JsonNode response = dispatch("2031-01-05T09:00:00Z");
        assertThat(dispatchedFor(response, good)).hasSize(1);
        assertThat(dispatchedFor(response, bad)).isEmpty();
        assertThat(stored(bad).get("status").asString()).isEqualTo("ACTIVE");
        assertThat(stored(bad).get("nextRunAt").asString()).isEqualTo("2031-01-05T08:00:00Z");
        assertThat(runs(bad)).isZero();
    }

    @Test
    void aScopeSourceOutageLeavesTheScheduleDue() throws Exception {
        String id = created(owner, "key-outage-01", daily("08:00", "UTC")).get("id").asString();
        doThrow(new ReportException(ErrorCode.SCOPE_SOURCE_UNAVAILABLE, "Down.", "Down.", Map.of()))
                .when(resolver).resolve(any(), anyString());
        JsonNode response = dispatch("2031-01-05T09:00:00Z");
        assertThat(listed(response, "suspended", id)).isFalse();
        assertThat(dispatchedFor(response, id)).isEmpty();
        assertThat(stored(id).get("status").asString()).isEqualTo("ACTIVE");
        assertThat(stored(id).get("nextRunAt").asString()).isEqualTo("2031-01-05T08:00:00Z");
        assertThat(runs(id)).isZero();
    }

    @Test
    void aOneOffScheduleEndsWhenItsRunIsMade() throws Exception {
        Map<String, Object> schedule = daily("08:00", "UTC");
        schedule.put("type", "NOW");
        schedule.put("parameters", Map.of());
        String id = created(owner, "key-now-01", schedule).get("id").asString();
        assertThat(stored(id).get("nextRunAt").asString()).isEqualTo("2031-01-05T06:00:00Z");

        assertThat(dispatchedFor(dispatch("2031-01-05T06:01:00Z"), id)).hasSize(1);
        JsonNode ended = stored(id);
        assertThat(ended.get("status").asString()).isEqualTo("ENDED");
        assertThat(ended.has("nextRunAt")).isFalse();
        String endReason = jdbc.sql("SELECT coalesce(end_reason, 'none') FROM report_schedule WHERE id = :id")
                .param("id", UUID.fromString(id)).query(String.class).single();
        assertThat(endReason).isEqualTo("none");
    }

    @Test
    void scheduledRunsLeaveOutPersonalData() throws Exception {
        Map<String, Object> schedule = daily("08:00", "UTC");
        schedule.put("spec", spec("BENEFICIARY_LIST"));
        String id = created(owner, "key-personal-01", schedule).get("id").asString();
        assertThat(dispatchedFor(dispatch("2031-01-05T09:00:00Z"), id)).hasSize(1);

        String stored = jdbc.sql("SELECT spec::text FROM report_run WHERE schedule_id = :id").param("id", UUID.fromString(id))
                .query(String.class).single();
        ReportSpec runSpec = json.readValue(stored, ReportSpec.class);
        ResolvedScope scope = scope(new Identity(owner, tenant, List.of("NATIONAL_SUPERVISOR")), CONTEXT);
        List<String> personal = specs.resolve(json.convertValue(spec("BENEFICIARY_LIST"), ReportSpec.class), scope).sheets().stream()
                .map(ResolvedSheet::columns).flatMap(List::stream).filter(SpecColumn::personal).map(SpecColumn::key).toList();
        assertThat(personal).isNotEmpty();
        assertThat(runSpec.getSheets()).isNotEmpty()
                .allSatisfy(sheet -> assertThat(sheet.getColumns()).isNotEmpty().doesNotContainAnyElementsOf(personal));
    }

    @Test
    void timeZoneAndDaylightSaving() throws Exception {
        when(clock.instant()).thenReturn(Instant.parse("2031-03-08T12:00:00Z"));
        Map<String, Object> schedule = daily("02:30", "America/New_York");
        schedule.put("endDate", "2031-03-09");
        String id = created(owner, "key-dst-01", schedule).get("id").asString();
        assertThat(stored(id).get("nextRunAt").asString()).isEqualTo("2031-03-09T07:30:00Z");

        assertThat(dispatchedFor(dispatch("2031-03-09T07:31:00Z"), id).getFirst().get("dueAt").asString())
                .isEqualTo("2031-03-09T07:30:00Z");
        assertThat(stored(id).get("nextRunAt").asString()).isEqualTo("2031-03-10T06:30:00Z");
        assertThat(listed(dispatch("2031-03-10T06:31:00Z"), "ended", id)).isTrue();
        assertThat(stored(id).get("endReason").asString()).isEqualTo("USER");

        when(clock.instant()).thenReturn(Instant.parse("2031-03-08T12:00:00Z"));
        String springForward = created(owner, "key-dst-02", daily("02:30", "America/New_York")).get("id").asString();
        dispatch("2031-03-09T07:31:00Z");
        assertThat(stored(springForward).get("nextRunAt").asString()).isEqualTo("2031-03-10T06:30:00Z");

        when(clock.instant()).thenReturn(Instant.parse("2031-11-01T12:00:00Z"));
        access.put(owner, new Access("NATIONAL_SUPERVISOR", 1, "BND_COUNTRY_A", LocalDate.parse("2031-12-31")));
        String fallBack = created(owner, "key-dst-03", daily("01:30", "America/New_York")).get("id").asString();
        assertThat(stored(fallBack).get("nextRunAt").asString()).isEqualTo("2031-11-02T05:30:00Z");
        dispatch("2031-11-02T05:31:00Z");
        assertThat(stored(fallBack).get("nextRunAt").asString()).isEqualTo("2031-11-03T06:30:00Z");
        assertThat(runs(fallBack)).isEqualTo(1);
    }

    @Disabled("Pending UserDirectoryPort.roles from the HRMS branch: OwnerRoles still returns the role stored at create "
            + "time (rulebook assumption A-9). Switch this on when OwnerRoles reads the directory.")
    @Test
    void scopeMatrixRoleRemovedAfterTheScheduleWasCreatedSuspendsIt() throws Exception {
        String id = created(owner, "key-matrix-01", daily("08:00", "UTC")).get("id").asString();
        access.put(owner, new Access("TEAM_SUPERVISOR", 5, "BND_LOCALITY_A1", CAMPAIGN_END));
        assertThat(listed(dispatch("2031-01-05T09:00:00Z"), "suspended", id)).isTrue();
    }
}
