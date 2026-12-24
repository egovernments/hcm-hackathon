package org.egov.hcm.report.core.scope;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.egov.hcm.report.TestPlatformDb.DISTRICT_USER;
import static org.egov.hcm.report.TestPlatformDb.TWO_DISTRICTS_USER;
import static org.egov.hcm.report.TestPlatformDb.USER_WITHOUT_HRMS;
import static org.egov.hcm.report.core.scope.ScopeResolverTests.PORT;
import static org.egov.hcm.report.core.scope.ScopeResolverTests.CONFIG;
import static org.egov.hcm.report.core.scope.ScopeResolverTests.DISTRICT_ROLE;
import static org.egov.hcm.report.core.scope.ScopeResolverTests.assertCode;

import java.time.Duration;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ScopePort;
import org.junit.jupiter.api.Test;

class ScopeResolverCacheTests {

    static final class Source implements ScopePort {

        volatile boolean down;
        volatile CountDownLatch gate = new CountDownLatch(0);
        volatile String answerAs;
        final AtomicInteger calls = new AtomicInteger();

        @Override
        public List<Context> campaigns(String tenantId) {
            return List.of();
        }

        private void check() {
            calls.incrementAndGet();
            try {
                gate.await();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            if (down) {
                throw new ReportException(ErrorCode.ANALYTICS_UNAVAILABLE, "down", "down", Map.of());
            }
        }

        @Override
        public List<Context> contexts(String tenantId, String userUuid) {
            check();
            return PORT.contexts(tenantId, answerAs == null ? userUuid : answerAs);
        }

        @Override
        public Map<String, List<String>> paths(ResolvedScope scope, Collection<String> codes) {
            check();
            return PORT.paths(scope, codes);
        }
    }

    final Source source = new Source();

    ScopeResolver resolver(Duration refreshAfter, Duration lifetime, int maxEntries) {
        return resolver(refreshAfter, lifetime, maxEntries, Duration.ZERO);
    }

    ScopeResolver resolver(Duration refreshAfter, Duration lifetime, int maxEntries, Duration failureBackoff) {
        return new ScopeResolver(source, CONFIG, refreshAfter, lifetime, maxEntries, failureBackoff, Duration.ofSeconds(30));
    }

    static Identity identity(String user) {
        return new Identity(user, "north", List.of(DISTRICT_ROLE));
    }

