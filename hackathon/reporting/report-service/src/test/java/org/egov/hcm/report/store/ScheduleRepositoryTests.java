package org.egov.hcm.report.store;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.egov.hcm.report.TestContainersConfig;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.store.ScheduleRepository.Inserted;
import org.egov.hcm.report.store.ScheduleRepository.NewSchedule;
import org.egov.hcm.report.store.ScheduleRepository.Query;
import org.egov.hcm.report.store.ScheduleRepository.Schedule;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@Import(TestContainersConfig.class)
class ScheduleRepositoryTests {

    static final Instant T0 = Instant.parse("2030-01-01T00:00:00Z");
    static final Instant EARLY = Instant.parse("2020-01-01T00:00:00Z");

    @Autowired
    ScheduleRepository schedules;

    @Autowired
    PlatformTransactionManager txManager;

    @Autowired
    JsonMapper json;

    final String tenant = "t" + UUID.randomUUID().toString().replace("-", "");
    final String context = "CTX_A";
    final String scope = tenant + ":CTX_A:ROLE_A:BND_DISTRICT_A1";
    final UUID owner = UUID.randomUUID();

    NewSchedule schedule(UUID who, String scopeKey, String key, String hash, Instant next, Instant createdAt) {
        return new NewSchedule(tenant, context, who, "ROLE_A", scopeKey, "VISITS_BASE",
                json.readTree("{\"templateCode\":\"VISITS_BASE\"}"), "DAILY", json.readTree("{\"timeOfDay\":\"08:00\"}"),
                "UTC", LocalDate.parse("2030-06-30"), List.of(UUID.randomUUID()), List.of("IN_APP"), next, key, hash, createdAt);
    }

    Schedule due(String key, Instant next) {
        return schedules.insertOrGetExisting(schedule(owner, scope, key, "h", next, T0)).schedule();
    }

    Schedule get(UUID id) {
        return schedules.findVisible(id, tenant, context, owner, scope, HistoryVisibility.OWN).orElseThrow();
    }

    @Test
    void insertStoresEveryFieldAndStartsActive() {
        NewSchedule n = schedule(owner, scope, "key-00000001", "h", T0.plus(1, ChronoUnit.DAYS), T0);
        Inserted in = schedules.insertOrGetExisting(n);
        Schedule s = in.schedule();
        assertThat(in.created()).isTrue();
        assertThat(s.status()).isEqualTo("ACTIVE");
        assertThat(s.type()).isEqualTo("DAILY");
        assertThat(s.parameters()).isEqualTo(n.parameters());
        assertThat(s.spec()).isEqualTo(n.spec());
        assertThat(s.timezone()).isEqualTo("UTC");
        assertThat(s.endDate()).isEqualTo(LocalDate.parse("2030-06-30"));
        assertThat(s.recipients()).isEqualTo(n.recipients());
        assertThat(s.channels()).containsExactly("IN_APP");
        assertThat(s.nextRunAt()).isEqualTo(T0.plus(1, ChronoUnit.DAYS));
        assertThat(s.lastRunAt()).isNull();
        assertThat(s.lastRunId()).isNull();
        assertThat(s.createdAt()).isEqualTo(T0);
    }

    @Test
    void sameKeyAndBodyReturnsTheFirstScheduleAndOtherBodyIsFlagged() {
        Schedule first = schedules.insertOrGetExisting(schedule(owner, scope, "key-00000002", "h1", T0, T0)).schedule();
        Inserted same = schedules.insertOrGetExisting(schedule(owner, scope, "key-00000002", "h1", T0, T0));
        Inserted other = schedules.insertOrGetExisting(schedule(owner, scope, "key-00000002", "h2", T0, T0));
        assertThat(same.created()).isFalse();
        assertThat(same.sameBody()).isTrue();
        assertThat(same.schedule().id()).isEqualTo(first.id());
        assertThat(other.sameBody()).isFalse();
    }

    @Test
    void findDueReturnsActiveSchedulesBeforeTheCutoffInOrder() {
        Schedule late = due("key-00000010", T0.plus(2, ChronoUnit.HOURS));
        Schedule early = due("key-00000011", T0.plus(1, ChronoUnit.HOURS));
        Schedule future = due("key-00000012", T0.plus(9, ChronoUnit.HOURS));
        Schedule suspended = due("key-00000013", T0.plus(1, ChronoUnit.HOURS));
        schedules.suspend(suspended.id(), tenant, "OUT_OF_SCOPE");
        Schedule cancelled = due("key-00000014", T0.plus(1, ChronoUnit.HOURS));
        schedules.cancel(cancelled.id(), tenant);

        List<UUID> found = inTx(() -> schedules.findDue(T0.plus(3, ChronoUnit.HOURS), 100)).stream()
                .filter(s -> s.tenantId().equals(tenant)).map(Schedule::id).toList();
        assertThat(found).containsExactly(early.id(), late.id());
        assertThat(inTx(() -> schedules.findDue(T0.plus(3, ChronoUnit.HOURS), 1)).stream().filter(s -> s.tenantId().equals(tenant))).hasSizeLessThanOrEqualTo(1);
        assertThat(found).doesNotContain(future.id());
    }

