package org.egov.hcm.report.core.insight;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.egov.hcm.report.core.config.TemplateCatalog.AlertRule;
import org.egov.hcm.report.core.insight.FigureReader.Row;
import org.egov.hcm.report.core.insight.InsightRules.Found;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.FilterValue;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.SheetSpec;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.ScopePort.Campaign;
import org.egov.hcm.report.store.InsightRepository;
import org.egov.hcm.report.store.InsightRepository.Card;
import org.egov.hcm.report.store.SpecStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@EnableConfigurationProperties(InsightSettings.class)
public class InsightRefresher {

    static final String COVERAGE = "COVERAGE_BY_BOUNDARY";
    static final String STOCK = "STOCK_RECONCILIATION";
    private static final Logger log = LoggerFactory.getLogger(InsightRefresher.class);
    private static final double FULL_COVERAGE = 100;

    public record Result(int computed, int stale) {

        Result plus(Result other) {
            return new Result(computed + other.computed, stale + other.stale);
        }
    }

    private record Computed(String template, List<Found> found, boolean stale) {
    }

    private final ScopeResolver scopes;
    private final FigureReader figures;
    private final InsightRepository insights;
    private final SpecStore specs;
    private final ConfigPort config;
    private final InsightSettings settings;
    private final TransactionTemplate transaction;
    private final Clock clock;

    public InsightRefresher(ScopeResolver scopes, FigureReader figures, InsightRepository insights, SpecStore specs, ConfigPort config,
            InsightSettings settings, TransactionTemplate transaction, Clock clock) {
        this.scopes = scopes;
        this.figures = figures;
        this.insights = insights;
        this.specs = specs;
        this.config = config;
        this.settings = settings;
        this.transaction = transaction;
        this.clock = clock;
    }

    public Result refresh(String tenantId, String contextId, String boundaryCode) {
        List<ResolvedScope> campaigns = scopes.campaigns(tenantId).stream()
                .filter(c -> contextId == null ? recent(c.campaign()) : c.contextId().equals(contextId)).toList();
        if (contextId != null && campaigns.isEmpty()) {
            throw new ReportException(ErrorCode.NOT_FOUND, "Not found.", "No such campaign.", Map.of());
        }
        Result total = new Result(0, 0);
        RuntimeException failed = null;
        for (ResolvedScope campaign : campaigns) {
            for (Set<InsightRuleCode> together : List.of(Set.of(InsightRuleCode.BOUNDARIES_BEHIND_TARGET, InsightRuleCode.FORECAST_TO_TARGET),
                    Set.of(InsightRuleCode.STOCK_RISK))) {
                if (settings.rules().stream().noneMatch(together::contains)) {
                    continue;
                }
                try {
                    Computed computed = together.contains(InsightRuleCode.STOCK_RISK) ? stock(campaign) : coverage(campaign);
                    total = total.plus(transaction.execute(status -> store(campaign, computed, together, boundaryCode)));
                } catch (RuntimeException e) {
                    log.warn("insights context={} rules={} left as they were cause={}", campaign.contextId(), together,
                            e instanceof ReportException known ? known.code() : e.getMessage());
                    failed = together.contains(InsightRuleCode.STOCK_RISK) ? failed : e;
                }
            }
        }
        if (failed != null && total.computed() == 0) {
            throw failed;
        }
        return total;
    }

