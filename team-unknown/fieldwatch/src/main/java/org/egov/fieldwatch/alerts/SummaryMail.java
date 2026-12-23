package org.egov.fieldwatch.alerts;

import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;

/** The words of one summary. It holds counts, rule titles and area codes, never a worker, a name, a GPS point or child data. */
record SummaryMail(Instant slot, Instant since, List<String> areas, Counts counts, List<Kind> kinds) {
    private static final int MOST_AREAS = 3;

    /** late: past its deadline. soon: due before the next summary. closed and dismissed: since the last summary. */
    record Counts(long raised, long high, long medium, long low, long open, long late, long soon, long escalated, long closed, long dismissed) {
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
        return "FieldWatch " + name(zone) + " summary, " + format("d MMM", slot, zone) + ": " + counts.raised() + " new, " + counts.open() + " open";
    }

    String body(ZoneId zone, String dashboard) {
        StringBuilder text = new StringBuilder("Your areas: ").append(areas.stream().limit(MOST_AREAS).collect(Collectors.joining(", ")));
        if (areas.size() > MOST_AREAS) text.append(" and ").append(areas.size() - MOST_AREAS).append(" more");
        text.append("\n\nNew flags since ").append(format("d MMM, HH:mm", since, zone)).append(": ").append(counts.raised());
        if (counts.raised() > 0) {
            text.append("\n  High: ").append(counts.high()).append(", medium: ").append(counts.medium()).append(", low: ").append(counts.low());
        }
        kinds.forEach(k -> text.append("\n  - ").append(k.title()).append(": ").append(k.flags()));
        if (counts.handled() > 0) {
            text.append("\n\nHandled since then: ").append(counts.handled());
            line(text, "Closed", counts.closed());
            line(text, "Dismissed", counts.dismissed());
        }
        text.append("\n\nStill open: ").append(counts.open());
        line(text, "Past the deadline", counts.late());
        line(text, "Due before the next summary", counts.soon());
        line(text, "Escalated", counts.escalated());
        return text.append("\n\nOpen your flags: ").append(dashboard).append("/\n\nA flag is a reason to check, not proof of wrongdoing.").toString();
    }

    private static void line(StringBuilder text, String label, long flags) {
        if (flags > 0) text.append("\n  ").append(label).append(": ").append(flags);
    }

    private String name(ZoneId zone) {
        return slot.atZone(zone).toLocalTime().isBefore(LocalTime.NOON) ? "morning" : "evening";
    }

    private static String format(String pattern, Instant time, ZoneId zone) {
        return DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH).format(time.atZone(zone));
    }
}
