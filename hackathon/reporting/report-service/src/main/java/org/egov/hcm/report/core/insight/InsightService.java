package org.egov.hcm.report.core.insight;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.ScopeService;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.UsageInsight;
import org.egov.hcm.report.model.UsageInsight.RuleEnum;
import org.egov.hcm.report.model.UsageInsight.WindowEnum;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.InsightRepository;
import org.egov.hcm.report.store.InsightRepository.Card;
import org.egov.hcm.report.store.InsightRepository.Place;
import org.egov.hcm.report.store.InsightRepository.Query;
import org.egov.hcm.report.store.Page;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.Usage;
import org.springframework.stereotype.Component;

@Component
public class InsightService {

    private final ScopeService scopeService;
    private final ScopeResolver resolver;
    private final InsightRepository insights;
    private final RunRepository runs;
    private final ConfigPort config;
    private final InsightSettings settings;
    private final Audit audit;
    private final Clock clock;

    public InsightService(ScopeService scopeService, ScopeResolver resolver, InsightRepository insights, RunRepository runs,
            ConfigPort config, InsightSettings settings, Audit audit, Clock clock) {
        this.scopeService = scopeService;
        this.resolver = resolver;
        this.insights = insights;
        this.runs = runs;
        this.config = config;
        this.settings = settings;
        this.audit = audit;
        this.clock = clock;
    }

    public static String ref(UUID cardId) {
        return "insight-" + cardId;
    }

    public Page<Card> search(Identity identity, String contextId, String boundaryCode, List<String> rules, boolean includeAcknowledged,
            boolean includeStale, int limit, int offset) {
        ResolvedScope scope = scopeService.resolve(identity, contextId, boundaryCode == null ? List.of() : List.of(boundaryCode),
                ObjectTypeEnum.INSIGHT, null);
        return top(boundaryCode == null ? scope : resolver.narrow(scope, List.of(boundaryCode)), rules, includeAcknowledged, includeStale,
                limit, offset);
    }

    public Page<Card> top(ResolvedScope scope, List<String> rules, boolean includeAcknowledged, boolean includeStale, int limit, int offset) {
        return insights.search(query(scope, null, rules, includeAcknowledged, includeStale, limit, offset));
    }

    public List<UsageInsight> usage(Identity identity, String contextId) {
        ResolvedScope scope = resolver.resolve(identity, contextId);
        List<String> templates = allowed(scope);
        List<UsageInsight> found = new ArrayList<>();
        found.addAll(usage(RuleEnum.MOST_REQUESTED, hours -> runs.usageOfSameAreas(scope.tenantId(), scope.contextId(), scope.scopeKey(),
                templates, hours, settings.minUsers(), settings.usagePerRule())));
        found.addAll(usage(RuleEnum.SAME_ROLE, hours -> runs.usageOfSameRole(scope.tenantId(), scope.contextId(), scope.scopeKey(),
                UUID.fromString(scope.userUuid()), templates, hours, settings.minUsers(), settings.usagePerRule())));
        return found;
    }

    private static List<UsageInsight> usage(RuleEnum rule, Function<Integer, List<Usage>> within) {
        for (WindowEnum window : WindowEnum.values()) {
            List<Usage> found = within.apply(switch (window) {
                case LAST_6_HOURS -> 6;
                case LAST_24_HOURS -> 24;
                case CAMPAIGN -> null;
            });
            if (!found.isEmpty()) {
                return found.stream().map(u -> InsightViews.usage(rule, window, u)).toList();
            }
        }
        return List.of();
    }

    public List<Card> acknowledge(Identity identity, List<UUID> ids, boolean mute) {
        List<ResolvedScope> seenIn = new ArrayList<>();
        List<Card> cards = new ArrayList<>();
        for (UUID id : ids.stream().distinct().toList()) {
            ResolvedScope scope = scopeOf(identity, id);
            seenIn.add(scope);
            cards.add(insights.search(query(scope, List.of(id), null, true, true, 1, 0)).items().stream().findFirst()
                    .orElseThrow(InsightService::notFound));
        }
        Instant now = clock.instant();
        List<Card> updated = new ArrayList<>();
        for (int i = 0; i < cards.size(); i++) {
            Card c = cards.get(i);
            insights.acknowledge(c.id(), UUID.fromString(identity.uuid()), mute, now);
            audit.record(seenIn.get(i), AuditAction.INSIGHT_ACKNOWLEDGED, ObjectTypeEnum.INSIGHT, c.id().toString(), OutcomeEnum.SUCCESS,
                    null, List.of(), Map.of("rule", c.rule(), "mute", mute));
            updated.add(new Card(c.id(), c.tenantId(), c.contextId(), c.boundaryCode(), c.rule(), c.templateCode(), c.priority(), c.score(),
                    c.text(), c.figures(), c.stale(), c.computedAt(), true));
        }
        return updated;
    }

    private ResolvedScope scopeOf(Identity identity, UUID id) {
        try {
            Place place = insights.placeOf(id, identity.tenantId()).orElseThrow(InsightService::notFound);
            return resolver.narrow(resolver.resolve(identity, place.contextId()), List.of(place.boundaryCode()));
        } catch (ReportException e) {
            throw e.code() == ErrorCode.SCOPE_DENIED || e.code() == ErrorCode.OUT_OF_SCOPE ? notFound() : e;
        }
    }

    private Query query(ResolvedScope scope, List<UUID> ids, List<String> rules, boolean includeAcknowledged, boolean includeStale,
            int limit, int offset) {
        return new Query(scope.tenantId(), scope.contextId(), UUID.fromString(scope.userUuid()), scope.codes(),
                allowed(scope), ids, rules, includeAcknowledged,
                includeStale, clock.instant().minus(settings.staleAfter()), limit, offset);
    }

    private List<String> allowed(ResolvedScope scope) {
        return scope.role().allowed(config.templates()).stream().map(Template::code).toList();
    }

    private static ReportException notFound() {
        return new ReportException(ErrorCode.NOT_FOUND, "Not found.", "No insight with this id is visible to you.", Map.of());
    }
}
