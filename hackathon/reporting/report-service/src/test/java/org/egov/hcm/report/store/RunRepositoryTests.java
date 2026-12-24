package org.egov.hcm.report.store;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.IntStream;
import org.egov.hcm.report.TestContainersConfig;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.store.RunRepository.Inserted;
import org.egov.hcm.report.store.RunRepository.NewRun;
import org.egov.hcm.report.store.RunRepository.Query;
import org.egov.hcm.report.store.RunRepository.Run;
import org.egov.hcm.report.store.RunRepository.StoredFile;
import org.egov.hcm.report.store.RunRepository.Usage;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@Import(TestContainersConfig.class)
class RunRepositoryTests {

    static final Instant T0 = Instant.parse("2030-01-01T00:00:00Z");
    static final long LEASE = 60;

    @Autowired
    RunRepository runs;

    @Autowired
    JsonMapper json;

    @Autowired
    JdbcClient jdbc;

    final String tenant = "t" + UUID.randomUUID().toString().replace("-", "");
    final String context = "CTX_A";
    final String scope = tenant + ":CTX_A:ROLE_A:BND_DISTRICT_A1";
    final UUID owner = UUID.randomUUID();

    NewRun run(String key, String hash) {
        return new NewRun(tenant, context, scope, owner, "ROLE_A", "VISITS_BASE", 1, spec(), "USER", null, null,
                "CSV", "en_IN", "UTC", false, false, 10L, json.readTree("{\"parts\":1}"), key, hash, T0);
    }

    NewRun run(UUID who, String scopeKey, boolean isPrivate, String key, Instant createdAt) {
        return new NewRun(tenant, context, scopeKey, who, "ROLE_A", "VISITS_BASE", 1, spec(), "USER", null, null,
                "CSV", "en_IN", "UTC", isPrivate, false, 10L, null, key, "h", createdAt);
    }

    JsonNode spec() {
        return json.readTree("{\"templateCode\":\"VISITS_BASE\",\"boundaryCodes\":[\"BND_DISTRICT_A1\"]}");
    }

    Run queued() {
        return runs.insertOrGetExisting(run("key-" + UUID.randomUUID(), "h")).run();
    }

    @Test
    void insertStoresEveryFieldAndStartsQueued() {
        Inserted in = runs.insertOrGetExisting(run("key-00000001", "h1"));
        assertThat(in.created()).isTrue();
        Run r = in.run();
        assertThat(r.status()).isEqualTo("QUEUED");
        assertThat(r.stage()).isNull();
        assertThat(r.spec()).isEqualTo(spec());
        assertThat(r.filePlan().get("parts").asInt()).isEqualTo(1);
        assertThat(r.files()).isEmpty();
        assertThat(r.createdAt()).isEqualTo(T0);
        assertThat(r.estimatedRows()).isEqualTo(10L);
        assertThat(r.cancelRequested()).isFalse();
    }

    @Test
    void sameKeyAndBodyReturnsTheFirstRun() {
        Run first = runs.insertOrGetExisting(run("key-00000002", "h1")).run();
        Inserted again = runs.insertOrGetExisting(run("key-00000002", "h1"));
        assertThat(again.created()).isFalse();
        assertThat(again.sameBody()).isTrue();
        assertThat(again.run().id()).isEqualTo(first.id());
    }

    @Test
    void sameKeyWithAnotherBodyIsFlagged() {
        runs.insertOrGetExisting(run("key-00000003", "h1"));
        Inserted again = runs.insertOrGetExisting(run("key-00000003", "h2"));
        assertThat(again.created()).isFalse();
        assertThat(again.sameBody()).isFalse();
    }

    @Test
    void sameKeyForAnotherOwnerIsAnotherRun() {
        runs.insertOrGetExisting(run("key-00000004", "h"));
        Inserted other = runs.insertOrGetExisting(run(UUID.randomUUID(), scope, false, "key-00000004", T0));
        assertThat(other.created()).isTrue();
    }

