package org.egov.fieldwatch.alerts;

import com.samskivert.mustache.Mustache;
import com.samskivert.mustache.Template;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.MailProperties;
import org.egov.fieldwatch.config.SummaryProperties;
import org.springframework.stereotype.Component;

/** Writes a summary as an email. The layout is templates/summary-mail.mustache, which escapes every value, and the look is fieldwatch.mail. */
@Component
class SummaryTemplate {
    /** One line with a number. */
    private record Line(String label, String value, String detail) {}

    private final Template template;
    private final MailProperties mail;
    private final int mostAreas;
    private final String link;
    private final ZoneId zone;

    SummaryTemplate(Mustache.Compiler compiler, MailProperties mail, SummaryProperties summary, AlertProperties alerts, FieldWatchProperties properties) {
        this.template = compiler.emptyStringIsFalse(true).loadTemplate("summary-mail");
        this.mail = mail;
        this.mostAreas = summary.areas();
        this.link = alerts.dashboardUrl().replaceAll("/+$", "") + "/";
        this.zone = properties.timezone();
    }

    String subject(SummaryMail summary) {
        return mail.banner().title() + " - " + title(summary) + ", " + format("d MMM", summary.slot()) + ": " + summary.counts().raised() + " new, "
                + summary.counts().open() + " open";
    }

    String html(SummaryMail summary) {
        List<Line> first = first(summary);
        return template.execute(Map.ofEntries(Map.entry("mail", mail), Map.entry("subject", subject(summary)), Map.entry("title", title(summary)),
                Map.entry("date", format("EEEE, d MMMM yyyy", summary.slot())), Map.entry("lead", lead(summary)), Map.entry("link", link),
                Map.entry("hasFirst", !first.isEmpty()), Map.entry("first", first), Map.entry("rows", rows(summary)),
                Map.entry("hasKinds", !summary.kinds().isEmpty()), Map.entry("kinds", summary.kinds())));
    }

    private String lead(SummaryMail summary) {
        SummaryMail.Counts counts = summary.counts();
        String areas = areas(summary);
        if (counts.mine() > 0) return flags(counts.mine(), "flag") + " in " + areas + (counts.mine() == 1 ? " is" : " are") + " waiting for your review.";
        if (counts.open() == 0) return "Every flag in " + areas + " has been handled.";
        if (counts.reported() > 0) return flags(counts.reported(), "flag") + " in " + areas + (counts.reported() == 1 ? " was" : " were") + " not handled in time.";
        return "Nothing was reported to you. The supervisors below you have " + flags(counts.below(), "open flag") + " in " + areas + ".";
    }

    private static List<Line> first(SummaryMail summary) {
        SummaryMail.Counts counts = summary.counts();
        return Stream.of(line("Past the deadline", counts.late()), line("Due before the next summary", counts.soon()),
                        line(summary.supervises() ? "Reported to you, not handled in time" : "Reported to your district supervisor, not handled in time", counts.reported()))
                .filter(line -> !line.value().equals("0")).toList();
    }

    private List<Line> rows(SummaryMail summary) {
        SummaryMail.Counts counts = summary.counts();
        return Stream.of(new Line(summary.areas().size() == 1 ? "Your area" : "Your areas", areas(summary), ""),
                summary.supervises() && counts.mine() == 0 ? null : line("Waiting for your review", counts.mine()),
                summary.supervises() ? line("With the supervisors below you", counts.below()) : null,
                new Line("New since " + format("d MMM, HH:mm", summary.since()), String.valueOf(counts.raised()),
                        detail(line("High", counts.high()), line("Medium", counts.medium()), line("Low", counts.low()))),
                new Line("Handled since then", String.valueOf(counts.handled()), detail(line("Closed", counts.closed()), line("Dismissed", counts.dismissed()))))
                .filter(line -> line != null).toList();
    }

    private static Line line(String label, long flags) {
        return new Line(label, String.valueOf(flags), "");
    }

    /** "High 2, Medium 5", never broken between a word and its number. What is 0 is left out. */
    private static String detail(Line... parts) {
        return Stream.of(parts).filter(p -> !p.value().equals("0")).map(p -> p.label() + "\u00a0" + p.value()).collect(Collectors.joining(", "));
    }

    private static String flags(long number, String name) {
        return number + " " + name + (number == 1 ? "" : "s");
    }

    private String areas(SummaryMail summary) {
        String some = summary.areas().stream().limit(mostAreas).collect(Collectors.joining(", "));
        int more = summary.areas().size() - mostAreas;
        return more > 0 ? some + " and " + more + " more" : some;
    }

    private String title(SummaryMail summary) {
        return summary.slot().atZone(zone).toLocalTime().isBefore(LocalTime.NOON) ? mail.text().morning() : mail.text().evening();
    }

    private String format(String pattern, Instant time) {
        return DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH).format(time.atZone(zone));
    }
}
