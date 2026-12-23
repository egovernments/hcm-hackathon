package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.Visit.Medicine;
import org.egov.fieldwatch.checks.Visit.Result;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.VisitSource;
import org.springframework.stereotype.Component;

/**
 * A child may have one result in a cycle, whoever records it. Only one redose may follow a dose. Every other record in the same
 * cycle counts, against the worker who made it and against the worker whose record was there first: the data does not say who is right.
 * One flag per worker, raised once the day is over so it gives the day's total, with counts only.
 */
@Component
public class DuplicateCheck implements Check {
    /** Why a record counts. The lower-case name is the key in the flag's evidence. */
    enum Problem {
        SAME_DOSE_AGAIN, TWO_STRENGTHS_SAME_CYCLE, GIVEN_AFTER_REFERRAL, OTHER_DOSE_SAME_CYCLE, OTHER_MEDICINE_SAME_CYCLE, GIVEN_AFTER_NOT_GIVEN,
        REDOSE_NOT_ALLOWED, NOT_GIVEN_AFTER_GIVEN, SAME_RESULT_TWICE, DIFFERENT_RESULT
    }

    /** before is the record that was there first, or null when the record is a problem on its own. */
    private record Repeat(Visit visit, Problem problem, Visit before) {}

    /** What one worker has to do with a repeat. own is their record in it, and first says that it was the earlier one. */
    private record Part(Repeat repeat, Visit own, boolean first) {}

    private final VisitSource source;
    private final CampaignDay day;
    private final FieldWatchProperties properties;

    DuplicateCheck(VisitSource source, CampaignDay day, FieldWatchProperties properties) {
        this.source = source;
        this.day = day;
        this.properties = properties;
    }

    @Override
    public String name() {
        return "duplicate_beneficiary";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        Instant now = day.now();
        if (now.isBefore(properties.day().plusDays(1).atStartOfDay(zone).toInstant())) return List.of(); // the day is not over
        return find(source.visits(), now, rule, campaign, properties.day(), zone);
    }

    /**
     * visits must be in order of phone time. Uses only what the server had received by now.
     * Only a repeat made on the given day is flagged; earlier records are compared with.
     */
    static List<Finding> find(List<Visit> visits, Instant now, Rule rule, String campaign, LocalDate day, ZoneId zone) {
        Map<String, List<Part>> byWorker = new LinkedHashMap<>();
        Collection<List<Visit>> byBeneficiary = visits.stream().filter(v -> !v.arrivedAt().isAfter(now))
                .collect(Collectors.groupingBy(Visit::beneficiaryRef, LinkedHashMap::new, Collectors.toList())).values();
        for (List<Visit> records : byBeneficiary) {
            for (int i = 0; i < records.size(); i++) {
                Visit visit = records.get(i);
                if (!LocalDate.ofInstant(visit.occurredAt(), zone).equals(day)) continue;
                Repeat repeat = check(visit, records.subList(0, i).stream().filter(e -> sameCycle(visit, e)).toList());
                if (repeat == null) continue;
                add(byWorker, new Part(repeat, visit, false));
                Visit before = repeat.before();
                if (before != null && !before.workerRef().equals(visit.workerRef())) add(byWorker, new Part(repeat, before, true));
            }
        }

        int limit = rule.intParam("max_repeats");
        List<Finding> findings = new ArrayList<>();
        byWorker.forEach((worker, parts) -> {
            if (parts.size() <= limit) return;
            parts.sort(Comparator.comparing(p -> p.repeat().visit().occurredAt()));
            Part crossed = parts.get(limit);
            findings.add(new Finding(rule, campaign, worker, crossed.own().areaPath(), day, BigDecimal.valueOf(parts.size()),
                    BigDecimal.valueOf(limit), crossed.repeat().visit().occurredAt(), evidence(parts)));
        });
        return findings;
    }

    private static void add(Map<String, List<Part>> byWorker, Part part) {
        byWorker.computeIfAbsent(part.own().workerRef(), w -> new ArrayList<>()).add(part);
    }