    @Test
    void concurrentDoubleInsertCreatesOneRun() throws Exception {
        NewRun n = run("key-00000005", "h");
        List<Inserted> results = parallel(8, () -> runs.insertOrGetExisting(n));
        assertThat(results.stream().filter(Inserted::created)).hasSize(1);
        assertThat(results.stream().map(i -> i.run().id()).distinct()).hasSize(1);
    }

    @Test
    void scheduledRunIsUniquePerScheduleAndDueTime() {
        UUID schedule = UUID.randomUUID();
        Instant due = T0.plus(1, ChronoUnit.HOURS);
        NewRun n = scheduled(schedule, due);
        Inserted first = runs.insertOrGetExisting(n);
        Inserted repeat = runs.insertOrGetExisting(n);
        Inserted next = runs.insertOrGetExisting(scheduled(schedule, due.plus(1, ChronoUnit.DAYS)));
        assertThat(first.created()).isTrue();
        assertThat(repeat.created()).isFalse();
        assertThat(repeat.run().id()).isEqualTo(first.run().id());
        assertThat(next.created()).isTrue();
        assertThat(first.run().trigger()).isEqualTo("SCHEDULE");
        assertThat(first.run().dueAt()).isEqualTo(due);
    }

    @Test
    void concurrentScheduledDispatchCreatesOneRun() throws Exception {
        NewRun n = scheduled(UUID.randomUUID(), T0);
        List<Inserted> results = parallel(8, () -> runs.insertOrGetExisting(n));
        assertThat(results.stream().filter(Inserted::created)).hasSize(1);
    }

    NewRun scheduled(UUID schedule, Instant due) {
        return new NewRun(tenant, context, scope, owner, "ROLE_A", "VISITS_BASE", 1, spec(), "SCHEDULE", schedule, due,
                "CSV", "en_IN", "UTC", false, false, null, null, null, null, T0);
    }

    @Test
    void happyPathQueuedRunningCompleted() {
        Run r = queued();
        assertThat(runs.claim(r.id(), tenant, "wf-1", T0.plusSeconds(1), LEASE)).isPresent();
        assertThat(runs.setStage(r.id(), tenant, attempt(r.id()), "QUERYING")).isTrue();
        assertThat(runs.setStage(r.id(), tenant, attempt(r.id()), "WRITING")).isTrue();
        List<StoredFile> files = List.of(new StoredFile(1, "report_part1.csv", "text/csv", 10L, 0, 0.1, "store-ref-1"));
        JsonNode summary = json.readTree("{\"text\":\"ten rows\",\"source\":\"TEMPLATE\"}");
        assertThat(runs.complete(r.id(), tenant, attempt(r.id()), files, 10, summary, T0.plusSeconds(5))).isTrue();
        Run done = runs.findForExecution(r.id(), tenant).orElseThrow();
        assertThat(done.status()).isEqualTo("COMPLETED");
        assertThat(done.stage()).isNull();
        assertThat(done.workflowRunId()).isEqualTo("wf-1");
        assertThat(done.writtenRows()).isEqualTo(10L);
        assertThat(done.files()).containsExactlyElementsOf(files);
        assertThat(done.summary()).isEqualTo(summary);
        assertThat(done.startedAt()).isEqualTo(T0.plusSeconds(1));
        assertThat(done.finishedAt()).isEqualTo(T0.plusSeconds(5));
        assertThat(done.version()).isEqualTo(4L);
    }

    @Test
    void failureKeepsCodeReasonAndRetryable() {
        Run r = queued();
        runs.claim(r.id(), tenant, null, T0, LEASE);
        assertThat(runs.fail(r.id(), tenant, attempt(r.id()), "STORE_UNAVAILABLE", "x".repeat(900), true, T0.plusSeconds(2))).isTrue();
        Run failed = runs.findForExecution(r.id(), tenant).orElseThrow();
        assertThat(failed.status()).isEqualTo("FAILED");
        assertThat(failed.failureCode()).isEqualTo("STORE_UNAVAILABLE");
        assertThat(failed.failureReason()).hasSize(500);
        assertThat(failed.retryable()).isTrue();
    }

