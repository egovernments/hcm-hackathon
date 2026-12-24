package org.egov.hcm.report.core.scope;

import java.time.Duration;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Predicate;
import java.util.function.Supplier;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.ScopePort;
import org.egov.hcm.report.port.ScopePort.Context;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class ScopeResolver {

    private static final String SYSTEM_USER = new UUID(0, 0).toString();

    private final ScopePort port;
    private final ConfigPort config;
    private final String retryAfterSeconds;
    private final Cache<List<Context>> contexts;

    public ScopeResolver(ScopePort port, ConfigPort config,
            @Value("${report.scope.cache.refresh-after}") Duration refreshAfter,
            @Value("${report.scope.cache.lifetime}") Duration lifetime,
            @Value("${report.scope.cache.max-entries}") int maxEntries,
            @Value("${report.scope.cache.failure-backoff}") Duration failureBackoff,
            @Value("${report.scope.retry-after}") Duration retryAfter) {
        this.port = port;
        this.config = config;
        this.retryAfterSeconds = String.valueOf(retryAfter.toSeconds());
        this.contexts = new Cache<>(refreshAfter, lifetime, failureBackoff, maxEntries, found -> !found.isEmpty());
    }

    public List<String> contexts(Identity identity) {
        return covered(identity).stream().map(context -> context.campaign().id()).toList();
    }

    public ResolvedScope resolve(Identity identity, String contextId) {
        Context context = covered(identity).stream().filter(c -> c.campaign().id().equals(contextId)).findFirst()
                .orElseThrow(() -> denied(contextId));
        int level = context.roots().stream().mapToInt(List::size).min().orElseThrow(() -> denied(contextId));
        RoleAccess role = config.roles(identity.roles()).stream()
                .min(Comparator.comparing((RoleAccess r) -> level(r) != level)
                        .thenComparing(r -> -level(r)).thenComparing(RoleAccess::role))
                .orElseThrow(() -> denied(contextId));
        List<String> codes = context.roots().stream().filter(path -> path.size() == level).map(List::getLast)
                .distinct().sorted().toList();
        String scopeKey = String.join("|", identity.tenantId(), contextId, role.role(), String.join(",", codes));
        return new ResolvedScope(identity.tenantId(), contextId, identity.uuid(),
                level < level(role) ? role.withoutPersonalData() : role, level, boundaryType(level), codes, scopeKey,
                context.campaign());
    }

    // For background work that has no user: whole campaigns, without personal data.
    public List<ResolvedScope> campaigns(String tenantId) {
        RoleAccess system = new RoleAccess("SYSTEM", boundaryType(1), List.of(RoleAccess.ANY), false, HistoryVisibility.OWN, List.of());
        return port.campaigns(tenantId).stream().map(context -> {
            int level = context.roots().stream().mapToInt(List::size).min().orElse(1);
            List<String> codes = context.roots().stream().map(List::getLast).distinct().sorted().toList();
            return new ResolvedScope(tenantId, context.campaign().id(), SYSTEM_USER, system, level, boundaryType(level), codes,
                    String.join("|", tenantId, context.campaign().id(), system.role(), String.join(",", codes)), context.campaign());
        }).toList();
    }

    private List<Context> covered(Identity identity) {
        return contexts.get(List.of(identity.tenantId(), identity.uuid()),
                () -> port.contexts(identity.tenantId(), identity.uuid()));
    }

    private String boundaryType(int level) {
        List<String> types = config.boundaryTypes();
        return level <= types.size() ? types.get(level - 1) : null;
    }

    public ResolvedScope narrow(ResolvedScope scope, Collection<String> requested) {
        if (requested == null || requested.isEmpty()) {
            return scope;
        }
        if (requested.stream().anyMatch(code -> code == null || code.isBlank())) {
            throw new ReportException(ErrorCode.INVALID_REQUEST, "The request is not valid.",
                    "boundaryCodes must not hold an empty code.", Map.of("field", "boundaryCodes"));
        }
        List<String> codes = requested.stream().distinct().sorted().toList();
        Map<String, List<String>> paths;
        try {
            paths = port.paths(scope, codes);
        } catch (ReportException e) {
            throw sourceDown(e) ? unavailable() : e;
        }
        int level = 0;
        for (String code : codes) {
            List<String> path = paths.get(code);
            if (path == null || path.size() < scope.level() || !scope.codes().contains(path.get(scope.level() - 1))) {
                throw new ReportException(ErrorCode.OUT_OF_SCOPE, "The requested area is outside your assigned areas.",
                        "Choose a boundary inside your scope.", Map.of("boundaryCode", code,
                        "contextId", scope.contextId(), "boundaryCount", String.valueOf(codes.size())));
            }
            if (level != 0 && level != path.size()) {
                throw new ReportException(ErrorCode.INVALID_REQUEST, "The request is not valid.",
                        "boundaryCodes must all be at one boundary level.", Map.of("field", "boundaryCodes"));
            }
            level = path.size();
        }
        return scope.narrowed(level, boundaryType(level), codes);
    }

    private int level(RoleAccess role) {
        return config.level(role.scopeLevel()).orElseThrow();
    }

    private static boolean sourceDown(ReportException e) {
        return e.code() == ErrorCode.ANALYTICS_UNAVAILABLE || e.code() == ErrorCode.SCOPE_SOURCE_UNAVAILABLE;
    }

    private ReportException unavailable() {
        return new ReportException(ErrorCode.SCOPE_SOURCE_UNAVAILABLE, "Your access cannot be checked right now.",
                "Try again in a few minutes.", Map.of("retryAfterSeconds", retryAfterSeconds));
    }

    private final class Cache<V> {

        private record Cached<V>(V value, long at) {
        }

        private final long refreshAfter;
        private final long lifetime;
        private final long failureBackoff;
        private final Predicate<V> keep;
        private final Map<List<String>, Cached<V>> entries;
        private final Map<List<String>, Long> failures = new ConcurrentHashMap<>();
        private final Map<List<String>, CompletableFuture<V>> loading = new ConcurrentHashMap<>();

        Cache(Duration refreshAfter, Duration lifetime, Duration failureBackoff, int maxEntries, Predicate<V> keep) {
            this.refreshAfter = refreshAfter.toNanos();
            this.lifetime = lifetime.toNanos();
            this.failureBackoff = failureBackoff.toNanos();
            this.keep = keep;
            this.entries = Collections.synchronizedMap(new LinkedHashMap<>(16, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<List<String>, Cached<V>> eldest) {
                    return size() > maxEntries;
                }
            });
        }

        V get(List<String> key, Supplier<V> source) {
            Cached<V> cached = entries.get(key);
            long now = System.nanoTime();
            if (cached != null && now - cached.at() < refreshAfter) {
                return cached.value();
            }
            if (backingOff(key, now)) {
                return lastKnownGood(cached, now);
            }
            CompletableFuture<V> mine = new CompletableFuture<>();
            CompletableFuture<V> running = loading.putIfAbsent(key, mine);
            if (running != null) {
                return cached != null && now - cached.at() < lifetime ? cached.value() : await(running);
            }
            try {
                V value = load(key, source);
                mine.complete(value);
                return value;
            } catch (Throwable e) {
                mine.completeExceptionally(e);
                throw e;
            } finally {
                loading.remove(key, mine);
            }
        }

        private V load(List<String> key, Supplier<V> source) {
            Cached<V> cached = entries.get(key);
            long now = System.nanoTime();
            if (cached != null && now - cached.at() < refreshAfter) {
                return cached.value();
            }
            if (backingOff(key, now)) {
                return lastKnownGood(cached, now);
            }
            try {
                V value = source.get();
                failures.remove(key);
                if (keep.test(value)) {
                    entries.put(key, new Cached<>(value, now));
                } else {
                    entries.remove(key);
                }
                return value;
            } catch (ReportException e) {
                if (!sourceDown(e)) {
                    throw e;
                }
                failures.values().removeIf(at -> now - at >= failureBackoff);
                failures.put(key, now);
                return lastKnownGood(cached, now);
            }
        }

        private boolean backingOff(List<String> key, long now) {
            Long failed = failures.get(key);
            return failed != null && now - failed < failureBackoff;
        }

        private V lastKnownGood(Cached<V> cached, long now) {
            if (cached != null && now - cached.at() < lifetime) {
                return cached.value();
            }
            throw unavailable();
        }

        private static <V> V await(CompletableFuture<V> running) {
            try {
                return running.join();
            } catch (CompletionException e) {
                throw e.getCause() instanceof RuntimeException cause ? cause : e;
            }
        }
    }

    private static ReportException denied(String contextId) {
        return new ReportException(ErrorCode.SCOPE_DENIED, "You have no reporting access for this campaign.",
                "No area of yours in this campaign, or no role with reporting access, was found.",
                Map.of("contextId", Objects.requireNonNullElse(contextId, "")));
    }
}