    @Test
    void sourceDownWithAFreshEnoughEntryServesTheCache() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 10);
        ResolvedScope before = resolver.resolve(identity(DISTRICT_USER), "n0");
        List<String> contexts = resolver.contexts(identity(DISTRICT_USER));
        source.down = true;
        assertThat(resolver.resolve(identity(DISTRICT_USER), "n0").scopeKey()).isEqualTo(before.scopeKey());
        assertThat(resolver.contexts(identity(DISTRICT_USER))).isEqualTo(contexts);
    }

    @Test
    void sourceDownWithoutAnEntryIsDenied() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 10);
        resolver.resolve(identity(DISTRICT_USER), "n0");
        source.down = true;
        assertCode(() -> resolver.resolve(identity(TWO_DISTRICTS_USER), "n0"), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
        assertCode(() -> resolver.contexts(identity(TWO_DISTRICTS_USER)), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
        assertThatThrownBy(() -> resolver.resolve(identity(TWO_DISTRICTS_USER), "n0"))
                .isInstanceOfSatisfying(ReportException.class,
                        e -> assertThat(e.params()).containsEntry("retryAfterSeconds", "30"));
    }

    @Test
    void emptyResultsAreNotCachedAndDoNotEvictRealEntries() {
        ScopeResolver resolver = resolver(Duration.ofHours(1), Duration.ofHours(1), 1);
        resolver.resolve(identity(DISTRICT_USER), "n0");
        assertThat(resolver.contexts(identity(USER_WITHOUT_HRMS))).isEmpty();
        int calls = source.calls.get();
        assertThat(resolver.contexts(identity(USER_WITHOUT_HRMS))).isEmpty();
        assertThat(source.calls.get()).isEqualTo(calls + 1);
        source.down = true;
        assertThat(resolver.resolve(identity(DISTRICT_USER), "n0").codes()).containsExactly("N_D1");
    }

    @Test
    void sourceDownWithAnEntryOlderThanTheLifetimeIsDenied() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ZERO, 10);
        resolver.resolve(identity(DISTRICT_USER), "n0");
        source.down = true;
        assertCode(() -> resolver.resolve(identity(DISTRICT_USER), "n0"), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
    }

    @Test
    void entryYoungerThanRefreshAfterIsServedWithoutTheSource() {
        ScopeResolver resolver = resolver(Duration.ofHours(1), Duration.ofHours(1), 10);
        resolver.resolve(identity(DISTRICT_USER), "n0");
        int calls = source.calls.get();
        resolver.resolve(identity(DISTRICT_USER), "n0");
        assertThat(source.calls.get()).isEqualTo(calls);
    }

    @Test
    void cacheHoldsAtMostMaxEntries() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 1);
        resolver.resolve(identity(DISTRICT_USER), "n0");
        resolver.resolve(identity(TWO_DISTRICTS_USER), "n0");
        source.down = true;
        assertThat(resolver.resolve(identity(TWO_DISTRICTS_USER), "n0").codes()).containsExactly("N_D1", "N_D2");
        assertCode(() -> resolver.resolve(identity(DISTRICT_USER), "n0"), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
    }

    @Test
    void narrowingWithTheSourceDownIsDenied() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 10);
        ResolvedScope scope = resolver.resolve(identity(DISTRICT_USER), "n0");
        source.down = true;
        assertCode(() -> resolver.narrow(scope, List.of("N_A11")), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
    }

    @Test
    void afterAFailureTheSourceIsNotAskedAgainWithinTheBackoff() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 10, Duration.ofHours(1));
        List<String> contexts = resolver.contexts(identity(DISTRICT_USER));
        source.down = true;
        assertThat(resolver.contexts(identity(DISTRICT_USER))).isEqualTo(contexts);
        int calls = source.calls.get();
        assertThat(resolver.contexts(identity(DISTRICT_USER))).isEqualTo(contexts);
        assertThat(resolver.resolve(identity(DISTRICT_USER), "n0").codes()).containsExactly("N_D1");
        source.down = false;
        assertThat(resolver.contexts(identity(DISTRICT_USER))).isEqualTo(contexts);
        assertThat(source.calls.get()).isEqualTo(calls);
    }

    @Test
    void withoutAnEntryTheBackoffAnswersUnavailableWithoutTheSource() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 10, Duration.ofHours(1));
        source.down = true;
        assertCode(() -> resolver.contexts(identity(DISTRICT_USER)), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
        int calls = source.calls.get();
        assertCode(() -> resolver.resolve(identity(DISTRICT_USER), "n0"), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
        assertThat(source.calls.get()).isEqualTo(calls);
        assertCode(() -> resolver.contexts(identity(TWO_DISTRICTS_USER)), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
        assertThat(source.calls.get()).isEqualTo(calls + 1);
    }

    @Test
    void theSourceIsAskedAgainOnceTheBackoffHasPassed() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 10, Duration.ZERO);
        source.down = true;
        assertCode(() -> resolver.contexts(identity(DISTRICT_USER)), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
        source.down = false;
        assertThat(resolver.resolve(identity(DISTRICT_USER), "n0").codes()).containsExactly("N_D1");
    }

    @Test
    void concurrentMissesAskTheSourceOnce() throws Exception {
        ScopeResolver resolver = resolver(Duration.ofHours(1), Duration.ofHours(1), 10, Duration.ofHours(1));
        source.gate = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        try {
            List<Future<List<String>>> answers = IntStream.range(0, 8)
                    .mapToObj(i -> pool.submit(() -> resolver.contexts(identity(DISTRICT_USER)))).toList();
            while (source.calls.get() == 0) {
                Thread.onSpinWait();
            }
            Thread.sleep(200);
            source.gate.countDown();
            List<String> first = answers.getFirst().get();
            assertThat(first).isNotEmpty();
            for (Future<List<String>> answer : answers) {
                assertThat(answer.get()).isEqualTo(first);
            }
        } finally {
            pool.shutdownNow();
        }
        assertThat(source.calls.get()).isEqualTo(1);
    }

    @Test
    void aCallerDuringARefreshGetsTheNewScopeNotTheOldOne() throws Exception {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 10, Duration.ofHours(1));
        source.answerAs = TWO_DISTRICTS_USER;
        assertThat(resolver.resolve(identity(DISTRICT_USER), "n0").codes()).containsExactly("N_D1", "N_D2");
        source.answerAs = null;
        source.gate = new CountDownLatch(1);
        int calls = source.calls.get();
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<ResolvedScope> leader = pool.submit(() -> resolver.resolve(identity(DISTRICT_USER), "n0"));
            while (source.calls.get() == calls) {
                Thread.onSpinWait();
            }
            Future<ResolvedScope> waiter = pool.submit(() -> resolver.resolve(identity(DISTRICT_USER), "n0"));
            Thread.sleep(200);
            source.gate.countDown();
            assertThat(leader.get().codes()).containsExactly("N_D1");
            assertThat(waiter.get().codes()).containsExactly("N_D1");
        } finally {
            pool.shutdownNow();
        }
    }
}
