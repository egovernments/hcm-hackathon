package org.egov.fieldwatch.api;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.fieldwatch.ai.CaseHistory;
import org.egov.fieldwatch.api.CaseDto.Kind;
import org.egov.fieldwatch.api.CaseDto.Lane;
import org.egov.fieldwatch.api.CaseDto.Skip;
import org.egov.fieldwatch.api.CaseRepository.Row;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.CaseProperties;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.Limits;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Cases: flags that belong together, so a supervisor decides once. A case has no status of its own, it follows from its flags. Each flag still
 * passes every check of FlagService and gets its own line in the history.
 */
@Service
public class CaseService {
    private static final List<String> STATUSES = List.of("NEW", "IN_REVIEW", "VALIDATED", "ACTION"), SEVERITIES = List.of("high", "medium", "low");

    private record Line(Lane lane, Instant due, CaseDto.Case shown) {}

    private final CaseRepository cases;
    private final FlagService flags;
    private final CaseHistory history;
    private final CampaignDay day;
    private final CaseProperties settings;
    private final String tenant;

    CaseService(CaseRepository cases, FlagService flags, CaseHistory history, CampaignDay day, CaseProperties settings, FieldWatchProperties properties) {
        this.cases = cases;
        this.flags = flags;
        this.history = history;
        this.day = day;
        this.settings = settings;
        this.tenant = properties.tenant();
    }