    /** earlier holds the child's records of the same cycle, oldest first. Null when the record is fine. */
    private static Repeat check(Visit visit, List<Visit> earlier) {
        if (visit.result() != Result.GIVEN) return notGiven(visit, earlier);
        Visit otherStrength = first(earlier, e -> isGiven(e) && twoStrengths(visit, e));
        if (visit.givenAgain()) {
            if (otherStrength != null) return new Repeat(visit, Problem.TWO_STRENGTHS_SAME_CYCLE, otherStrength);
            Visit redose = first(earlier, Visit::givenAgain);
            if (redose != null) return new Repeat(visit, Problem.REDOSE_NOT_ALLOWED, redose);
            return first(earlier, DuplicateCheck::isGiven) != null ? null
                    : new Repeat(visit, Problem.REDOSE_NOT_ALLOWED, first(earlier, e -> true));
        }
        Visit given = first(earlier, e -> isGiven(e) && sameMedicine(visit, e) && sameDose(visit, e));
        if (given != null) return new Repeat(visit, Problem.SAME_DOSE_AGAIN, given);
        if (otherStrength != null) return new Repeat(visit, Problem.TWO_STRENGTHS_SAME_CYCLE, otherStrength);
        if (twoStrengths(visit, visit)) return new Repeat(visit, Problem.TWO_STRENGTHS_SAME_CYCLE, null); // both in one record
        Visit referred = first(earlier, e -> e.result() == Result.REFERRED);
        if (referred != null) return new Repeat(visit, Problem.GIVEN_AFTER_REFERRAL, referred);
        given = first(earlier, DuplicateCheck::isGiven);
        if (given != null) {
            return new Repeat(visit, sameMedicine(visit, given) ? Problem.OTHER_DOSE_SAME_CYCLE : Problem.OTHER_MEDICINE_SAME_CYCLE, given);
        }
        return earlier.isEmpty() ? null : new Repeat(visit, Problem.GIVEN_AFTER_NOT_GIVEN, earlier.get(0));
    }

    private static Repeat notGiven(Visit visit, List<Visit> earlier) {
        if (earlier.isEmpty()) return null;
        Visit given = first(earlier, DuplicateCheck::isGiven);
        if (given != null) return new Repeat(visit, Problem.NOT_GIVEN_AFTER_GIVEN, given);
        Visit same = first(earlier, e -> e.result() == visit.result());
        return same != null ? new Repeat(visit, Problem.SAME_RESULT_TWICE, same) : new Repeat(visit, Problem.DIFFERENT_RESULT, earlier.get(0));
    }

    private static Visit first(List<Visit> visits, Predicate<Visit> wanted) {
        return visits.stream().filter(wanted).findFirst().orElse(null);
    }

    private static boolean isGiven(Visit visit) {
        return visit.result() == Result.GIVEN;
    }

    /** Some records have no cycle number. Only days of one cycle are read, so without a number it is the same cycle. */
    private static boolean sameCycle(Visit a, Visit b) {
        return a.round() == null || b.round() == null || a.round().equals(b.round());
    }

    private static boolean sameDose(Visit a, Visit b) {
        return a.dose() == null || b.dose() == null || a.dose().equals(b.dose());
    }

    /** A record that does not name its medicine may be the same one. */
    private static boolean sameMedicine(Visit a, Visit b) {
        return a.medicines().isEmpty() || b.medicines().isEmpty()
                || a.medicines().stream().anyMatch(m -> b.medicines().stream().anyMatch(n -> n.variant().equals(m.variant())));
    }

    private static boolean twoStrengths(Visit a, Visit b) {
        for (Medicine x : a.medicines()) {
            for (Medicine y : b.medicines()) {
                if (Objects.equals(x.family(), y.family()) && !x.variant().equals(y.variant())) return true;
            }
        }
        return false;
    }

    /** Counts only. Never a beneficiary id, not even a hashed one. */
    private static Map<String, Object> evidence(List<Part> parts) {
        Map<String, Object> evidence = new HashMap<>();
        for (Part p : parts) evidence.merge(p.repeat().problem().name().toLowerCase(), 1, (a, b) -> (int) a + (int) b);
        int first = (int) parts.stream().filter(Part::first).count();
        int own = (int) parts.stream().filter(p -> p.repeat().before() == null || p.repeat().before().workerRef().equals(p.repeat().visit().workerRef())).count();
        evidence.put("repeats_of_own_record", own);
        evidence.put("repeats_of_another_worker", parts.size() - own - first);
        evidence.put("repeated_by_another_worker", first);
        evidence.put("possible_double_registrations", (int) parts.stream().map(Part::repeat)
                .filter(r -> r.before() != null && !r.before().registrationRef().equals(r.visit().registrationRef())).count());
        evidence.put("beneficiaries_affected", new HashSet<>(parts.stream().map(p -> p.own().beneficiaryRef()).toList()).size());
        return evidence;
    }
}
