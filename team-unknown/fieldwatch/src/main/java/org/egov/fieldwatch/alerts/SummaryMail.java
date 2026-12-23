package org.egov.fieldwatch.alerts;

import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.web.util.HtmlUtils;

/**
 * One summary, as short and plain as the emails of HCM payments: a greeting, a few lines, the link and who sent it. It holds counts, rule
 * titles and the reader's own areas, never a worker, a GPS point or child data.
 */
record SummaryMail(Instant slot, Instant since, List<String> areas, Counts counts, List<Kind> kinds) {
    private static final int MOST_AREAS = 3;

    /**
     * raised, closed and dismissed: since the last summary. mine: open, and the reader may decide on it. The other open ones are still with the
     * supervisors below. late, soon and escalated count only mine: past the deadline, due before the next summary, and moved up a level.
     */
    record Counts(long raised, long high, long medium, long low, long open, long mine, long late, long soon, long escalated, long closed,
                  long dismissed) {
        long handled() {
            return closed + dismissed;
        }
    }

    /** New flags of one rule. */
    record Kind(String title, long flags) {}

    boolean isEmpty() {
        return counts.raised() == 0 && counts.open() == 0 && counts.handled() == 0;
    }

    String subject(ZoneId zone) {
        return "FieldWatch - " + title(zone) + ", " + format("d MMM", slot, zone) + ": " + counts.raised() + " new, " + counts.open() + " open";
    }

    /** @param dashboard its address, without a slash at the end */
    String body(ZoneId zone, String dashboard, String signature) {
        String link = HtmlUtils.htmlEscape(dashboard) + "/";
        String mostly = kinds.stream().map(k -> HtmlUtils.htmlEscape(k.title()) + " (" + k.flags() + ")").collect(Collectors.joining(", "));
        String first = Stream.of(part(counts.late(), "past the deadline"), part(counts.soon(), "due before the next summary"),
                part(counts.escalated(), "escalated")).filter(s -> !s.isEmpty()).collect(Collectors.joining(", "));
        return Stream.of("Dear Supervisor,", waiting(),
                "Since " + format("d MMM, HH:mm", since, zone) + ": " + bold(counts.raised()) + " new"
                        + detail(counts.raised(), "High", counts.high(), "Medium", counts.medium(), "Low", counts.low()) + " and " + bold(counts.handled())
                        + " handled" + detail(counts.handled(), "Closed", counts.closed(), "Dismissed", counts.dismissed()) + ".",
                mostly.isEmpty() ? "" : "Most new flags: " + mostly + ".",
                first.isEmpty() ? "" : "Please check first: " + first + ".",
                "A flag is a reason to check, not proof of wrongdoing.",
                "Please log in to <a href=\"" + link + "\">" + link + "</a> to take action.",
                "- " + HtmlUtils.htmlEscape(signature)).filter(s -> !s.isEmpty()).map(s -> "<p>" + s + "</p>").collect(Collectors.joining("\n"));
    }

    private String waiting() {
        long below = counts.open() - counts.mine();
        String mine = counts.mine() == 0 ? "No flag in " + bold(areaList()) + " is waiting for your review."
                : "You have " + bold(counts.mine()) + (counts.mine() == 1 ? " open flag in " : " open flags in ") + bold(areaList()) + " waiting for your review.";
        return below == 0 ? mine : mine + " " + bold(below) + (below == 1 ? " open flag is" : " open flags are") + " still with the supervisors below you.";
    }

    private String areaList() {
        String some = areas.stream().limit(MOST_AREAS).map(HtmlUtils::htmlEscape).collect(Collectors.joining(", "));
        return areas.size() > MOST_AREAS ? some + " and " + (areas.size() - MOST_AREAS) + " more" : some;
    }

    private static String bold(Object value) {
        return "<b>" + value + "</b>";
    }

    private static String part(long flags, String what) {
        return flags > 0 ? bold(flags) + " " + what : "";
    }

    /** " (High 3, Medium 6, Low 0)", from pairs of a name and a count. Nothing when there are none. */
    private static String detail(long total, Object... parts) {
        if (total == 0) return "";
        return Stream.iterate(0, i -> i < parts.length, i -> i + 2).map(i -> parts[i] + " " + parts[i + 1]).collect(Collectors.joining(", ", " (", ")"));
    }

    private String title(ZoneId zone) {
        return slot.atZone(zone).toLocalTime().isBefore(LocalTime.NOON) ? "Morning summary" : "Evening summary";
    }

    private static String format(String pattern, Instant time, ZoneId zone) {
        return DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH).format(time.atZone(zone));
    }
}