    /** Cases and single flags in one list: by heading, then what the user can still decide on, the earliest deadline and the most flags. */
    public CaseDto.Page search(CaseDto.Search search, int limit, long offset, Viewer viewer) {
        if (limit < 1 || limit > 200) throw invalid("Limit is 1 to 200.", "limit");
        if (offset < 0) throw invalid("Offset starts at 0.", "offset");
        if (search.areaPath() != null && !search.areaPath().endsWith("/")) throw invalid("An area ends with a slash.", "Case.areaPath");
        boolean full = search.id() != null && !search.id().isEmpty();
        List<Row> rows = full ? cases.ofCases(search.id(), viewer) : cases.open(viewer);
        List<Line> lines = lines(rows, full, viewer).stream().filter(l -> search.areaPath() == null || l.shown().areaPath().startsWith(search.areaPath()))
                .sorted(Comparator.comparing(Line::lane).thenComparing(l -> !l.shown().canAct()).thenComparing(Line::due, Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparing(l -> -l.shown().openFlags())
                        .thenComparing(l -> Objects.requireNonNullElse(l.shown().id(), l.shown().flagId()))).toList();
        List<CaseDto.LaneCount> lanes = Stream.of(Lane.values()).map(lane -> {
            List<Line> own = lines.stream().filter(l -> l.lane() == lane).toList();
            return new CaseDto.LaneCount(lane, own.size(), own.stream().mapToLong(l -> l.shown().openFlags()).sum());
        }).toList();
        List<Line> wanted = lines.stream().filter(l -> search.lane() == null || search.lane().isEmpty() || search.lane().contains(l.lane())).toList();
        return new CaseDto.Page(wanted.stream().skip(offset).limit(limit).map(Line::shown).toList(), wanted.size(), lanes);
    }

    /** One decision for the flags the user saw. A flag that changed in the meantime is left out and named, and the others go through. */
    @Transactional
    public CaseDto.Result decide(CaseDto.Decision decision, Dto.TransitionRequest step, Viewer viewer) {
        int most = Limits.current().cases().maxFlags();
        if (orEmpty(decision.flags()).size() > most || orEmpty(decision.takeOut()).size() > most) {
            throw new ApiException(400, "TOO_MANY_FLAGS", "One decision may take at most " + most + " flags.", "Case.flags");
        }
        List<Row> rows = cases.lock(decision.id(), viewer);
        if (rows.isEmpty()) throw new ApiException(404, "NOT_FOUND", "Case not found.");
        Map<Long, Row> inCase = rows.stream().collect(Collectors.toMap(Row::id, Function.identity()));
        List<CaseDto.Skipped> skipped = new ArrayList<>();
        Instant now = day.now();

        List<Long> takenOut = new ArrayList<>();
        for (long id : new LinkedHashSet<>(orEmpty(decision.takeOut()))) {
            Row row = inCase.get(id);
            Skip problem = row == null ? Skip.NOT_IN_CASE : viewer.canAct(row.area(), row.level()) ? null : Skip.NOT_ESCALATED;
            if (problem == null) takenOut.add(id);
            else skipped.add(new CaseDto.Skipped(id, problem));
        }
        if (!takenOut.isEmpty()) {
            cases.takeOut(takenOut, viewer.userId(), now);
            takenOut.forEach(inCase::remove);
        }

        List<Long> decided = new ArrayList<>();
        if (step != null) {
            // Sorted out before anything changes: an error inside a flag's own step would undo the whole decision.
            Set<Long> asked = new HashSet<>();
            for (CaseDto.Seen seen : orEmpty(decision.flags())) {
                if (!asked.add(seen.id()) || takenOut.contains(seen.id())) continue;
                Skip problem = problem(inCase.get(seen.id()), seen.rowVersion(), step.action(), viewer);
                if (problem == null) decided.add(seen.id());
                else skipped.add(new CaseDto.Skipped(seen.id(), problem));
            }
            if (step.action() == Move.DISMISS && decided.size() >= settings.sampleFrom() && !Boolean.TRUE.equals(decision.sampleChecked())) {
                throw new ApiException(422, "MISSING_FIELD", "Look at the sample before you dismiss this many flags.", "Case.sampleChecked");
            }
            for (long id : decided) {
                flags.transition(id, new Dto.TransitionRequest(step.action(), inCase.get(id).rowVersion(), step.note(), step.reasonCode(), decision.context()),
                        viewer, decision.id());
            }
            if (!decided.isEmpty()) cases.start(decision.id(), now);
        }
        CaseDto.Case after = lines(cases.ofCases(List.of(decision.id()), viewer), true, viewer).stream().map(Line::shown).findFirst().orElse(null);
        return new CaseDto.Result(decided, skipped, takenOut, after);
    }

    private static Skip problem(Row row, int seenVersion, Move move, Viewer viewer) {
        if (row == null) return Skip.NOT_IN_CASE;
        if (!viewer.canAct(row.area(), row.level())) return Skip.NOT_ESCALATED;
        if (row.rowVersion() != seenVersion) return Skip.CHANGED;
        return move.from.contains(row.status()) ? null : Skip.MOVE_NOT_ALLOWED;
    }

    private List<Line> lines(List<Row> rows, boolean full, Viewer viewer) {
        Map<String, List<Row>> groups = new LinkedHashMap<>();
        rows.forEach(r -> groups.computeIfAbsent(r.caseId() == null ? "F" + r.id() : "C" + r.caseId(), k -> new ArrayList<>()).add(r));
        CaseHistory.Lookup past = history.now();
        Instant now = day.now();
        return groups.values().stream().map(g -> line(g, full, viewer, past, now)).toList();
    }

    private Line line(List<Row> all, boolean full, Viewer viewer, CaseHistory.Lookup past, Instant now) {
        Row any = all.get(0);
        List<Row> open = all.stream().filter(Row::open).toList();
        List<Row> facts = (open.isEmpty() ? all : open).stream().sorted(Comparator.comparing(CaseService::times).reversed()).toList();
        Row top = facts.get(0);
        Kind kind = any.caseId() == null ? Kind.SINGLE : Kind.valueOf(any.kind());
        Map<String, String> rules = new LinkedHashMap<>();
        facts.forEach(r -> rules.putIfAbsent(r.ruleId(), r.title()));
        String severity = facts.stream().map(Row::severity).min(Comparator.comparing(SEVERITIES::indexOf)).orElseThrow();
        boolean escalated = open.stream().anyMatch(r -> r.level() > 1);
        List<Row> actable = open.stream().filter(r -> viewer.canAct(r.area(), r.level())).toList(), waiting = actable.isEmpty() ? open : actable;
        Instant ack = earliest(waiting, Row::ackDue), close = earliest(waiting, Row::closeDue);
        Instant due = Stream.of(ack, close).filter(Objects::nonNull).min(Comparator.naturalOrder()).orElse(null);

        boolean soon = due != null && !due.isAfter(now.plus(settings.dueSoon()));
        boolean far = severity.equals("high") && times(top).compareTo(BigDecimal.valueOf(Limits.current().cases().farAbove())) > 0;
        boolean urgent = soon || escalated || far || kind == Kind.WORKER && rules.size() > 1;
        Lane lane = lane(urgent, past.of(top.ruleId(), top.measured()));

        String status = waiting.stream().map(Row::status).min(Comparator.comparing(STATUSES::indexOf)).orElse("FINISHED");
        // Values of different rules or limits cannot stand in one range.
        boolean comparable = facts.stream().map(r -> r.ruleId() + r.threshold().stripTrailingZeros()).distinct().count() == 1;
        CaseDto.Case shown = new CaseDto.Case(any.caseId(), kind == Kind.SINGLE ? any.id() : null, tenant, kind, lane, List.copyOf(rules.keySet()),
                title(List.copyOf(rules.values())), severity, status, any.area(), kind == Kind.SINGLE ? any.day() : any.caseDay(),
                kind == Kind.SINGLE ? any.worker() : any.caseWorker(), kind == Kind.AREA ? null : any.workerName(), open.size(),
                open.stream().map(Row::worker).filter(Objects::nonNull).distinct().count(),
                escalated, comparable ? facts.stream().map(Row::measured).min(Comparator.naturalOrder()).orElse(null) : null,
                comparable ? facts.stream().map(Row::measured).max(Comparator.naturalOrder()).orElse(null) : null, comparable ? top.threshold() : null,
                ms(ack), ms(close), !actable.isEmpty(), actable.isEmpty() ? List.of() : Move.allowedFrom(status), settings.sampleFrom(), top.innocentReason(),
                full ? sample(open) : null, full ? facts.stream().map(r -> item(r, viewer)).toList() : null);
        return new Line(lane, due, shown);
    }

    private static Lane lane(boolean urgent, CaseHistory.Past similar) {
        if (urgent || similar == CaseHistory.Past.OFTEN_CONFIRMED) return Lane.DO_NOW;
        return similar == CaseHistory.Past.OFTEN_DISMISSED ? Lane.QUICK_CHECK : Lane.CAN_WAIT;
    }

    /** The highest, the lowest and three spread between them, so that one kind of flag cannot stand for all. */
    static List<Long> sample(List<Row> open) {
        List<Long> sorted = open.stream().sorted(Comparator.comparing(CaseService::times).reversed().thenComparing(Row::id)).map(Row::id).toList();
        int sample = Limits.current().cases().sample();
        if (sorted.size() <= sample) return sorted;
        return Stream.iterate(0, i -> i < sample, i -> i + 1).map(i -> sorted.get(i * (sorted.size() - 1) / Math.max(1, sample - 1))).toList();
    }

    private static CaseDto.Item item(Row r, Viewer viewer) {
        return new CaseDto.Item(r.id(), r.rowVersion(), r.ruleId(), r.title(), r.worker(), r.workerName(), r.measured(), r.threshold(), r.status(),
                r.open() && viewer.canAct(r.area(), r.level()));
    }

    private static String title(List<String> titles) {
        return titles.size() <= 2 ? String.join("; ", titles) : titles.get(0) + " and " + (titles.size() - 1) + " other checks";
    }

    /** How many times its limit. A rule that allows none has no such number, so it does not count as far above. */
    private static BigDecimal times(Row r) {
        return r.threshold().signum() <= 0 ? BigDecimal.ZERO : r.measured().divide(r.threshold(), 4, java.math.RoundingMode.HALF_UP);
    }

    private static Instant earliest(List<Row> rows, Function<Row, Instant> time) {
        return rows.stream().map(time).filter(Objects::nonNull).min(Comparator.naturalOrder()).orElse(null);
    }

    private static <T> Collection<T> orEmpty(Collection<T> values) {
        return values == null ? List.of() : values;
    }

    private static Long ms(Instant t) {
        return t == null ? null : t.toEpochMilli();
    }

    private static ApiException invalid(String message, String field) {
        return new ApiException(422, "INVALID", message, field);
    }
}