    @Test
    void queuedRunCanFailButTerminalRunsCannotChange() {
        Run r = queued();
        assertThat(runs.fail(r.id(), tenant, attempt(r.id()), "INTERNAL_ERROR", "r", false, T0)).isTrue();
        assertThat(runs.fail(r.id(), tenant, attempt(r.id()), "INTERNAL_ERROR", "again", false, T0)).isFalse();
        assertThat(runs.claim(r.id(), tenant, null, T0, LEASE)).isEmpty();
        assertThat(runs.requestCancel(r.id(), tenant, T0)).isFalse();
        assertThat(runs.markCancelled(r.id(), tenant, attempt(r.id()), T0)).isFalse();
        assertThat(runs.complete(r.id(), tenant, attempt(r.id()), List.of(), 0, null, T0)).isFalse();
    }

    @Test
    void illegalTransitionsDoNotApply() {
        Run r = queued();
        assertThat(runs.setStage(r.id(), tenant, attempt(r.id()), "WRITING")).isFalse();
        assertThat(runs.complete(r.id(), tenant, attempt(r.id()), List.of(), 0, null, T0)).isFalse();
        assertThat(runs.markCancelled(r.id(), tenant, attempt(r.id()), T0)).isFalse();
        runs.claim(r.id(), tenant, null, T0, LEASE);
        assertThat(runs.claim(r.id(), tenant, null, T0, LEASE)).isEmpty();
        assertThat(runs.markCancelled(r.id(), tenant, attempt(r.id()), T0)).isFalse();
        runs.complete(r.id(), tenant, attempt(r.id()), List.of(), 0, null, T0);
        assertThat(runs.setStage(r.id(), tenant, attempt(r.id()), "WRITING")).isFalse();
        assertThat(runs.fail(r.id(), tenant, attempt(r.id()), "INTERNAL_ERROR", "r", false, T0)).isFalse();
        assertThat(runs.findForExecution(r.id(), tenant).orElseThrow().status()).isEqualTo("COMPLETED");
    }

    @Test
    void reportedCampaignsAreThoseWithACompletedRunListedOnce() {
        for (int i = 0; i < 2; i++) {
            Run r = queued();
            runs.claim(r.id(), tenant, null, T0, LEASE);
            assertThat(runs.complete(r.id(), tenant, attempt(r.id()), List.of(), 0, null, T0)).isTrue();
        }
        Run failed = runs.insertOrGetExisting(new NewRun(tenant, "CTX_FAILED", scope, owner, "ROLE_A", "VISITS_BASE", 1, spec(), "USER",
                null, null, "CSV", "en_IN", "UTC", false, false, 10L, null, "key-" + UUID.randomUUID(), "h", T0)).run();
        runs.claim(failed.id(), tenant, null, T0, LEASE);
        runs.fail(failed.id(), tenant, attempt(failed.id()), "EXPORT_FAILED", "failed", true, T0);
        Run waiting = runs.insertOrGetExisting(new NewRun(tenant, "CTX_QUEUED", scope, owner, "ROLE_A", "VISITS_BASE", 1, spec(), "USER",
                null, null, "CSV", "en_IN", "UTC", false, false, 10L, null, "key-" + UUID.randomUUID(), "h", T0)).run();
        assertThat(waiting.status()).isEqualTo("QUEUED");
        assertThat(runs.reportedCampaigns()).filteredOn(c -> c.tenantId().equals(tenant))
                .containsExactly(new RunRepository.Campaign(tenant, context));
    }

    @Test
    void transitionsInAnotherTenantDoNotApply() {
        Run r = queued();
        assertThat(runs.claim(r.id(), "other.tenant", null, T0, LEASE)).isEmpty();
        assertThat(runs.requestCancel(r.id(), "other.tenant", T0)).isFalse();
        assertThat(runs.findForExecution(r.id(), "other.tenant")).isEmpty();
    }

