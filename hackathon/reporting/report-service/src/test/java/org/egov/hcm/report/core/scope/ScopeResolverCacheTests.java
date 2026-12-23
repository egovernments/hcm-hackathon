package org.egov.hcm.report.core.scope;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.egov.hcm.report.core.scope.ScopeResolverTests.CONFIG;
import static org.egov.hcm.report.core.scope.ScopeResolverTests.DISTRICT_A1;
import static org.egov.hcm.report.core.scope.ScopeResolverTests.DISTRICT_A2;
import static org.egov.hcm.report.core.scope.ScopeResolverTests.DISTRICT_ROLE;
import static org.egov.hcm.report.core.scope.ScopeResolverTests.STAFF;
import static org.egov.hcm.report.core.scope.ScopeResolverTests.assertCode;

import java.time.Duration;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ScopePort;
import org.junit.jupiter.api.Test;

class ScopeResolverCacheTests {

    static final class Source implements ScopePort {

        volatile boolean down;
        final AtomicInteger calls = new AtomicInteger();

        private void check() {
            calls.incrementAndGet();
            if (down) {
                throw new ReportException(ErrorCode.ANALYTICS_UNAVAILABLE, "down", "down", Map.of());
            }
        }

        @Override
        public List<String> contexts(String tenantId, String userUuid) {
            check();
            return STAFF.contexts(tenantId, userUuid);
        }

        @Override
        public Assignments assignments(String tenantId, String userUuid, String contextId) {
            check();
            return STAFF.assignments(tenantId, userUuid, contextId);
        }

        @Override
        public Map<String, List<String>> paths(ResolvedScope scope, Collection<String> codes) {
            check();
            return STAFF.paths(scope, codes);
        }
    }

    final Source source = new Source();

    ScopeResolver resolver(Duration refreshAfter, Duration lifetime, int maxEntries) {
        return new ScopeResolver(source, CONFIG, false, refreshAfter, lifetime, maxEntries, Duration.ofSeconds(30));
    }

    static Identity identity(String user) {
        return new Identity(user, "tenant.a", List.of(DISTRICT_ROLE));
    }

    @Test
    void sourceDownWithAFreshEnoughEntryServesTheCache() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 10);
        ResolvedScope before = resolver.resolve(identity(DISTRICT_A1), "CTX-A");
        List<String> contexts = resolver.contexts(identity(DISTRICT_A1));
        source.down = true;
        assertThat(resolver.resolve(identity(DISTRICT_A1), "CTX-A").scopeKey()).isEqualTo(before.scopeKey());
        assertThat(resolver.contexts(identity(DISTRICT_A1))).isEqualTo(contexts);
    }

    @Test
    void sourceDownWithoutAnEntryIsDenied() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 10);
        resolver.resolve(identity(DISTRICT_A1), "CTX-A");
        source.down = true;
        assertCode(() -> resolver.resolve(identity(DISTRICT_A2), "CTX-A"), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
        assertCode(() -> resolver.resolve(identity(DISTRICT_A1), "CTX-B"), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
        assertCode(() -> resolver.contexts(identity(DISTRICT_A1)), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
        assertThatThrownBy(() -> resolver.resolve(identity(DISTRICT_A2), "CTX-A"))
                .isInstanceOfSatisfying(ReportException.class,
                        e -> assertThat(e.params()).containsEntry("retryAfterSeconds", "30"));
    }

    @Test
    void emptyResultsAreNotCachedAndDoNotEvictRealEntries() {
        ScopeResolver resolver = resolver(Duration.ofHours(1), Duration.ofHours(1), 1);
        resolver.resolve(identity(DISTRICT_A1), "CTX-A");
        for (int i = 0; i < 5; i++) {
            String random = "CTX-RANDOM-" + i;
            assertCode(() -> resolver.resolve(identity(DISTRICT_A1), random), ErrorCode.SCOPE_DENIED);
        }
        assertThat(resolver.contexts(identity(ScopeResolverTests.NO_ASSIGNMENT))).isEmpty();
        int calls = source.calls.get();
        assertCode(() -> resolver.resolve(identity(DISTRICT_A1), "CTX-RANDOM-0"), ErrorCode.SCOPE_DENIED);
        assertThat(source.calls.get()).isEqualTo(calls + 1);
        source.down = true;
        assertThat(resolver.resolve(identity(DISTRICT_A1), "CTX-A").codes()).containsExactly("BND_DISTRICT_A1");
    }

    @Test
    void sourceDownWithAnEntryOlderThanTheLifetimeIsDenied() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ZERO, 10);
        resolver.resolve(identity(DISTRICT_A1), "CTX-A");
        source.down = true;
        assertCode(() -> resolver.resolve(identity(DISTRICT_A1), "CTX-A"), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
    }

    @Test
    void entryYoungerThanRefreshAfterIsServedWithoutTheSource() {
        ScopeResolver resolver = resolver(Duration.ofHours(1), Duration.ofHours(1), 10);
        resolver.resolve(identity(DISTRICT_A1), "CTX-A");
        int calls = source.calls.get();
        resolver.resolve(identity(DISTRICT_A1), "CTX-A");
        assertThat(source.calls.get()).isEqualTo(calls);
    }

    @Test
    void cacheHoldsAtMostMaxEntries() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 1);
        resolver.resolve(identity(DISTRICT_A1), "CTX-A");
        resolver.resolve(identity(DISTRICT_A2), "CTX-A");
        source.down = true;
        assertThat(resolver.resolve(identity(DISTRICT_A2), "CTX-A").codes()).containsExactly("BND_DISTRICT_A2");
        assertCode(() -> resolver.resolve(identity(DISTRICT_A1), "CTX-A"), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
    }

    @Test
    void narrowingWithTheSourceDownIsDenied() {
        ScopeResolver resolver = resolver(Duration.ZERO, Duration.ofHours(1), 10);
        ResolvedScope scope = resolver.resolve(identity(DISTRICT_A1), "CTX-A");
        source.down = true;
        assertCode(() -> resolver.narrow(scope, List.of("BND_POST_A1_1")), ErrorCode.SCOPE_SOURCE_UNAVAILABLE);
    }
}
