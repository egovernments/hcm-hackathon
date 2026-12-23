package org.egov.hcm.report.store;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.egov.hcm.report.TestContainersConfig;
import org.egov.hcm.report.store.NotificationRepository.ChannelStatus;
import org.egov.hcm.report.store.NotificationRepository.Inserted;
import org.egov.hcm.report.store.NotificationRepository.NewNotification;
import org.egov.hcm.report.store.NotificationRepository.Notification;
import org.egov.hcm.report.store.NotificationRepository.Query;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@SpringBootTest
@Import(TestContainersConfig.class)
class NotificationRepositoryTests {

    static final Instant T0 = Instant.parse("2030-01-01T00:00:00Z");
    static final List<ChannelStatus> PENDING = List.of(new ChannelStatus("IN_APP", "PENDING", null));

    @Autowired
    NotificationRepository notifications;

    final String tenant = "t" + UUID.randomUUID().toString().replace("-", "");
    final UUID me = UUID.randomUUID();

    NewNotification notification(String tenantId, UUID recipient, String eventType, UUID objectId, Instant at) {
        return new NewNotification(tenantId, recipient, eventType, "HCM_NOTIFY_" + eventType + "_TITLE", "Your report is ready.",
                "REPORT_RUN", objectId, PENDING, at);
    }

    Notification add(String eventType, Instant at) {
        return notifications.insertIfAbsent(notification(tenant, me, eventType, UUID.randomUUID(), at)).notification();
    }

    Query query(boolean unreadOnly, Instant since, List<String> eventTypes, int limit, int offset) {
        return new Query(tenant, me, unreadOnly, since, eventTypes, limit, offset);
    }

    @Test
    void insertStoresEveryFieldUnread() {
        UUID object = UUID.randomUUID();
        Inserted in = notifications.insertIfAbsent(notification(tenant, me, "REPORT_READY", object, T0));
        Notification n = in.notification();
        assertThat(in.created()).isTrue();
        assertThat(n.id()).isNotNull();
        assertThat(n.tenantId()).isEqualTo(tenant);
        assertThat(n.recipient()).isEqualTo(me);
        assertThat(n.eventType()).isEqualTo("REPORT_READY");
        assertThat(n.titleCode()).isEqualTo("HCM_NOTIFY_REPORT_READY_TITLE");
        assertThat(n.text()).isEqualTo("Your report is ready.");
        assertThat(n.objectType()).isEqualTo("REPORT_RUN");
        assertThat(n.objectId()).isEqualTo(object);
        assertThat(n.channels()).isEqualTo(PENDING);
        assertThat(n.createdAt()).isEqualTo(T0);
        assertThat(n.readAt()).isNull();
    }

    @Test
    void theSameEventForTheSameRecipientIsStoredOnce() {
        UUID object = UUID.randomUUID();
        Inserted first = notifications.insertIfAbsent(notification(tenant, me, "REPORT_READY", object, T0));
        Inserted again = notifications.insertIfAbsent(notification(tenant, me, "REPORT_READY", object, T0.plusSeconds(5)));
        assertThat(again.created()).isFalse();
        assertThat(again.notification().id()).isEqualTo(first.notification().id());
        assertThat(again.notification().createdAt()).isEqualTo(T0);

        UUID other = UUID.randomUUID();
        assertThat(notifications.insertIfAbsent(notification(tenant, other, "REPORT_READY", object, T0)).created()).isTrue();
        assertThat(notifications.insertIfAbsent(notification(tenant, me, "REPORT_FAILED", object, T0)).created()).isTrue();
        assertThat(notifications.insertIfAbsent(notification("z" + tenant, me, "REPORT_READY", object, T0)).created()).isTrue();
        assertThat(notifications.search(query(false, null, null, 10, 0)).totalCount()).isEqualTo(2);
    }

    @Test
    void searchFiltersPagesAndOrdersNewestFirst() {
        Notification n0 = add("REPORT_READY", T0);
        Notification n1 = add("REPORT_FAILED", T0.plus(1, ChronoUnit.HOURS));
        Notification n2 = add("REPORT_READY", T0.plus(2, ChronoUnit.HOURS));
        Notification n3 = add("REPORT_SHARED", T0.plus(3, ChronoUnit.HOURS));
        notifications.acknowledge(tenant, me, List.of(n3.id()), T0.plus(4, ChronoUnit.HOURS));

        Page<Notification> all = notifications.search(query(false, null, null, 10, 0));
        assertThat(all.totalCount()).isEqualTo(4);
        assertThat(all.items()).extracting(Notification::id).containsExactly(n3.id(), n2.id(), n1.id(), n0.id());

        Page<Notification> page = notifications.search(query(false, null, null, 2, 1));
        assertThat(page.totalCount()).isEqualTo(4);
        assertThat(page.items()).extracting(Notification::id).containsExactly(n2.id(), n1.id());

        Page<Notification> unread = notifications.search(query(true, null, null, 10, 0));
        assertThat(unread.items()).extracting(Notification::id).containsExactly(n2.id(), n1.id(), n0.id());

        Page<Notification> since = notifications.search(query(false, T0.plus(1, ChronoUnit.HOURS), null, 10, 0));
        assertThat(since.items()).extracting(Notification::id).containsExactly(n3.id(), n2.id());

        Page<Notification> typed = notifications.search(query(false, null, List.of("REPORT_READY", "REPORT_SHARED"), 10, 0));
        assertThat(typed.totalCount()).isEqualTo(3);
        assertThat(typed.items()).extracting(Notification::id).containsExactly(n3.id(), n2.id(), n0.id());

        assertThat(notifications.search(query(false, null, List.of(), 10, 0)).totalCount()).isEqualTo(4);
        assertThat(notifications.search(query(true, T0, List.of("REPORT_READY"), 10, 0)).items())
                .extracting(Notification::id).containsExactly(n2.id());
    }