    @Test
    void cancelOfQueuedRunGoesStraightToCancelled() {
        Run r = queued();
        assertThat(runs.requestCancel(r.id(), tenant, T0.plusSeconds(3))).isTrue();
        Run c = runs.findForExecution(r.id(), tenant).orElseThrow();
        assertThat(c.status()).isEqualTo("CANCELLED");
        assertThat(c.cancelRequested()).isTrue();
        assertThat(c.finishedAt()).isEqualTo(T0.plusSeconds(3));
        assertThat(runs.claim(r.id(), tenant, null, T0, LEASE)).isEmpty();
    }

    @Test
    void cancelOfRunningRunIsRequestedThenConfirmed() {
        Run r = queued();
        runs.claim(r.id(), tenant, null, T0, LEASE);
        assertThat(runs.requestCancel(r.id(), tenant, T0)).isTrue();
        Run asked = runs.findForExecution(r.id(), tenant).orElseThrow();
        assertThat(asked.status()).isEqualTo("RUNNING");
        assertThat(asked.cancelRequested()).isTrue();
        assertThat(runs.markCancelled(r.id(), tenant, attempt(r.id()), T0.plusSeconds(4))).isTrue();
        Run c = runs.findForExecution(r.id(), tenant).orElseThrow();
        assertThat(c.status()).isEqualTo("CANCELLED");
        assertThat(c.stage()).isNull();
    }

    @Test
    void runningRunWithoutCancelRequestCannotBeMarkedCancelled() {
        Run r = queued();
        runs.claim(r.id(), tenant, null, T0, LEASE);
        assertThat(runs.markCancelled(r.id(), tenant, attempt(r.id()), T0)).isFalse();
    }

    @Test
    void claimIsWonExactlyOnceUnderConcurrency() throws Exception {
        Run r = queued();
        List<Optional<UUID>> results = parallel(8, () -> runs.claim(r.id(), tenant, "wf", T0, LEASE));
        assertThat(results.stream().filter(Optional::isPresent)).hasSize(1);
    }

    UUID attempt(UUID id) {
        return runs.findForExecution(id, tenant).orElseThrow().attempt();
    }

    @Test
    void aWorkerThatLostItsClaimCannotChangeTheRun() {
        Run r = queued();
        UUID lost = runs.claim(r.id(), tenant, null, T0, LEASE).orElseThrow();
        age(r.id());
        UUID held = runs.claim(r.id(), tenant, null, T0, LEASE).orElseThrow();
        runs.requestCancel(r.id(), tenant, T0);
        for (UUID wrong : new UUID[] {lost, null}) {
            assertThat(runs.heartbeat(r.id(), tenant, wrong)).isFalse();
            assertThat(runs.setStage(r.id(), tenant, wrong, "WRITING")).isFalse();
            assertThat(runs.complete(r.id(), tenant, wrong, List.of(), 0, null, T0)).isFalse();
            assertThat(runs.fail(r.id(), tenant, wrong, "INTERNAL_ERROR", "r", false, T0)).isFalse();
            assertThat(runs.markCancelled(r.id(), tenant, wrong, T0)).isFalse();
        }
        assertThat(runs.heartbeat(r.id(), tenant, held)).isTrue();
        assertThat(runs.markCancelled(r.id(), tenant, held, T0)).isTrue();
    }

    void age(UUID id) {
        jdbc.sql("UPDATE report_run SET updated_at = now() - interval '1 hour' WHERE id = :id").param("id", id).update();
    }

    @Test
    void staleRunningRunIsReclaimedByExactlyOneCaller() throws Exception {
        Run partial = queued();
        runs.claim(partial.id(), tenant, "wf-1", T0, LEASE);
        runs.setStage(partial.id(), tenant, attempt(partial.id()), "WRITING");
        jdbc.sql("UPDATE report_run SET files = CAST(:f AS jsonb), written_rows = 5 WHERE id = :id")
                .param("f", "[{\"part\":1,\"fileName\":\"a.csv\",\"contentType\":\"text/csv\",\"storeRef\":\"store-ref-9\"}]")
                .param("id", partial.id()).update();
        age(partial.id());
        List<Optional<UUID>> results = parallel(8, () -> runs.claim(partial.id(), tenant, "wf-2", T0.plusSeconds(9), LEASE));
        assertThat(results.stream().filter(Optional::isPresent)).hasSize(1);
        Run again = runs.findForExecution(partial.id(), tenant).orElseThrow();
        assertThat(again.status()).isEqualTo("RUNNING");
        assertThat(again.stage()).isNull();
        assertThat(again.files()).isEmpty();
        assertThat(again.writtenRows()).isNull();
        assertThat(again.workflowRunId()).isEqualTo("wf-2");
        assertThat(again.startedAt()).isEqualTo(T0.plusSeconds(9));
    }

