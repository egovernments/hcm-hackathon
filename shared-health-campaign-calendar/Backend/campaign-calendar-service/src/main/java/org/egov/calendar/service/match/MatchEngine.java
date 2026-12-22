package org.egov.calendar.service.match;

import org.egov.calendar.domain.SourceKind;
import org.egov.calendar.domain.Stage;
import org.egov.calendar.repository.ClashRuleRepository;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The overlap check from "Flagged_overlap_cases" (Engine rules, Percentages, Score parts), for two campaigns.
 * No I/O: everything it needs is passed in, so each rule can be tested on its own.
 *
 * <ol>
 *   <li>Rounds of one campaign (same series, or same owner and name) are never compared.</li>
 *   <li>Completed campaigns are not checked.</li>
 *   <li>They must share at least one area.</li>
 *   <li>They must share a day, or be at most windowDays apart (later start minus earlier end).</li>
 *   <li>Two settled campaigns (both Confirmed, or both Ongoing) with no shared day: nothing.</li>
 *   <li>At least one intervention must pair up: the same, or a combinable pair.</li>
 *   <li>Score = place 40 x shared/together + dates 30 x shared days/days together (no shared day: windowDays + 1
 *       minus the gap, at least 1) + interventions 30 x pairing/together.</li>
 *   <li>Flag from flagFromPct (60), "Strong match" from strongFromPct (80), else "Good match".</li>
 * </ol>
 */
