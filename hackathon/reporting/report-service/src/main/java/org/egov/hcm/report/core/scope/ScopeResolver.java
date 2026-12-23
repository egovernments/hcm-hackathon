package org.egov.hcm.report.core.scope;

import java.time.Duration;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Predicate;
import java.util.function.Supplier;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.ScopePort;
import org.egov.hcm.report.port.ScopePort.Assignment;
import org.egov.hcm.report.port.ScopePort.Assignments;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class ScopeResolver {

    private final ScopePort port;
    private final ConfigPort config;
    private final boolean allowRolelessAssignments;
    private final String retryAfterSeconds;
    private final Cache<List<String>> contexts;
    private final Cache<Assignments> assignments;

    public ScopeResolver(ScopePort port, ConfigPort config,
            @Value("${report.scope.allow-roleless-assignments}") boolean allowRolelessAssignments,
            @Value("${report.scope.cache.refresh-after}") Duration refreshAfter,
            @Value("${report.scope.cache.lifetime}") Duration lifetime,
            @Value("${report.scope.cache.max-entries}") int maxEntries,
            @Value("${report.scope.retry-after}") Duration retryAfter) {
        this.port = port;
        this.config = config;
        this.allowRolelessAssignments = allowRolelessAssignments;
        this.retryAfterSeconds = String.valueOf(retryAfter.toSeconds());
        this.contexts = new Cache<>(refreshAfter, lifetime, maxEntries, found -> !found.isEmpty());
        this.assignments = new Cache<>(refreshAfter, lifetime, maxEntries, found -> !found.assignments().isEmpty());
    }

    public List<String> contexts(Identity identity) {
        return contexts.get(List.of(identity.tenantId(), identity.uuid()),
                () -> port.contexts(identity.tenantId(), identity.uuid()));
    }

    public ResolvedScope resolve(Identity identity, String contextId) {
        Assignments found = assignments.get(List.of(identity.tenantId(), identity.uuid(), contextId),
                () -> port.assignments(identity.tenantId(), identity.uuid(), contextId));
        RoleAccess chosen = null;
        List<String> roots = List.of();
        for (RoleAccess role : identity.roles().stream().map(config::role).flatMap(Optional::stream).toList()) {
            List<String> eligible = found.assignments().stream()
                    .map(assignment -> root(assignment, role))
                    .filter(Objects::nonNull)
                    .distinct()
                    .sorted()
                    .toList();
            if (!eligible.isEmpty() && (chosen == null || deeper(role, chosen))) {
                chosen = role;
                roots = eligible;
            }
        }
        if (chosen == null) {
            throw denied(contextId);
        }
        String scopeKey = String.join("|", identity.tenantId(), contextId, chosen.role(), String.join(",", roots));
        return new ResolvedScope(identity.tenantId(), contextId, identity.uuid(), chosen, level(chosen),
                chosen.scopeLevel(), roots, scopeKey, found.campaign());
    }

    private String root(Assignment assignment, RoleAccess role) {
        int level = level(role);
        List<String> path = assignment.path();
        if (role.role().equals(assignment.role())) {
            return path.size() >= level && !path.get(level - 1).isBlank() ? path.get(level - 1) : null;
        }
        boolean roleless = assignment.role() == null || assignment.role().isBlank() || config.role(assignment.role()).isEmpty();
        return allowRolelessAssignments && roleless && path.size() == level ? path.getLast() : null;
    }

    private boolean deeper(RoleAccess role, RoleAccess than) {
        int byLevel = Integer.compare(level(role), level(than));
        return byLevel > 0 || byLevel == 0 && role.role().compareTo(than.role()) < 0;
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
        List<String> types = config.boundaryTypes();
        return scope.narrowed(level, level <= types.size() ? types.get(level - 1) : null, codes);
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
        private final Predicate<V> keep;
        private final Map<List<String>, Cached<V>> entries;

        Cache(Duration refreshAfter, Duration lifetime, int maxEntries, Predicate<V> keep) {
            this.refreshAfter = refreshAfter.toNanos();
            this.lifetime = lifetime.toNanos();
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
            try {
                V value = source.get();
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
                if (cached != null && now - cached.at() < lifetime) {
                    return cached.value();
                }
                throw unavailable();
            }
        }
    }

    private static ReportException denied(String contextId) {
        return new ReportException(ErrorCode.SCOPE_DENIED, "You have no reporting access for this campaign.",
                "No staff assignment, mapped role or boundary was found.",
                Map.of("contextId", Objects.requireNonNullElse(contextId, "")));
    }
}