    @Test
    void runningRunWithAFreshHeartbeatIsNotReclaimed() {
        Run r = queued();
        runs.claim(r.id(), tenant, "wf-1", T0, LEASE);
        age(r.id());
        assertThat(runs.heartbeat(r.id(), tenant, attempt(r.id()))).isTrue();
        assertThat(runs.claim(r.id(), tenant, "wf-2", T0, LEASE)).isEmpty();
        age(r.id());
        assertThat(runs.claim(r.id(), tenant, "wf-2", T0, LEASE)).isPresent();
    }

    @Test
    void heartbeatAppliesOnlyToARunningRunOfTheTenant() {
        Run r = queued();
        assertThat(runs.heartbeat(r.id(), tenant, attempt(r.id()))).isFalse();
        runs.claim(r.id(), tenant, null, T0, LEASE);
        assertThat(runs.heartbeat(r.id(), "other.tenant", attempt(r.id()))).isFalse();
        assertThat(runs.heartbeat(r.id(), tenant, attempt(r.id()))).isTrue();
        runs.complete(r.id(), tenant, attempt(r.id()), List.of(), 0, null, T0);
        assertThat(runs.heartbeat(r.id(), tenant, attempt(r.id()))).isFalse();
    }

    @Test
    void reclaimedRunWithCancelRequestedStaysCancellable() {
        Run r = queued();
        runs.claim(r.id(), tenant, "wf-1", T0, LEASE);
        runs.requestCancel(r.id(), tenant, T0);
        age(r.id());
        assertThat(runs.claim(r.id(), tenant, "wf-2", T0, LEASE)).isPresent();
        assertThat(runs.findForExecution(r.id(), tenant).orElseThrow().cancelRequested()).isTrue();
        assertThat(runs.markCancelled(r.id(), tenant, attempt(r.id()), T0.plusSeconds(1))).isTrue();
    }

    @Test
    void visibilityWithoutAScopeKeyShowsOnlyOwnRuns() {
        UUID peer = UUID.randomUUID();
        UUID mine = runs.insertOrGetExisting(run(owner, scope, false, "key-mine0002", T0)).run().id();
        UUID peers = runs.insertOrGetExisting(run(peer, scope, false, "key-peer0004", T0)).run().id();
        assertThat(visible(mine, owner, null, HistoryVisibility.SCOPE)).isTrue();
        assertThat(visible(peers, owner, null, HistoryVisibility.SCOPE)).isFalse();
        Query q = new Query(tenant, context, owner, null, HistoryVisibility.SCOPE, null, null, null, null, false, null, null, 50, 0, List.of());
        assertThat(runs.search(q).items()).extracting(Run::id).containsExactly(mine);
    }

    @Test
    void visibilityMatrix() {
        UUID peer = UUID.randomUUID();
        String otherScope = tenant + ":CTX_A:ROLE_A:BND_DISTRICT_B1";
        UUID mine = runs.insertOrGetExisting(run(owner, scope, false, "key-mine0001", T0)).run().id();
        UUID peers = runs.insertOrGetExisting(run(peer, scope, false, "key-peer0001", T0)).run().id();
        UUID peersPrivate = runs.insertOrGetExisting(run(peer, scope, true, "key-priv0001", T0)).run().id();
        UUID otherScopeRun = runs.insertOrGetExisting(run(peer, otherScope, false, "key-othr0001", T0)).run().id();

        assertThat(visible(mine, owner, scope, HistoryVisibility.OWN)).isTrue();
        assertThat(visible(peers, owner, scope, HistoryVisibility.OWN)).isFalse();
        assertThat(visible(peers, owner, scope, HistoryVisibility.SCOPE)).isTrue();
        assertThat(visible(peersPrivate, owner, scope, HistoryVisibility.SCOPE)).isFalse();
        assertThat(visible(peersPrivate, peer, scope, HistoryVisibility.OWN)).isTrue();
        assertThat(visible(otherScopeRun, owner, scope, HistoryVisibility.SCOPE)).isFalse();
        assertThat(visible(otherScopeRun, owner, otherScope, HistoryVisibility.SCOPE)).isTrue();
        assertThat(runs.findVisible(mine, "other.tenant", context, owner, scope, HistoryVisibility.SCOPE)).isEmpty();
        assertThat(runs.findVisible(mine, tenant, "CTX_B", owner, scope, HistoryVisibility.SCOPE)).isEmpty();
    }