    @Test
    void findDueNeedsATransaction() {
        assertThatThrownBy(() -> schedules.findDue(T0, 1)).isInstanceOf(IllegalTransactionStateException.class);
    }

    @Test
    void concurrentDispatchersNeverTakeTheSameSchedule() throws Exception {
        List<UUID> ids = List.of(
                due("key-00000020", EARLY.plusSeconds(1)).id(), due("key-00000021", EARLY.plusSeconds(2)).id(),
                due("key-00000022", EARLY.plusSeconds(3)).id(), due("key-00000023", EARLY.plusSeconds(4)).id());
        Instant cutoff = EARLY.plus(1, ChronoUnit.HOURS);
        CountDownLatch firstHoldsLocks = new CountDownLatch(1);
        CountDownLatch secondDone = new CountDownLatch(1);
        TransactionTemplate tx = new TransactionTemplate(txManager);

        CompletableFuture<List<UUID>> first = CompletableFuture.supplyAsync(() -> tx.execute(status -> {
            List<UUID> taken = mine(schedules.findDue(cutoff, 4));
            firstHoldsLocks.countDown();
            await(secondDone);
            return taken;
        }));
        await(firstHoldsLocks);
        List<UUID> second = tx.execute(status -> mine(schedules.findDue(cutoff, 4)));
        secondDone.countDown();
        List<UUID> firstTaken = first.get(30, TimeUnit.SECONDS);

        ids.forEach(id -> schedules.cancel(id, tenant));
        assertThat(firstTaken).hasSize(4).containsExactlyElementsOf(ids);
        assertThat(second).isEmpty();
    }

    @Test
    void secondDispatcherTakesTheRowsTheFirstDidNotLock() throws Exception {
        List<UUID> ids = List.of(
                due("key-00000030", EARLY.plusSeconds(1)).id(), due("key-00000031", EARLY.plusSeconds(2)).id(),
                due("key-00000032", EARLY.plusSeconds(3)).id(), due("key-00000033", EARLY.plusSeconds(4)).id());
        Instant cutoff = EARLY.plus(1, ChronoUnit.HOURS);
        CountDownLatch firstHoldsLocks = new CountDownLatch(1);
        CountDownLatch secondDone = new CountDownLatch(1);
        TransactionTemplate tx = new TransactionTemplate(txManager);

        CompletableFuture<List<UUID>> first = CompletableFuture.supplyAsync(() -> tx.execute(status -> {
            List<UUID> taken = mine(schedules.findDue(cutoff, 2));
            firstHoldsLocks.countDown();
            await(secondDone);
            return taken;
        }));
        await(firstHoldsLocks);
        List<UUID> second = tx.execute(status -> mine(schedules.findDue(cutoff, 10)));
        secondDone.countDown();
        List<UUID> firstTaken = first.get(30, TimeUnit.SECONDS);

        ids.forEach(id -> schedules.cancel(id, tenant));
        assertThat(firstTaken).containsExactly(ids.get(0), ids.get(1));
        assertThat(second).containsExactly(ids.get(2), ids.get(3));
    }

    @Test
    void advanceIsGuardedOnTheExpectedNextRunAt() {
        Instant next = T0.plus(1, ChronoUnit.HOURS);
        Schedule s = due("key-00000040", next);
        UUID run = UUID.randomUUID();
        Instant tomorrow = next.plus(1, ChronoUnit.DAYS);
        assertThat(schedules.advance(s.id(), tenant, next.plusSeconds(1), tomorrow, run, next)).isFalse();
        assertThat(get(s.id()).nextRunAt()).isEqualTo(next);
        assertThat(schedules.advance(s.id(), tenant, next, tomorrow, run, next)).isTrue();
        assertThat(schedules.advance(s.id(), tenant, next, tomorrow.plus(1, ChronoUnit.DAYS), run, next)).isFalse();
        Schedule after = get(s.id());
        assertThat(after.nextRunAt()).isEqualTo(tomorrow);
        assertThat(after.lastRunId()).isEqualTo(run);
        assertThat(after.lastRunAt()).isEqualTo(next);
        assertThat(after.version()).isEqualTo(1L);
    }