public final class MatchEngine {

    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);
    private static final DateTimeFormatter DAY_MONTH = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH);

    private MatchEngine() {
    }

    /** One campaign as the rules see it. Dates are its first and last day. */
    public record Side(String name, String organisation, String seriesId, SourceKind source, Stage ownerStage,
                       LocalDate firstDay, LocalDate lastDay, List<String> interventions) {
    }

    /** How much area the two share, counted at the level they are compared at. */
    public record Place(int shared, int together, int areasA, int areasB, String level, boolean rough) {
    }

    public record Settings(int windowDays, int flagFromPct, int strongFromPct) {
    }

    public enum KindOfPair { COMBINABLE_PAIR, SAME_INTERVENTION }

    public enum DatesMeet { PARTLY_OVERLAP, ONE_INSIDE_OTHER, NO_SHARED_DAY }

    public enum Strength { STRONG, GOOD }

    /** Who has more room to change (rule 1 of the suggestions). */
    public enum Room { CAMPAIGN_A, CAMPAIGN_B, EITHER, NEITHER }

    /** How much of one campaign is shared with the other, in percent. */
    public record Share(int daysOverlapPct, int areasSharedPct, int interventionsPct) {
    }

    /** A raised flag and how it was worked out. Campaign A is the one being checked, B the other one. */
    public record Match(int score, Strength strength, KindOfPair kindOfPair, DatesMeet datesMeet,
                        double placePoints, double datesPoints, double interventionPoints,
                        Place place, int sharedDays, int daysTogether, int gapDays,
                        LocalDate overlapFirst, LocalDate overlapLast,
                        int interventionsPairingUp, int interventionsTogether,
                        Stage stageA, Stage stageB, Room room, Share shareA, Share shareB,
                        List<String> suggestion, String calculation) {

        /** CLASH-style type used by saved flags: combine (shared days), combine within window, same intervention. */
        public String type() {
            if (kindOfPair == KindOfPair.SAME_INTERVENTION) {
                return "SAME_INTERVENTION";
            }
            return datesMeet == DatesMeet.NO_SHARED_DAY ? "COMBINE_WITHIN_WINDOW" : "COMBINE";
        }

        public String reasonCode() {
            boolean apart = datesMeet == DatesMeet.NO_SHARED_DAY;
            if (kindOfPair == KindOfPair.SAME_INTERVENTION) {
                return apart ? "SAME_INTERVENTION_NEARBY" : "SAME_INTERVENTION_OVERLAP";
            }
            return apart ? "COMBINE_WITHIN_WINDOW" : "COMBINE_OVERLAP";
        }

        public Map<String, Object> reasonParams() {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("score", score);
            p.put("strength", strength.name());
            p.put("sharedDays", sharedDays);
            p.put("gapDays", gapDays);
            p.put("sharedAreas", place.shared());
            p.put("areasTogether", place.together());
            p.put("areaLevel", place.level());
            p.put("interventionsPairingUp", interventionsPairingUp);
            p.put("interventionsTogether", interventionsTogether);
            return p;
        }

        /** "Strong match (83%)", as the sheet's message to an owner starts. */
        public String headline() {
            return (strength == Strength.STRONG ? "Strong match" : "Good match") + " (" + score + "%)";
        }

        /** The sheet's message to one owner: the headline and their own percentages. */
        public List<String> messageFor(Share s) {
            return List.of(headline(),
                    s.daysOverlapPct() + "% of your campaign's days overlap",
                    s.areasSharedPct() + "% of your areas are shared",
                    s.interventionsPct() + "% of your interventions can go with theirs");
        }
    }

    /**
     * The flag for campaign A against campaign B on a day, or null when the rules raise nothing (also below the
     * cut-off: the campaigns still show on the calendar, but no flag is sent).
     */
    public static Match evaluate(Side a, Side b, Place place, Set<String> combinablePairs, Settings settings, LocalDate today) {
        // 1. rounds of one campaign
        if (sameSeries(a, b)) {
            return null;
        }
        Stage stageA = Stage.on(today, a.firstDay(), a.lastDay(), a.ownerStage());
        Stage stageB = Stage.on(today, b.firstDay(), b.lastDay(), b.ownerStage());
        // 2. completed campaigns are history
        if (stageA == Stage.COMPLETED || stageB == Stage.COMPLETED) {
            return null;
        }
        // 3. same area
        if (place.shared() <= 0 || place.together() <= 0) {
            return null;
        }
        // 4. close in time
        int daysA = days(a.firstDay(), a.lastDay());
        int daysB = days(b.firstDay(), b.lastDay());
        LocalDate overlapFirst = max(a.firstDay(), b.firstDay());
        LocalDate overlapLast = min(a.lastDay(), b.lastDay());
        int shared = overlapLast.isBefore(overlapFirst) ? 0 : days(overlapFirst, overlapLast);
        int gap = shared > 0 ? 0 : (int) (max(a.firstDay(), b.firstDay()).toEpochDay() - min(a.lastDay(), b.lastDay()).toEpochDay());
        if (shared == 0 && gap > settings.windowDays()) {
            return null;
        }
        // 5. both settled and no shared day
        if (shared == 0 && stageA == stageB && (stageA == Stage.CONFIRMED || stageA == Stage.ONGOING)) {
            return null;
        }
        // 6. interventions must pair up
        List<String> ia = clean(a.interventions());
        List<String> ib = clean(b.interventions());
        int pairA = (int) ia.stream().filter(x -> ib.stream().anyMatch(y -> pairs(x, y, combinablePairs))).count();
        int pairB = (int) ib.stream().filter(y -> ia.stream().anyMatch(x -> pairs(x, y, combinablePairs))).count();
        int together = ia.size() + ib.size();
        if (pairA + pairB == 0 || together == 0) {
            return null;
        }
        boolean same = ia.stream().anyMatch(ib::contains);
        KindOfPair kind = same ? KindOfPair.SAME_INTERVENTION : KindOfPair.COMBINABLE_PAIR;

        // 7. score
        double placePts = 40.0 * place.shared() / place.together();
        int daysTogether = daysA + daysB - shared;
        double datesPts = shared > 0 ? 30.0 * shared / daysTogether : Math.max(1, settings.windowDays() + 1 - gap);
        double interventionPts = 30.0 * (pairA + pairB) / together;
        int score = (int) Math.round(placePts + datesPts + interventionPts);
        // 8. cut-off
        if (score < settings.flagFromPct()) {
            return null;
        }
        Strength strength = score >= settings.strongFromPct() ? Strength.STRONG : Strength.GOOD;

        DatesMeet meet = shared == 0 ? DatesMeet.NO_SHARED_DAY
                : (insideOf(a, b) || insideOf(b, a)) ? DatesMeet.ONE_INSIDE_OTHER : DatesMeet.PARTLY_OVERLAP;
        Room room = room(stageA, stageB);
        Share shareA = new Share(pct(shared, daysA), pct(place.shared(), place.areasA()), pct(pairA, ia.size()));
        Share shareB = new Share(pct(shared, daysB), pct(place.shared(), place.areasB()), pct(pairB, ib.size()));

        String calculation = String.format(Locale.ENGLISH,
                "Place 40 x %d/%d = %s. Dates %s. Intervention 30 x %d/%d = %s. (%s+%s+%s) / 100 = %d%%.",
                place.shared(), place.together(), num(placePts),
                shared > 0 ? "30 x " + shared + "/" + daysTogether + " = " + num(datesPts)
                        : (settings.windowDays() + 1) + " - " + gap + " = " + num(datesPts),
                pairA + pairB, together, num(interventionPts), num(placePts), num(datesPts), num(interventionPts), score);

        Match m = new Match(score, strength, kind, meet, round2(placePts), round2(datesPts), round2(interventionPts),
                place, shared, daysTogether, gap, shared > 0 ? overlapFirst : null, shared > 0 ? overlapLast : null,
                pairA + pairB, together, stageA, stageB, room, shareA, shareB, List.of(), calculation);
        return new Match(m.score(), m.strength(), m.kindOfPair(), m.datesMeet(), m.placePoints(), m.datesPoints(),
                m.interventionPoints(), m.place(), m.sharedDays(), m.daysTogether(), m.gapDays(), m.overlapFirst(),
                m.overlapLast(), m.interventionsPairingUp(), m.interventionsTogether(), m.stageA(), m.stageB(), m.room(),
                m.shareA(), m.shareB(), suggestion(a, b, m), m.calculation());
    }

    /** The suggestion shown on the flag, line by line, in the sheet's words (rules 1 to 4). */
    static List<String> suggestion(Side a, Side b, Match m) {
        List<String> lines = new ArrayList<>();
        boolean combinable = m.kindOfPair() == KindOfPair.COMBINABLE_PAIR;
        boolean apart = m.datesMeet() == DatesMeet.NO_SHARED_DAY;
        String sharedDays = m.sharedDays() == 0 ? "" : m.sharedDays() + " day" + (m.sharedDays() == 1 ? "" : "s") + ": "
                + (m.overlapFirst().equals(m.overlapLast()) ? DATE.format(m.overlapFirst())
                : DAY_MONTH.format(m.overlapFirst()) + " to " + DATE.format(m.overlapLast()));
        if (combinable && !apart) {
            lines.add("These two campaigns are in the same area on the same days (" + sharedDays + "). They can go together.");
            lines.add("Your dates overlap, so you may like to ask the other team if you can share visits on those days.");
        } else if (combinable) {
            lines.add("These two campaigns are in the same area, " + m.gapDays() + " days apart. They can go together.");
            lines.add("Your dates are close, so you may like to ask the other team if you can run them at the same time.");
        } else if (!apart) {
            lines.add("Both campaigns deliver the same intervention in the same area on the same days (" + sharedDays + ").");
            lines.add("The dates are close, so you may like to ask the other team how you can work together.");
            lines.add("You may like to run them one after the other if you can. This may help both teams with staff and supplies.");
        } else {
            lines.add("Both campaigns deliver the same intervention in the same area and start " + m.gapDays() + " days apart.");
            lines.add("The dates are close, so you may like to ask the other team how you can work together.");
            lines.add("You may like to check that you have enough staff and supplies for both.");
        }

        String change = combinable ? "update its dates or areas to match" : "change its dates so the two do not overlap";
        switch (m.room()) {
            case EITHER -> lines.add("Both campaigns are still being planned (they start on " + DATE.format(a.firstDay())
                    + " and " + DATE.format(b.firstDay()) + "), so either team can change. You may like to agree on "
                    + (combinable ? "dates and areas together" : "dates together so the two do not overlap") + ". "
                    + whereEither(a, b));
            case CAMPAIGN_A -> {
                lines.add(roomLine(a, m.stageA(), change));
                if (m.stageB() == Stage.ONGOING) {
                    lines.add(ongoingLine(b));
                }
            }
            case CAMPAIGN_B -> {
                lines.add(roomLine(b, m.stageB(), change));
                if (m.stageA() == Stage.ONGOING) {
                    lines.add(ongoingLine(a));
                }
            }
            case NEITHER -> {
                // both settled: a heads-up, no change suggested
            }
        }
        if (combinable && a.source() == SourceKind.HCM && b.source() == SourceKind.HCM) {
            lines.add("Both campaigns are in HCM. A co-delivery template in HCM Console may help you set them up as one.");
        }
        return lines;
    }

    private static String roomLine(Side s, Stage stage, String change) {
        String state = stage == Stage.CONFIRMED
                ? s.name() + " is confirmed and starts on " + DATE.format(s.firstDay()) + ". It has more room to change than the other campaign."
                : s.name() + " is still being planned and starts on " + DATE.format(s.firstDay()) + ", so it can change more easily.";
        return state + " If you both agree, you may like to " + change + ". You can do this in " + s.source().where + ".";
    }

    private static String ongoingLine(Side s) {
        return s.name() + " is ongoing and started on " + DATE.format(s.firstDay()) + ", so its dates stay the same.";
    }

    private static String whereEither(Side a, Side b) {
        if (a.source() == b.source()) {
            return switch (a.source()) {
                case HCM -> "You can do this in HCM.";
                case OTHER_PLATFORM -> "You can do this in each campaign's own platform.";
                case PAPER -> "You can do this in the calendar.";
            };
        }
        return a.name() + " can be changed in " + a.source().where + " and " + b.name() + " in " + b.source().where + ".";
    }

    static Room room(Stage a, Stage b) {
        if (a == Stage.PLANNED && b == Stage.PLANNED) {
            return Room.EITHER;
        }
        if (a.settled == b.settled) {
            return Room.NEITHER;
        }
        return a.settled < b.settled ? Room.CAMPAIGN_A : Room.CAMPAIGN_B;
    }

    static boolean sameSeries(Side a, Side b) {
        if (a.seriesId() != null && !a.seriesId().isBlank() && a.seriesId().trim().equalsIgnoreCase(
                b.seriesId() == null ? "" : b.seriesId().trim())) {
            return true;
        }
        return a.organisation() != null && b.organisation() != null && a.name() != null && b.name() != null
                && a.organisation().trim().equalsIgnoreCase(b.organisation().trim())
                && a.name().trim().equalsIgnoreCase(b.name().trim());
    }

    private static boolean pairs(String x, String y, Set<String> combinablePairs) {
        return x.equals(y) || combinablePairs.contains(ClashRuleRepository.pairKey(x, y));
    }

    private static List<String> clean(List<String> list) {
        return list == null ? List.of() : list.stream().filter(s -> s != null && !s.isBlank())
                .map(s -> s.trim().toUpperCase(Locale.ROOT)).distinct().toList();
    }

    private static boolean insideOf(Side inner, Side outer) {
        return !inner.firstDay().isBefore(outer.firstDay()) && !inner.lastDay().isAfter(outer.lastDay());
    }

    public static int days(LocalDate first, LocalDate last) {
        return (int) (last.toEpochDay() - first.toEpochDay() + 1);
    }

    private static int pct(int part, int whole) {
        return whole <= 0 ? 0 : (int) Math.round(100.0 * part / whole);
    }

    private static LocalDate max(LocalDate x, LocalDate y) {
        return x.isAfter(y) ? x : y;
    }

    private static LocalDate min(LocalDate x, LocalDate y) {
        return x.isBefore(y) ? x : y;
    }

    private static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private static String num(double v) {
        double r = round2(v);
        return r == Math.rint(r) ? String.valueOf((long) r) : String.valueOf(r);
    }

    /** First and last day of epoch-millisecond dates in a zone. */
    public static LocalDate day(long epochMs, ZoneId zone) {
        return LocalDate.ofInstant(java.time.Instant.ofEpochMilli(epochMs), zone);
    }
}