    boolean visible(UUID id, UUID caller, String scopeKey, HistoryVisibility visibility) {
        return runs.findVisible(id, tenant, context, caller, scopeKey, visibility).isPresent();
    }

    @Test
    void searchNeverReturnsOtherTenantsOrContexts() {
        queued();
        String otherTenant = "z" + tenant;
        runs.insertOrGetExisting(new NewRun(otherTenant, context, scope, owner, "ROLE_A", "VISITS_BASE", 1, spec(), "USER", null, null,
                "CSV", null, null, false, false, null, null, "key-tenant01", "h", T0));
        runs.insertOrGetExisting(new NewRun(tenant, "CTX_B", scope, owner, "ROLE_A", "VISITS_BASE", 1, spec(), "USER", null, null,
                "CSV", null, null, false, false, null, null, "key-ctx00001", "h", T0));
        Page<Run> page = runs.search(query(null, null, null, false, null, null, 50, 0, HistoryVisibility.SCOPE));
        assertThat(page.totalCount()).isEqualTo(1);
        assertThat(page.items()).allMatch(r -> r.tenantId().equals(tenant) && r.contextId().equals(context));
    }

    @Test
    void searchFiltersPagingOrderAndCount() {
        UUID peer = UUID.randomUUID();
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            ids.add(runs.insertOrGetExisting(run(owner, scope, false, "key-page000" + i, T0.plus(i, ChronoUnit.DAYS))).run().id());
        }
        UUID peerRun = runs.insertOrGetExisting(run(peer, scope, false, "key-peer0002", T0.plus(10, ChronoUnit.DAYS))).run().id();
        runs.insertOrGetExisting(run(peer, scope, true, "key-peer0003", T0.plus(11, ChronoUnit.DAYS)));
        runs.claim(ids.get(0), tenant, null, T0, LEASE);
        runs.requestCancel(ids.get(1), tenant, T0);

        Page<Run> all = runs.search(query(null, null, null, false, null, null, 50, 0, HistoryVisibility.SCOPE));
        assertThat(all.totalCount()).isEqualTo(6);
        assertThat(all.items().stream().map(Run::id)).containsExactly(peerRun, ids.get(4), ids.get(3), ids.get(2), ids.get(1), ids.get(0));

        Page<Run> second = runs.search(query(null, null, null, false, null, null, 2, 2, HistoryVisibility.SCOPE));
        assertThat(second.totalCount()).isEqualTo(6);
        assertThat(second.items().stream().map(Run::id)).containsExactly(ids.get(3), ids.get(2));

