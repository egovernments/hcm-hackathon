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
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.Visit.Medicine;
import org.egov.fieldwatch.checks.Visit.Result;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.VisitSource;
import org.springframework.stereotype.Component;

/**
 * The same beneficiary recorded again when they should not be, by the same worker or by another one.
 * The earliest record by phone time is taken as the right one. Each later one that repeats or contradicts it counts against
 * the worker who made it. One flag per worker, raised once the day is over so it gives the day's total, with counts only.
 */
@Component
public class DuplicateCheck implements Check {
    /** Why a record counts. The lower-case name is the key in the flag's evidence. */
    enum Problem { SAME_DOSE_AGAIN, TWO_STRENGTHS_SAME_DAY, GIVEN_AFTER_REFERRAL, SAME_RESULT_TWICE, NOT_GIVEN_AFTER_GIVEN }

    private record Repeat(Visit visit, Problem problem, boolean ownRecord, boolean registeredTwice) {}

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
     * Only records made on the given day are flagged; earlier ones are compared with.
     */
    static List<Finding> find(List<Visit> visits, Instant now, Rule rule, String campaign, LocalDate day, ZoneId zone) {
        Map<String, List<Repeat>> byWorker = new LinkedHashMap<>();
        Collection<List<Visit>> byBeneficiary = visits.stream().filter(v -> !v.arrivedAt().isAfter(now))
                .collect(Collectors.groupingBy(Visit::beneficiaryRef, LinkedHashMap::new, Collectors.toList())).values();
        for (List<Visit> records : byBeneficiary) {
            for (int i = 0; i < records.size(); i++) {
                Visit visit = records.get(i);
                if (!localDay(visit, zone).equals(day)) continue;
                Repeat repeat = check(visit, records.subList(0, i), zone);
                if (repeat != null) byWorker.computeIfAbsent(visit.workerRef(), w -> new ArrayList<>()).add(repeat);
            }
        }

        int limit = rule.intParam("max_repeats");
        List<Finding> findings = new ArrayList<>();
        byWorker.forEach((worker, repeats) -> {
            if (repeats.size() <= limit) return;
            repeats.sort(Comparator.comparing(r -> r.visit().occurredAt()));
            Visit crossed = repeats.get(limit).visit();
            findings.add(new Finding(rule, campaign, worker, crossed.areaPath(), day, BigDecimal.valueOf(repeats.size()),
                    BigDecimal.valueOf(limit), crossed.occurredAt(), evidence(repeats)));
        });
        return findings;
    }

    /** Each record counts once, for the first problem that fits. Null when the record is fine. */
    private static Repeat check(Visit visit, List<Visit> earlier, ZoneId zone) {
        for (Problem problem : Problem.values()) {
            for (Visit before : earlier) {
                if (matches(problem, visit, before, earlier, zone)) {
                    return new Repeat(visit, problem, before.workerRef().equals(visit.workerRef()),
                            !before.registrationRef().equals(visit.registrationRef()));
                }
            }
            // Both strengths can also be in one record.
            if (problem == Problem.TWO_STRENGTHS_SAME_DAY && visit.result() == Result.GIVEN && twoStrengths(visit, visit)) {
                return new Repeat(visit, problem, true, false);
            }
        }
        return null;
    }

    private static boolean matches(Problem problem, Visit visit, Visit before, List<Visit> earlier, ZoneId zone) {
        boolean sameDay = sameDay(visit, before, zone);
        boolean given = visit.result() == Result.GIVEN, givenBefore = before.result() == Result.GIVEN;
        return switch (problem) {
            // A dose marked as given again, for example after the child vomited, is not a mistake.
            case SAME_DOSE_AGAIN -> given && givenBefore && !visit.givenAgain() && sameDose(visit, before, sameDay)
                    && visit.medicines().stream().anyMatch(m -> before.medicines().stream().anyMatch(b -> b.variant().equals(m.variant())));
            case TWO_STRENGTHS_SAME_DAY -> given && givenBefore && sameDay && twoStrengths(visit, before);
            case GIVEN_AFTER_REFERRAL -> given && before.result() == Result.REFERRED && sameDay;
            // Absent twice by one worker is fine: they went back to try again.
            case SAME_RESULT_TWICE -> !given && visit.result() == before.result() && sameDay
                    && (visit.result() != Result.ABSENT || !sameWorker(visit, before));
            // From another worker it contradicts the given dose. From the same worker, only a second one counts.
            case NOT_GIVEN_AFTER_GIVEN -> !given && givenBefore && !sameWorker(visit, before) && sameDose(visit, before, sameDay)
                    || notGivenAfterGiven(visit, earlier, zone) && notGivenAfterGiven(before, earlier.subList(0, earlier.indexOf(before)), zone)
                    && sameDose(visit, before, sameDay);
        };
    }

    private static boolean notGivenAfterGiven(Visit visit, List<Visit> earlier, ZoneId zone) {
        return visit.result() != Result.GIVEN && earlier.stream()
                .anyMatch(e -> e.result() == Result.GIVEN && sameDose(visit, e, sameDay(visit, e, zone)));
    }

    private static boolean sameWorker(Visit a, Visit b) {
        return a.workerRef().equals(b.workerRef());
    }

    private static boolean sameDay(Visit a, Visit b, ZoneId zone) {
        return localDay(a, zone).equals(localDay(b, zone));
    }

    /** Without a dose number on both records, only a repeat on the same day counts. */
    private static boolean sameDose(Visit a, Visit b, boolean sameDay) {
        if (a.round() != null && b.round() != null && !a.round().equals(b.round())) return false;
        return a.dose() == null || b.dose() == null ? sameDay : a.dose().equals(b.dose());
    }

    private static boolean twoStrengths(Visit a, Visit b) {
        for (Medicine x : a.medicines()) {
            for (Medicine y : b.medicines()) {
                if (Objects.equals(x.family(), y.family()) && !x.variant().equals(y.variant())) return true;
            }
        }
        return false;
    }

    private static LocalDate localDay(Visit visit, ZoneId zone) {
        return LocalDate.ofInstant(visit.occurredAt(), zone);
    }

    /** Counts only. Never a beneficiary id, not even a hashed one. */
    private static Map<String, Object> evidence(List<Repeat> repeats) {
        Map<String, Object> evidence = new HashMap<>();
        for (Repeat r : repeats) evidence.merge(r.problem().name().toLowerCase(), 1, (a, b) -> (int) a + (int) b);
        int own = (int) repeats.stream().filter(Repeat::ownRecord).count();
        evidence.put("repeats_of_own_record", own);
        evidence.put("repeats_of_another_worker", repeats.size() - own);
        evidence.put("possible_double_registrations", (int) repeats.stream().filter(Repeat::registeredTwice).count());
        evidence.put("beneficiaries_affected", new HashSet<>(repeats.stream().map(r -> r.visit().beneficiaryRef()).toList()).size());
        return evidence;
    }
}