    @Test
    void advanceDoesNotApplyToANonActiveSchedule() {
        Instant next = T0.plus(1, ChronoUnit.HOURS);
        Schedule s = due("key-00000041", next);
        schedules.suspend(s.id(), tenant, "OUT_OF_SCOPE");
        assertThat(schedules.advance(s.id(), tenant, next, next.plusSeconds(60), UUID.randomUUID(), next)).isFalse();
    }

    @Test
    void cancelRules() {
        Schedule active = due("key-00000050", T0);
        assertThat(schedules.cancel(active.id(), "other.tenant")).isFalse();
        assertThat(schedules.cancel(active.id(), tenant)).isTrue();
        Schedule cancelled = get(active.id());
        assertThat(cancelled.status()).isEqualTo("CANCELLED");
        assertThat(cancelled.nextRunAt()).isNull();
        assertThat(schedules.cancel(active.id(), tenant)).isFalse();

        Schedule suspended = due("key-00000051", T0);
        schedules.suspend(suspended.id(), tenant, "OUT_OF_SCOPE");
        assertThat(schedules.cancel(suspended.id(), tenant)).isTrue();

        Schedule ended = due("key-00000052", T0);
        schedules.end(ended.id(), tenant, "USER");
        assertThat(schedules.cancel(ended.id(), tenant)).isFalse();
        assertThat(get(ended.id()).status()).isEqualTo("ENDED");
    }

    @Test
    void endAndSuspendRules() {
        Schedule s = due("key-00000060", T0);
        assertThat(schedules.suspend(s.id(), tenant, "OUT_OF_SCOPE")).isTrue();
        Schedule suspended = get(s.id());
        assertThat(suspended.status()).isEqualTo("SUSPENDED");
        assertThat(suspended.statusReason()).isEqualTo("OUT_OF_SCOPE");
        assertThat(schedules.suspend(s.id(), tenant, "OUT_OF_SCOPE")).isFalse();
        assertThat(schedules.end(s.id(), tenant, "CAMPAIGN_END")).isTrue();
        Schedule ended = get(s.id());
        assertThat(ended.status()).isEqualTo("ENDED");
        assertThat(ended.endReason()).isEqualTo("CAMPAIGN_END");
        assertThat(ended.nextRunAt()).isNull();
        assertThat(schedules.end(s.id(), tenant, "USER")).isFalse();
        assertThat(schedules.suspend(s.id(), tenant, "OUT_OF_SCOPE")).isFalse();
    }

    @Test
    void everyUpdateIsBoundToTheTenant() {
        Instant next = T0.plus(1, ChronoUnit.HOURS);
        Schedule s = due("key-00000071", next);
        String other = "z" + tenant;
        assertThat(schedules.advance(s.id(), other, next, next.plusSeconds(60), UUID.randomUUID(), next)).isFalse();
        assertThat(schedules.suspend(s.id(), other, "OUT_OF_SCOPE")).isFalse();
        assertThat(schedules.end(s.id(), other, "USER")).isFalse();
        assertThat(schedules.setEffectiveEnd(s.id(), other, LocalDate.parse("2030-05-01"), "USER")).isFalse();
        assertThat(schedules.cancel(s.id(), other)).isFalse();
        Schedule after = get(s.id());
        assertThat(after.status()).isEqualTo("ACTIVE");
        assertThat(after.version()).isEqualTo(0L);
    }

    @Test
    void visibilityWithoutAScopeKeyShowsOnlyOwnSchedules() {
        UUID peer = UUID.randomUUID();
        UUID mine = schedules.insertOrGetExisting(schedule(owner, scope, "key-00000083", "h", T0, T0)).schedule().id();
        UUID peers = schedules.insertOrGetExisting(schedule(peer, scope, "key-00000084", "h", T0, T0)).schedule().id();
        assertThat(visible(mine, owner, null, HistoryVisibility.SCOPE)).isTrue();
        assertThat(visible(peers, owner, null, HistoryVisibility.SCOPE)).isFalse();
        Query q = new Query(tenant, context, owner, null, HistoryVisibility.SCOPE, null, null, false, 10, 0);
        assertThat(schedules.search(q).items()).extracting(Schedule::id).containsExactly(mine);
    }

    @Test
    void effectiveEndDateIsKept() {
        Schedule s = due("key-00000070", T0);
        assertThat(schedules.setEffectiveEnd(s.id(), tenant, LocalDate.parse("2030-05-01"), "USER")).isTrue();
        Schedule after = get(s.id());
        assertThat(after.effectiveEndDate()).isEqualTo(LocalDate.parse("2030-05-01"));
        assertThat(after.endReason()).isEqualTo("USER");
    }