    @Test
    void rowsCreatedAtTheSameTimeAreOrderedById() {
        List<UUID> ids = List.of(add("REPORT_READY", T0).id(), add("REPORT_FAILED", T0).id(), add("REPORT_SHARED", T0).id());
        List<UUID> expected = ids.stream().sorted((a, b) -> b.toString().compareTo(a.toString())).toList();
        assertThat(notifications.search(query(false, null, null, 10, 0)).items()).extracting(Notification::id)
                .containsExactlyElementsOf(expected);
        assertThat(notifications.search(query(false, null, null, 1, 1)).items()).extracting(Notification::id)
                .containsExactly(expected.get(1));
    }

    @Test
    void otherRecipientsAndTenantsAreNeverReturnedNorCounted() {
        Notification mine = add("REPORT_READY", T0);
        notifications.insertIfAbsent(notification(tenant, UUID.randomUUID(), "REPORT_READY", UUID.randomUUID(), T0));
        notifications.insertIfAbsent(notification("z" + tenant, me, "REPORT_READY", UUID.randomUUID(), T0));
        Page<Notification> page = notifications.search(query(false, null, null, 10, 0));
        assertThat(page.items()).extracting(Notification::id).containsExactly(mine.id());
        assertThat(page.totalCount()).isEqualTo(1);
        assertThat(notifications.unreadCount(tenant, me)).isEqualTo(1);
    }

    @Test
    void unreadCountFollowsAcknowledgement() {
        Notification a = add("REPORT_READY", T0);
        add("REPORT_FAILED", T0.plusSeconds(1));
        assertThat(notifications.unreadCount(tenant, me)).isEqualTo(2);
        notifications.acknowledge(tenant, me, List.of(a.id()), T0.plusSeconds(10));
        assertThat(notifications.unreadCount(tenant, me)).isEqualTo(1);
        assertThat(notifications.unreadCount(tenant, UUID.randomUUID())).isZero();
    }

    @Test
    void acknowledgeKeepsTheFirstReadTimeAndTouchesOnlyTheCallersRows() {
        Notification a = add("REPORT_READY", T0);
        Notification b = add("REPORT_FAILED", T0.plusSeconds(1));
        Notification others = notifications.insertIfAbsent(notification(tenant, UUID.randomUUID(), "REPORT_READY", UUID.randomUUID(), T0)).notification();
        Notification otherTenant = notifications.insertIfAbsent(notification("z" + tenant, me, "REPORT_READY", UUID.randomUUID(), T0)).notification();
        Instant firstRead = T0.plus(1, ChronoUnit.HOURS);

        List<Notification> read = notifications.acknowledge(tenant, me,
                List.of(a.id(), others.id(), otherTenant.id(), UUID.randomUUID()), firstRead);
        assertThat(read).extracting(Notification::id).containsExactly(a.id());
        assertThat(read.getFirst().readAt()).isEqualTo(firstRead);

        List<Notification> again = notifications.acknowledge(tenant, me, List.of(b.id(), a.id(), a.id()), firstRead.plus(1, ChronoUnit.HOURS));
        assertThat(again).extracting(Notification::id).containsExactly(b.id(), a.id());
        assertThat(again.get(0).readAt()).isEqualTo(firstRead.plus(1, ChronoUnit.HOURS));
        assertThat(again.get(1).readAt()).isEqualTo(firstRead);

        assertThat(notifications.unreadCount(otherTenant.tenantId(), me)).isEqualTo(1);
        assertThat(notifications.unreadCount(tenant, others.recipient())).isEqualTo(1);
        assertThat(notifications.acknowledge(tenant, me, List.of(), firstRead)).isEmpty();
    }

    @Test
    void channelStatusesAreRecordedOnlyWithinTheTenant() {
        Notification n = add("REPORT_READY", T0);
        List<ChannelStatus> sent = List.of(new ChannelStatus("IN_APP", "SENT", null),
                new ChannelStatus("EMAIL", "FAILED", "NOTIFICATION_FAILED"));
        assertThat(notifications.recordChannels(n.id(), "z" + tenant, sent)).isFalse();
        assertThat(notifications.search(query(false, null, null, 10, 0)).items().getFirst().channels()).isEqualTo(PENDING);
        assertThat(notifications.recordChannels(n.id(), tenant, sent)).isTrue();
        assertThat(notifications.search(query(false, null, null, 10, 0)).items().getFirst().channels()).isEqualTo(sent);
    }
}
