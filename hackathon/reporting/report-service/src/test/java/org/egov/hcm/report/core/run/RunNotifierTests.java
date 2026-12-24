package org.egov.hcm.report.core.run;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.core.notification.NotificationService;
import org.egov.hcm.report.store.NotificationRepository.ChannelStatus;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.Run;
import org.egov.hcm.report.store.ScheduleRepository;
import org.egov.hcm.report.store.ScheduleRepository.Schedule;
import org.egov.hcm.report.store.ShareRepository;
import org.junit.jupiter.api.Test;

class RunNotifierTests {

    static final String TENANT = "tenant.a";

    @Test
    void theRecipientsAreToldWhenTheOwnerCannotBe() {
        UUID id = UUID.randomUUID();
        UUID scheduleId = UUID.randomUUID();
        UUID owner = UUID.randomUUID();
        UUID recipient = UUID.randomUUID();
        List<String> channels = List.of("IN_APP");
        Run run = mock(Run.class);
        when(run.id()).thenReturn(id);
        when(run.tenantId()).thenReturn(TENANT);
        when(run.owner()).thenReturn(owner);
        when(run.scheduleId()).thenReturn(scheduleId);
        when(run.status()).thenReturn("COMPLETED");
        Schedule schedule = mock(Schedule.class);
        when(schedule.recipients()).thenReturn(List.of(recipient));
        when(schedule.channels()).thenReturn(channels);
        RunRepository runs = mock(RunRepository.class);
        when(runs.findForExecution(id, TENANT)).thenReturn(Optional.of(run));
        ScheduleRepository schedules = mock(ScheduleRepository.class);
        when(schedules.find(scheduleId, TENANT)).thenReturn(Optional.of(schedule));
        RunAccess access = mock(RunAccess.class);
        when(access.covers(TENANT, recipient, run)).thenReturn(true);
        NotificationService notifications = mock(NotificationService.class);
        when(notifications.notify(any(), eq(List.of(owner)), any(), any(), any(), any(), any()))
                .thenThrow(new IllegalStateException("synthetic store failure"));

        new RunNotifier(notifications, runs, schedules, mock(ShareRepository.class), access).finished(TENANT, id);

        verify(notifications).notify(eq(TENANT), eq(List.of(recipient)), eq("REPORT_READY"), any(), any(), any(), eq(channels));
    }

    @Test
    void aLoggedMessageIsNotADelivery() {
        assertThat(sent("LOGGED")).isFalse();
        assertThat(sent("FAILED")).isFalse();
        assertThat(sent()).isFalse();
        assertThat(sent("FAILED", "LOGGED", "SENT")).isTrue();
    }

    private static boolean sent(String... statuses) {
        return new Shares.Sent(UUID.randomUUID(), List.of(statuses).stream().map(s -> new ChannelStatus("EMAIL", s, null)).toList())
                .delivered();
    }
}