        assertThat(runs.search(query(null, null, null, true, null, null, 50, 0, HistoryVisibility.SCOPE)).totalCount()).isEqualTo(5);
        assertThat(runs.search(query(null, null, null, false, null, null, 50, 0, HistoryVisibility.OWN)).totalCount()).isEqualTo(5);
        assertThat(runs.search(query(List.of("RUNNING", "CANCELLED"), null, null, false, null, null, 50, 0, HistoryVisibility.SCOPE)).items())
                .extracting(Run::id).containsExactlyInAnyOrder(ids.get(0), ids.get(1));
        assertThat(runs.search(query(null, "NO_SUCH_TEMPLATE", null, false, null, null, 50, 0, HistoryVisibility.SCOPE)).totalCount()).isZero();
        assertThat(runs.search(query(null, "VISITS_BASE", null, false, null, null, 50, 0, HistoryVisibility.SCOPE)).totalCount()).isEqualTo(6);
        assertThat(runs.search(query(null, null, List.of(ids.get(2), peerRun), false, null, null, 50, 0, HistoryVisibility.SCOPE)).totalCount()).isEqualTo(2);
        Page<Run> dated = runs.search(query(null, null, null, false, T0.plus(1, ChronoUnit.DAYS), T0.plus(3, ChronoUnit.DAYS), 50, 0, HistoryVisibility.SCOPE));
        assertThat(dated.items().stream().map(Run::id)).containsExactly(ids.get(3), ids.get(2), ids.get(1));
    }

    @Test
    void searchByScheduleIdFindsScheduledRuns() {
        UUID schedule = UUID.randomUUID();
        runs.insertOrGetExisting(scheduled(schedule, T0));
        queued();
        Query q = new Query(tenant, context, owner, scope, HistoryVisibility.OWN, null, null, null, schedule, false, null, null, 50, 0, List.of());
        assertThat(runs.search(q).items()).singleElement().extracting(Run::scheduleId).isEqualTo(schedule);
    }

    @Test
    void sharedRunsAreListedOnlyForTheirRecipientAndOnlyWhenPassedIn() {
        UUID peer = UUID.randomUUID();
        UUID other = UUID.randomUUID();
        String otherScope = tenant + ":CTX_A:ROLE_A:BND_DISTRICT_B1";
        UUID mine = runs.insertOrGetExisting(run(owner, scope, false, "key-shr00001", T0)).run().id();
        UUID toMe = runs.insertOrGetExisting(run(peer, otherScope, true, "key-shr00002", T0)).run().id();
        UUID toOther = runs.insertOrGetExisting(run(peer, otherScope, false, "key-shr00003", T0)).run().id();
        UUID otherContext = runs.insertOrGetExisting(new NewRun(tenant, "CTX_B", otherScope, peer, "ROLE_A", "VISITS_BASE", 1, spec(),
                "USER", null, null, "CSV", null, null, false, false, null, null, "key-shr00004", "h", T0)).run().id();
        share(toMe, owner);
        share(toOther, other);
        share(otherContext, owner);

        assertThat(runs.sharedWith(tenant, context, owner)).extracting(Run::id).containsExactly(toMe);
        assertThat(runs.sharedWith("z" + tenant, context, owner)).isEmpty();
        assertThat(shared(true, List.of())).containsExactly(mine);
        assertThat(shared(true, List.of(toMe))).containsExactlyInAnyOrder(mine, toMe);
        assertThat(shared(false, List.of(toMe))).containsExactlyInAnyOrder(mine, toMe);
        assertThat(shared(true, List.of(toMe, otherContext))).containsExactlyInAnyOrder(mine, toMe);
        assertThat(runs.search(new Query(tenant, null, owner, null, HistoryVisibility.OWN, null, null, null, null, true,
                null, null, 50, 0, List.of(toMe))).items()).extracting(Run::id).doesNotContain(toMe);
        assertThat(runs.search(new Query("z" + tenant, context, owner, scope, HistoryVisibility.OWN, null, null, null, null, true,
                null, null, 50, 0, List.of(toMe))).totalCount()).isZero();
    }

    List<UUID> shared(boolean mine, List<UUID> sharedIds) {
        return runs.search(new Query(tenant, context, owner, scope, HistoryVisibility.OWN, null, null, null, null, mine,
                null, null, 50, 0, sharedIds)).items().stream().map(Run::id).toList();
    }

    void share(UUID run, UUID recipient) {
        jdbc.sql("INSERT INTO report_share (id, tenant_id, run_id, recipient_uuid, shared_by, created_at) VALUES (:id, :t, :r, :to, :by, now())")
                .param("id", UUID.randomUUID()).param("t", tenant).param("r", run).param("to", recipient).param("by", UUID.randomUUID()).update();
    }

    @Test
    void findQueuedLongerThanReturnsOnlyOldQueuedRuns() {
        Run old = runs.insertOrGetExisting(run(owner, scope, false, "key-old00001", T0.minus(2, ChronoUnit.DAYS))).run();
        Run claimed = runs.insertOrGetExisting(run(owner, scope, false, "key-old00002", T0.minus(2, ChronoUnit.DAYS))).run();
        runs.claim(claimed.id(), tenant, null, T0, LEASE);
        runs.insertOrGetExisting(run(owner, scope, false, "key-new00001", T0.minus(2, ChronoUnit.DAYS)));
        jdbc.sql("UPDATE report_run SET updated_at = now() - interval '1 hour' WHERE id IN (:ids)").param("ids", List.of(old.id(), claimed.id())).update();
        List<UUID> found = runs.findQueuedLongerThan(60, 1000).stream().filter(r -> r.tenantId().equals(tenant)).map(Run::id).toList();
        assertThat(found).containsExactly(old.id());
    }

    Query query(List<String> statuses, String template, List<UUID> ids, boolean mine, Instant from, Instant to, int limit, int offset, HistoryVisibility visibility) {
        return new Query(tenant, context, owner, scope, visibility, ids, statuses, template, null, mine, from, to, limit, offset, List.of());
    }

    <T> List<T> parallel(int threads, Callable<T> task) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        try {
            CountDownLatch go = new CountDownLatch(1);
            List<Future<T>> futures = IntStream.range(0, threads).mapToObj(i -> pool.submit(() -> {
                go.await();
                return task.call();
            })).toList();
            go.countDown();
            List<T> out = new ArrayList<>();
            for (Future<T> f : futures) out.add(f.get());
            return out;
        } finally {
            pool.shutdownNow();
        }
    }

    void asked(String template, UUID who, String contextId, String scopeKey, boolean isPrivate, boolean scheduled) {
        Instant now = Instant.now();
        runs.insertOrGetExisting(new NewRun(tenant, contextId, scopeKey, who, "ROLE_A", template, 1, spec(), scheduled ? "SCHEDULE" : "USER",
                scheduled ? UUID.randomUUID() : null, scheduled ? now : null, "CSV", "en_IN", "UTC", isPrivate, false, 10L, null,
                scheduled ? null : UUID.randomUUID().toString(), scheduled ? null : "h", now));
    }

    @Test
    void usageNeedsEnoughPeopleAndSkipsPrivateScheduledAndOtherCampaigns() {
        String mine = tenant + "|" + context + "|ROLE_A|BND_A";
        String otherRole = tenant + "|" + context + "|ROLE_B|BND_A";
        List<String> templates = List.of("STOCK", "VISITS");
        UUID second = UUID.randomUUID();
        UUID third = UUID.randomUUID();
        asked("STOCK", owner, context, mine, false, false);
        asked("STOCK", second, context, mine, false, false);
        asked("STOCK", second, context, mine, false, false);
        asked("STOCK", third, context, mine, true, false);
        asked("STOCK", third, context, mine, false, true);
        asked("STOCK", third, "CTX_B", mine, false, false);
        asked("STOCK", third, context, tenant + "|" + context + "|ROLE_A|BND_B", false, false);
        assertThat(runs.usageOfSameAreas(tenant, context, mine, templates, 6, 3, 5)).isEmpty();

        asked("STOCK", third, context, otherRole, false, false);
        assertThat(runs.usageOfSameAreas(tenant, context, mine, templates, 6, 3, 5)).containsExactly(new Usage("STOCK", 4));
        assertThat(runs.usageOfSameAreas(tenant, context, mine, List.of("VISITS"), 6, 3, 5)).isEmpty();
        assertThat(runs.usageOfSameAreas(tenant, context, mine, List.of(), 6, 3, 5)).isEmpty();
        assertThat(runs.usageOfSameRole(tenant, context, mine, owner, templates, null, 2, 5)).isEmpty();
        asked("STOCK", UUID.randomUUID(), context, mine, false, false);
        assertThat(runs.usageOfSameRole(tenant, context, mine, owner, templates, null, 2, 5)).containsExactly(new Usage("STOCK", 3));
    }
}