    @Test
    void visibilityMatrix() {
        UUID peer = UUID.randomUUID();
        String otherScope = tenant + ":CTX_A:ROLE_A:BND_DISTRICT_B1";
        UUID mine = schedules.insertOrGetExisting(schedule(owner, scope, "key-00000080", "h", T0, T0)).schedule().id();
        UUID peers = schedules.insertOrGetExisting(schedule(peer, scope, "key-00000081", "h", T0, T0)).schedule().id();
        UUID otherScopeRun = schedules.insertOrGetExisting(schedule(peer, otherScope, "key-00000082", "h", T0, T0)).schedule().id();

        assertThat(visible(mine, owner, scope, HistoryVisibility.OWN)).isTrue();
        assertThat(visible(peers, owner, scope, HistoryVisibility.OWN)).isFalse();
        assertThat(visible(peers, owner, scope, HistoryVisibility.SCOPE)).isTrue();
        assertThat(visible(otherScopeRun, owner, scope, HistoryVisibility.SCOPE)).isFalse();
        assertThat(schedules.findVisible(mine, "other.tenant", context, owner, scope, HistoryVisibility.SCOPE)).isEmpty();
        assertThat(schedules.findVisible(mine, tenant, "CTX_B", owner, scope, HistoryVisibility.SCOPE)).isEmpty();
    }

    @Test
    void searchFiltersPagingAndCount() {
        UUID peer = UUID.randomUUID();
        Schedule a = schedules.insertOrGetExisting(schedule(owner, scope, "key-00000090", "h", T0, T0)).schedule();
        Schedule b = schedules.insertOrGetExisting(schedule(owner, scope, "key-00000091", "h", T0, T0.plusSeconds(10))).schedule();
        Schedule c = schedules.insertOrGetExisting(schedule(peer, scope, "key-00000092", "h", T0, T0.plusSeconds(20))).schedule();
        schedules.insertOrGetExisting(schedule(peer, tenant + ":CTX_A:ROLE_A:BND_DISTRICT_B1", "key-00000093", "h", T0, T0.plusSeconds(30)));
        schedules.cancel(b.id(), tenant);

        Page<Schedule> all = schedules.search(query(HistoryVisibility.SCOPE, null, null, false, 10, 0));
        assertThat(all.totalCount()).isEqualTo(3);
        assertThat(all.items()).extracting(Schedule::id).containsExactly(c.id(), b.id(), a.id());
        assertThat(schedules.search(query(HistoryVisibility.SCOPE, null, null, false, 1, 1)).items()).extracting(Schedule::id).containsExactly(b.id());
        assertThat(schedules.search(query(HistoryVisibility.OWN, null, null, false, 10, 0)).totalCount()).isEqualTo(2);
        assertThat(schedules.search(query(HistoryVisibility.SCOPE, null, null, true, 10, 0)).totalCount()).isEqualTo(2);
        assertThat(schedules.search(query(HistoryVisibility.SCOPE, null, List.of("CANCELLED"), false, 10, 0)).items()).extracting(Schedule::id).containsExactly(b.id());
        assertThat(schedules.search(query(HistoryVisibility.SCOPE, List.of(a.id(), c.id()), null, false, 10, 0)).totalCount()).isEqualTo(2);
        assertThat(schedules.search(new Query("z" + tenant, context, owner, scope, HistoryVisibility.SCOPE, null, null, false, 10, 0)).totalCount()).isZero();
        assertThat(schedules.search(new Query(tenant, "CTX_B", owner, scope, HistoryVisibility.SCOPE, null, null, false, 10, 0)).totalCount()).isZero();
    }

    boolean visible(UUID id, UUID caller, String scopeKey, HistoryVisibility visibility) {
        return schedules.findVisible(id, tenant, context, caller, scopeKey, visibility).isPresent();
    }

    Query query(HistoryVisibility visibility, List<UUID> ids, List<String> statuses, boolean mine, int limit, int offset) {
        return new Query(tenant, context, owner, scope, visibility, ids, statuses, mine, limit, offset);
    }

    List<UUID> mine(List<Schedule> found) {
        return found.stream().filter(s -> s.tenantId().equals(tenant)).map(Schedule::id).toList();
    }

    <T> T inTx(java.util.function.Supplier<T> work) {
        return new TransactionTemplate(txManager).execute(status -> work.get());
    }

    static void await(CountDownLatch latch) {
        try {
            if (!latch.await(30, TimeUnit.SECONDS)) throw new IllegalStateException("timed out");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
