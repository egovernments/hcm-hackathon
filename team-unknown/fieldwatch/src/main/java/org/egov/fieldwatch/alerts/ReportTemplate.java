package org.egov.fieldwatch.alerts;

import com.samskivert.mustache.Mustache;
import com.samskivert.mustache.Template;
import java.math.BigDecimal;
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

/** Writes the emails about new and about reported flags. They have the layout and the look of the daily summary. */
@Component
class ReportTemplate {
    private record Line(String label, String value, String detail) {}

    private record Item(String title, String detail, String link) {}

    private static final String TO_CHECK = "Flags to check";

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
        if (report.isNew()) return mail.banner().title() + " - " + toCheck(report) + " to check";
        return mail.banner().title() + " - " + (report.isForManager() ? "For your information: " : "") + title + ", " + flags(report.flags().size());
    }

    String html(ReportMail report) {
        // A new flag needs few words: which one, where, and the link.
        List<Line> rows = report.isNew() ? List.of() : Stream.of("high", "medium", "low").map(severity -> row(severity, report)).filter(row -> !row.value().equals("0")).toList();
        List<Item> items = report.flags().stream().limit(mostFlags).map(f -> new Item(f.title(), detail(f, report.isNew()),
                link + "flags/" + f.id())).toList();
        int more = report.flags().size() - items.size();
        return template.execute(Map.ofEntries(Map.entry("mail", mail), Map.entry("subject", subject(report)), Map.entry("title", report.isNew() ? TO_CHECK : title),
                Map.entry("date", date.format(report.at())), Map.entry("lead", lead(report)), Map.entry("link", link), Map.entry("showLink", true),
                Map.entry("hasFirst", false), Map.entry("hasKinds", false), Map.entry("rows", rows), Map.entry("hasItems", true), Map.entry("items", items),
                Map.entry("more", more > 0 ? "And " + more + " more on the dashboard." : ""), Map.entry("penalty", report.isNew() ? "" : penalty)));
    }

    private Line row(String severity, ReportMail report) {
        long flags = report.flags().stream().filter(f -> f.severity().equals(severity)).count();
        Duration time = timers.review(severity);
        return new Line(StringUtils.capitalize(severity), String.valueOf(flags), time == null ? "" : "time limit " + length(time));
    }

    private static String detail(ReportMail.Flag flag, boolean isNew) {
        String where = StringUtils.capitalize(flag.severity()) + ", in " + flag.area();
        if (isNew) return where + ". Measured " + plain(flag.measured()) + ", limit " + plain(flag.threshold());
        return where + (flag.supervisor() == null ? "" : ". Field supervisor: " + flag.supervisor());
    }

    private static String plain(BigDecimal value) {
        return value.stripTrailingZeros().toPlainString();
    }

    /** "1 high priority flag", or "3 flags" when there are others among them. */
    private static String toCheck(ReportMail report) {
        int number = report.flags().size();
        return report.flags().stream().allMatch(f -> f.severity().equals("high")) ? number + " high priority" + flags(number).substring(String.valueOf(number).length())
                : flags(number);
    }

    private static String lead(ReportMail report) {
        if (report.isNew()) return toCheck(report) + " in your areas " + (report.flags().size() == 1 ? "needs" : "need") + " your check.";
        String late = "Field supervisors in your areas did not handle " + flags(report.flags().size()) + " in time.";
        return report.isForManager() ? "For your information: " + StringUtils.uncapitalize(late) + " The district supervisor was told as well."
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
