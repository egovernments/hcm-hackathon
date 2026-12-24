package org.egov.fieldwatch.alerts;

import com.samskivert.mustache.Mustache;
import com.samskivert.mustache.Template;
import java.time.Duration;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Stream;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.MailProperties;
import org.egov.fieldwatch.store.Timers;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/** Writes the email about reported flags. It has the layout and the look of the daily summary. */
@Component
class ReportTemplate {
    private record Line(String label, String value, String detail) {}

    private record Item(String title, String detail, String link) {}

    private final Template template;
    private final MailProperties mail;
    private final Timers timers;
    private final String title;
    private final String penalty;
    private final int mostFlags;
    private final String link;
    private final DateTimeFormatter date;

    ReportTemplate(Mustache.Compiler compiler, MailProperties mail, Timers timers, AlertProperties alerts, FieldWatchProperties properties,
                   @Value("${fieldwatch.mail.report.title}") String title, @Value("${fieldwatch.mail.report.penalty}") String penalty) {
        this.template = compiler.emptyStringIsFalse(true).loadTemplate("summary-mail");
        this.mail = mail;
        this.timers = timers;
        this.title = title;
        this.penalty = penalty;
        this.mostFlags = alerts.linesPerDigest();
        this.link = alerts.dashboardUrl().replaceAll("/+$", "") + "/";
        ZoneId zone = properties.timezone();
        this.date = DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy, HH:mm", Locale.ENGLISH).withZone(zone);
    }

    String subject(ReportMail report) {
        return mail.banner().title() + " - " + (report.manager() ? "For your information: " : "") + title + ", " + flags(report.flags().size());
    }

    String html(ReportMail report) {
        List<Line> rows = Stream.of("high", "medium", "low").map(severity -> row(severity, report)).filter(row -> !row.value().equals("0")).toList();
        List<Item> items = report.flags().stream().limit(mostFlags).map(f -> new Item(f.title(), StringUtils.capitalize(f.severity()) + ", in " + f.area()
                + (f.supervisor() == null ? "" : ". Field supervisor: " + f.supervisor()), link + "flags/" + f.id())).toList();
        int more = report.flags().size() - items.size();
        return template.execute(Map.ofEntries(Map.entry("mail", mail), Map.entry("subject", subject(report)), Map.entry("title", title),
                Map.entry("date", date.format(report.at())), Map.entry("lead", lead(report)), Map.entry("link", link), Map.entry("showLink", true),
                Map.entry("hasFirst", false), Map.entry("hasKinds", false), Map.entry("rows", rows), Map.entry("hasItems", true), Map.entry("items", items),
                Map.entry("more", more > 0 ? "And " + more + " more on the dashboard." : ""), Map.entry("penalty", penalty)));
    }

    private Line row(String severity, ReportMail report) {
        long flags = report.flags().stream().filter(f -> f.severity().equals(severity)).count();
        Duration time = timers.review(severity);
        return new Line(StringUtils.capitalize(severity), String.valueOf(flags), time == null ? "" : "time limit " + length(time));
    }

    private static String lead(ReportMail report) {
        String late = "Field supervisors in your areas did not handle " + flags(report.flags().size()) + " in time.";
        return report.manager() ? "For your information: " + StringUtils.uncapitalize(late) + " The district supervisor was told as well."
                : late + " Please follow up with them.";
    }

    private static String flags(int number) {
        return number + (number == 1 ? " flag" : " flags");
    }

    /** In the largest unit that says enough: "30 seconds", "90 minutes", "12 hours", "3 days". */
    static String length(Duration time) {
        if (time.compareTo(Duration.ofMinutes(1)) < 0) return unit(time.toSeconds(), "second");
        if (time.compareTo(Duration.ofHours(2)) < 0) return unit(time.toMinutes(), "minute");
        return time.compareTo(Duration.ofHours(72)) < 0 ? unit(time.toHours(), "hour") : unit(time.toDays(), "day");
    }

    private static String unit(long number, String name) {
        return number + " " + name + (number == 1 ? "" : "s");
    }
}
