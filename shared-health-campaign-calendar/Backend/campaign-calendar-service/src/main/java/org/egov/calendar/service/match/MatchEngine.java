package org.egov.calendar.service.match;

import org.egov.calendar.domain.SourceKind;
import org.egov.calendar.domain.Stage;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The overlap check from Niharika's sheet "Hackathon Cases" (Engine rules, Score parts, Percentages), for two
 * campaigns. No I/O: everything it needs is passed in, so each rule can be tested on its own.
 *
 * <ol>
 *   <li>Rounds of one campaign are never compared: one series id from one source, or one name from one
 *       organisation, on different days. On the same days they are compared like any others.</li>
 *   <li>Completed campaigns are not checked.</li>
 *   <li>They must share at least one area.</li>
 *   <li>They must share a day, or have at most windowDays between the end of one and the start of the other.</li>
 *   <li>Two settled campaigns (both Confirmed, or both Ongoing) with no shared day: nothing.</li>
 *   <li>Score = place 40 x shared / areas of the smaller campaign (so a small campaign inside a big one gets all 40)
 *       + dates 30 x shared days / days together (no shared day: windowDays + 1
 *       minus the gap, at least 1) + campaign type 30 when the types are the same, else 0. The weights are country
 *       settings.</li>
 *   <li>A flag from flagFromPct (60), "Strong match" from strongFromPct (80), else "Good match". The cut-offs are
 *       compared with the exact score, not a rounded one.</li>
 * </ol>
 */