    private boolean recent(Campaign campaign) {
        return campaign.endDate() == null || !campaign.endDate().plusDays(settings.endedDays())
                .isBefore(LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC));
    }

    private Computed coverage(ResolvedScope scope) {
        Campaign campaign = scope.campaign();
        LocalDate today = LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC);
        double threshold = config.template(COVERAGE).flatMap(t -> t.alerts().stream().findFirst()).map(AlertRule::value)
                .map(Number::doubleValue).orElse(FULL_COVERAGE);
        boolean running = campaign.endDate() != null && today.isBefore(campaign.endDate())
                && (campaign.startDate() == null || !today.isBefore(campaign.startDate()));
        List<Found> found = new ArrayList<>();
        boolean quiet = running;
        for (String level : levels(scope)) {
            List<Row> all = figures.read(coverageSpec(scope, level), scope);
            boolean oneCycle = all.stream().map(r -> r.amount("cycle")).distinct().count() <= 1;
            List<Row> rows = InsightRules.latestCycle(all);
            if (rows.isEmpty()) {
                continue;
            }
            found.addAll(InsightRules.behind(rows, InsightRules.expectedPct(threshold, campaign.startDate(), campaign.endDate(), today, oneCycle)));
            if (running) {
                double cycle = rows.getFirst().amount("cycle");
                List<Row> recent = figures.read(coverageSpec(scope, level).putFiltersItem("date_range",
                        new FilterValue().from(today.minusDays(settings.recentDays())).to(today.minusDays(1))), scope).stream()
                        .filter(r -> r.amount("cycle") == cycle).toList();
                quiet &= recent.stream().allMatch(r -> r.amount("reached") == 0);
                found.addAll(InsightRules.forecast(rows, recent, settings.recentDays(), campaign.endDate(), today));
            }
        }
        return new Computed(COVERAGE, found, quiet);
    }

    private Computed stock(ResolvedScope scope) {
        Campaign campaign = scope.campaign();
        LocalDate today = LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC);
        LocalDate until = campaign.endDate() != null && campaign.endDate().isBefore(today) ? campaign.endDate() : today;
        long days = campaign.startDate() == null ? 1 : Math.max(1, ChronoUnit.DAYS.between(campaign.startDate(), until));
        List<Found> found = new ArrayList<>();
        for (String level : levels(scope)) {
            found.addAll(InsightRules.stock(figures.read(stockSpec(scope, level), scope), days, settings.stockDays()));
        }
        return new Computed(STOCK, found, false);
    }

    private List<String> levels(ResolvedScope scope) {
        List<String> types = config.boundaryTypes();
        return types.subList(Math.min(scope.level(), types.size()), Math.min(scope.level() + settings.depth(), types.size()));
    }

    private static ReportSpec coverageSpec(ResolvedScope scope, String level) {
        return base(scope, COVERAGE, level).sheets(List.of(new SheetSpec("coverage")
                .columns(new LinkedHashSet<>(List.of("boundary", "cycle", "target", "reached", "coverage_pct")))));
    }

    private static ReportSpec stockSpec(ResolvedScope scope, String level) {
        return base(scope, STOCK, level).sheets(List.of(new SheetSpec("reconciliation")
                .columns(new LinkedHashSet<>(List.of("boundary", "product_name", "received", "issued", "in_hand")))));
    }

    private static ReportSpec base(ResolvedScope scope, String template, String level) {
        return new ReportSpec().tenantId(scope.tenantId()).contextId(scope.contextId()).templateCode(template).format(ReportFormat.XLSX)
                .putFiltersItem("boundary_level", new FilterValue().values(List.of(level)));
    }

    private Result store(ResolvedScope scope, Computed computed, Set<InsightRuleCode> rules, String onlyBoundary) {
        Instant now = clock.instant();
        int written = 0;
        for (InsightRuleCode rule : settings.rules()) {
            if (!rules.contains(rule)) {
                continue;
            }
            Map<String, Card> known = insights.stored(scope.tenantId(), scope.contextId(), rule.name()).stream()
                    .filter(c -> onlyBoundary == null || c.boundaryCode().equals(onlyBoundary))
                    .collect(Collectors.toMap(Card::boundaryCode, Function.identity()));
            for (Found f : computed.found()) {
                if (f.rule() != rule || onlyBoundary != null && !f.boundaryCode().equals(onlyBoundary)) {
                    continue;
                }
                written++;
                Card old = known.remove(f.boundaryCode());
                if (old != null && old.text().equals(f.text())) {
                    insights.refresh(old.id(), scope.tenantId(), computed.stale(), now);
                    continue;
                }
                if (old != null) {
                    remove(old);
                }
                Card card = new Card(UUID.randomUUID(), scope.tenantId(), scope.contextId(), f.boundaryCode(), rule.name(),
                        computed.template(), settings.rules().indexOf(rule), f.score(), f.text(), f.figures(), computed.stale(), now, false);
                insights.insert(card);
                specs.save(InsightService.ref(card.id()), scope.tenantId(), scope.contextId(), null, new ReportSpec()
                        .tenantId(scope.tenantId()).contextId(scope.contextId()).templateCode(computed.template())
                        .format(ReportFormat.XLSX).boundaryCodes(List.of(f.boundaryCode())), now);
            }
            known.values().forEach(this::remove);
        }
        return new Result(written, computed.stale() ? written : 0);
    }

    private void remove(Card card) {
        insights.delete(card.id(), card.tenantId());
        specs.delete(InsightService.ref(card.id()), card.tenantId());
    }
}