public final class MatchEngine {

    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);
    private static final DateTimeFormatter DAY_MONTH = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH);

    private MatchEngine() {
    }

    /**
     * One campaign as the rules see it. Dates are its first and last day.
     *
     * @param campaignType its type code from the fixed list (for example SMC)
     * @param typeName     how the type is shown (for example "SMC" or "Bednet distribution")
     * @param origin       where it comes from (see {@link #origin}), for a series id
     * @param organisation who runs it, or null when not known; with the name it tells a team's own next round
     */
    public record Side(String name, String origin, String seriesId, SourceKind source, Stage ownerStage,
                       LocalDate firstDay, LocalDate lastDay, String campaignType, String typeName, String organisation) {

        public Side(String name, String origin, String seriesId, SourceKind source, Stage ownerStage,
                    LocalDate firstDay, LocalDate lastDay, String campaignType, String typeName) {
            this(name, origin, seriesId, source, ownerStage, firstDay, lastDay, campaignType, typeName, null);
        }
    }

    /** How much area the two share, counted at the level they are compared at. */
    public record Place(int shared, int together, int areasA, int areasB, String level, boolean rough) {
    }

    /** Country settings: window, cut-offs and the three weights (they add up to 100). */
    public record Settings(int windowDays, int flagFromPct, int strongFromPct, int placeWeight, int datesWeight,
                           int typeWeight) {

        public Settings(int windowDays, int flagFromPct, int strongFromPct) {
            this(windowDays, flagFromPct, strongFromPct, 40, 30, 30);
        }
    }

    public enum DatesMeet { PARTLY_OVERLAP, ONE_INSIDE_OTHER, EXACT_SAME, NO_SHARED_DAY }

    public enum Strength { STRONG, GOOD }

    /** Who has more room to change (rule 1 of the suggestions). */
    public enum Room { CAMPAIGN_A, CAMPAIGN_B, EITHER, NEITHER }

    /** How much of one campaign is shared with the other, in percent. */
    public record Share(int daysOverlapPct, int areasSharedPct) {
    }

    /** A raised flag and how it was worked out. Campaign A is the one being checked, B the other one. */
    public record Match(int score, double exactScore, Strength strength, boolean sameType, DatesMeet datesMeet,
                        double placePoints, double datesPoints, double typePoints,
                        Place place, int sharedDays, int daysTogether, int gapDays,
                        LocalDate overlapFirst, LocalDate overlapLast,
                        Stage stageA, Stage stageB, Room room, Share shareA, Share shareB,
                        List<String> suggestion, String calculation) {

        /** The only kind of flag in the sheet. */
        public String type() {
            return "OVERLAP";
        }

        public String reasonCode() {
            return datesMeet == DatesMeet.NO_SHARED_DAY ? "OVERLAP_DAYS_APART" : "OVERLAP_SHARED_DAYS";
        }

        public Map<String, Object> reasonParams() {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("score", score);
            p.put("strength", strength.name());
            p.put("sameType", sameType);
            p.put("datesMeet", datesMeet.name());
            p.put("sharedDays", sharedDays);
            p.put("gapDays", gapDays);
            p.put("sharedAreas", place.shared());
            p.put("areasTogether", place.together());
            p.put("areasOfSmaller", smallerOf(place));
            p.put("areaLevel", place.level());
            return p;
        }

        /** "Strong match (83%)", as the sheet's message to an owner starts. */
        public String headline() {
            return (strength == Strength.STRONG ? "Strong match" : "Good match") + " (" + score + "%)";
        }

        /** The sheet's message to one owner: the headline, then their own days, areas and type lines. */
        public List<String> messageFor(Share s) {
            return List.of(headline(),
                    datesMeet == DatesMeet.NO_SHARED_DAY
                            ? "Your dates do not overlap (" + gapDays + " days apart)"
                            : s.daysOverlapPct() + "% of your campaign's days overlap",
                    s.areasSharedPct() + "% of your areas are shared",
                    sameType ? "Your campaign type matches theirs" : "Your campaign types are different");
        }
    }

    /**
     * The flag for campaign A against campaign B on a day, or null when the rules raise nothing (also below the
     * cut-off: the campaigns still show on the calendar, but no flag is sent).
     */
    public static Match evaluate(Side a, Side b, Place place, Settings settings, LocalDate today) {
        // 1. rounds of one campaign
        if (sameCampaignSeries(a, b)) {
            return null;
        }
        Stage stageA = Stage.on(today, a.firstDay(), a.lastDay(), a.ownerStage());
        Stage stageB = Stage.on(today, b.firstDay(), b.lastDay(), b.ownerStage());
        // 2. completed campaigns are history
        if (stageA == Stage.COMPLETED || stageB == Stage.COMPLETED) {
            return null;
        }
        // 3. same area
        if (place.shared() <= 0 || smallerOf(place) <= 0) {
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
        // 5. both settled (both Confirmed, or both Ongoing) and no shared day: nothing to change
        if (shared == 0 && stageA == stageB && (stageA == Stage.CONFIRMED || stageA == Stage.ONGOING)) {
            return null;
        }
        // 6. score
        boolean sameType = a.campaignType() != null && a.campaignType().equalsIgnoreCase(b.campaignType());
        int smaller = smallerOf(place);
        double placePts = (double) settings.placeWeight() * place.shared() / smaller;
        int daysTogether = daysA + daysB - shared;
        double datesPts = shared > 0
                ? (double) settings.datesWeight() * shared / daysTogether
                : apartPoints(gap, settings.windowDays()) * settings.datesWeight() / 30.0;
        double typePts = sameType ? settings.typeWeight() : 0;
        double exact = placePts + datesPts + typePts;
        // 7. cut-off, on the exact score
        if (exact < settings.flagFromPct()) {
            return null;
        }
        Strength strength = exact >= settings.strongFromPct() ? Strength.STRONG : Strength.GOOD;
        int shown = (int) Math.round(exact);
        if (strength == Strength.GOOD && shown >= settings.strongFromPct()) {
            // 79.6 is a good match: never show it as 80%
            shown = settings.strongFromPct() - 1;
        }

        DatesMeet meet = shared == 0 ? DatesMeet.NO_SHARED_DAY
                : a.firstDay().equals(b.firstDay()) && a.lastDay().equals(b.lastDay()) ? DatesMeet.EXACT_SAME
                : (insideOf(a, b) || insideOf(b, a)) ? DatesMeet.ONE_INSIDE_OTHER : DatesMeet.PARTLY_OVERLAP;
        Room room = room(stageA, stageB);
        Share shareA = new Share(pct(shared, daysA), pct(place.shared(), place.areasA()));
        Share shareB = new Share(pct(shared, daysB), pct(place.shared(), place.areasB()));

        String calculation = String.format(Locale.ENGLISH,
                "Place %d x %d/%d = %s. Dates %s. Type %s. (%s+%s+%s) / 100 = %d%%.",
                settings.placeWeight(), place.shared(), smaller, num(placePts),
                shared > 0 ? settings.datesWeight() + " x " + shared + "/" + daysTogether + " = " + num(datesPts)
                        : settings.windowDays() == APART_MAX ? (settings.windowDays() + 1) + " - " + gap + " = " + num(datesPts)
                        : APART_MAX + " x (" + (settings.windowDays() + 1) + " - " + gap + ") / " + settings.windowDays()
                          + " = " + num(datesPts),
                sameType ? num(typePts) + " (same type)" : "0 (different types)",
                num(placePts), num(datesPts), num(typePts), shown);

        Match m = new Match(shown, round2(exact), strength, sameType, meet, round2(placePts), round2(datesPts),
                round2(typePts), place, shared, daysTogether, gap, shared > 0 ? overlapFirst : null,
                shared > 0 ? overlapLast : null, stageA, stageB, room, shareA, shareB, List.of(), calculation);
        return new Match(m.score(), m.exactScore(), m.strength(), m.sameType(), m.datesMeet(), m.placePoints(),
                m.datesPoints(), m.typePoints(), m.place(), m.sharedDays(), m.daysTogether(), m.gapDays(),
                m.overlapFirst(), m.overlapLast(), m.stageA(), m.stageB(), m.room(), m.shareA(), m.shareB(),
                suggestion(a, b, m), m.calculation());
    }

    /** The suggestion shown on the flag, line by line, in the sheet's words. */
    static List<String> suggestion(Side a, Side b, Match m) {
        List<String> lines = new ArrayList<>();
        boolean apart = m.datesMeet() == DatesMeet.NO_SHARED_DAY;
        if (apart) {
            lines.add("These two campaigns are in the same area, " + m.gapDays() + " days apart.");
        } else {
            String sharedDays = m.sharedDays() + " day" + (m.sharedDays() == 1 ? "" : "s") + ": "
                    + (m.overlapFirst().equals(m.overlapLast()) ? DATE.format(m.overlapFirst())
                    : DAY_MONTH.format(m.overlapFirst()) + " to " + DATE.format(m.overlapLast()));
            lines.add("These two campaigns are in the same area on the same days (" + sharedDays + ").");
        }
        lines.add(m.sameType()
                ? "Both campaigns are the same campaign type (" + a.typeName() + ")."
                : "The campaign types differ (" + a.typeName() + " and " + b.typeName() + ").");
        lines.add(apart
                ? "You may like to ask the other team if you can run one after the other, or work together."
                : "You may like to ask the other team how you can work together. You could share visits on those days, "
                  + "or run one after the other.");

        switch (m.room()) {
            case EITHER -> lines.add("Both campaigns are still being planned (they start on " + DATE.format(a.firstDay())
                    + " and " + DATE.format(b.firstDay()) + "), so either team can change. You may like to agree on "
                    + "dates and areas together. " + whereEither(a, b));
            case CAMPAIGN_A -> {
                lines.add(roomLine(a, m.stageA()));
                if (m.stageB() == Stage.ONGOING) {
                    lines.add(ongoingLine(b));
                }
            }
            case CAMPAIGN_B -> {
                lines.add(roomLine(b, m.stageB()));
                if (m.stageA() == Stage.ONGOING) {
                    lines.add(ongoingLine(a));
                }
            }
            case NEITHER -> {
                // both settled: a heads-up, no change suggested
            }
        }
        if (a.source() == SourceKind.HCM && b.source() == SourceKind.HCM) {
            lines.add("Both campaigns are in HCM. You may like to use the co-delivery template in HCM Console to set "
                    + "them up together.");
        }
        return lines;
    }

    private static String roomLine(Side s, Stage stage) {
        String state = stage == Stage.CONFIRMED
                ? s.name() + " is confirmed and starts on " + DATE.format(s.firstDay()) + ". It has more room to change than the other campaign."
                : s.name() + " is still being planned and starts on " + DATE.format(s.firstDay()) + ", so it can change more easily.";
        return state + " If you both agree, you may like to update its dates or areas so the two fit together. "
                + "You can do this in " + s.source().where + ".";
    }

    private static String ongoingLine(Side s) {
        return s.name() + " is ongoing and started on " + DATE.format(s.firstDay()) + ", so its dates stay the same.";
    }

    private static String whereEither(Side a, Side b) {
        if (a.source().where.equals(b.source().where)) {
            return switch (a.source()) {
                case HCM -> "You can do this in HCM.";
                case OTHER_PLATFORM -> "You can do this in each campaign's own platform.";
                case FILE, PAPER -> "You can do this in the calendar.";
            };
        }
        return a.name() + " can be changed in " + a.source().where + " and " + b.name() + " in " + b.source().where + ".";
    }

    static Room room(Stage a, Stage b) {
        // two planned campaigns: either team can change; two confirmed or two ongoing: a heads-up only
        if (a == Stage.PLANNED && b == Stage.PLANNED) {
            return Room.EITHER;
        }
        if (a.settled == b.settled) {
            return Room.NEITHER;
        }
        return a.settled < b.settled ? Room.CAMPAIGN_A : Room.CAMPAIGN_B;
    }

    /** Most dates points (of 30) for campaigns with no shared day: the sheet's "15 minus the gap" at a 1-day gap. */
    static final int APART_MAX = 14;

    /**
     * Dates points (of 30) for campaigns {@code gap} days apart with no shared day (Percentages: "15 minus the gap, at
     * least 1" for the 14-day window). Another window is scaled to the same range, so a wider window never gives more
     * than 14 points and the score never passes 100.
     */
    public static double apartPoints(int gap, int windowDays) {
        int window = Math.max(1, windowDays);
        return Math.max(1, (double) APART_MAX * (window + 1 - gap) / window);
    }

    /**
     * Areas of the smaller campaign, at the level they are compared at (Score parts 1): place is measured against
     * it, so a district campaign inside a region-wide one shares all of its area.
     */
    static int smallerOf(Place place) {
        return Math.min(place.areasA(), place.areasB());
    }

    /**
     * Rounds of one campaign: the same series id from the same source, or the same name from the same organisation,
     * on different days. Two that share a day are always compared: campaigns are often named after their type, so two
     * people of one organisation can well plan the same campaign on the same days without knowing it.
     */
    public static boolean sameCampaignSeries(Side a, Side b) {
        boolean shareADay = !a.firstDay().isAfter(b.lastDay()) && !b.firstDay().isAfter(a.lastDay());
        if (shareADay) {
            return false;
        }
        boolean sameSeries = notBlank(a.seriesId()) && notBlank(b.seriesId())
                && a.seriesId().trim().equalsIgnoreCase(b.seriesId().trim());
        return (sameSeries && a.origin() != null && a.origin().equals(b.origin()))
                || (sameText(a.organisation(), b.organisation()) && sameText(a.name(), b.name()));
    }

    /** The same words, upper or lower case and spacing ignored; false when either is missing. */
    private static boolean sameText(String a, String b) {
        return notBlank(a) && notBlank(b)
                && a.trim().replaceAll("\\s+", " ").equalsIgnoreCase(b.trim().replaceAll("\\s+", " "));
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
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

    /** Where a campaign comes from: the source system with its tenant. A series id means one series only within it. */
    public static String origin(String sourceSystem, String tenantId) {
        return notBlank(sourceSystem)
                ? sourceSystem.trim().toUpperCase(Locale.ROOT) + "|" + (tenantId == null ? "" : tenantId.trim()) : null;
    }
}
