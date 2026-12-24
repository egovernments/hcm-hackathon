package org.egov.fieldwatch.alerts;

import com.samskivert.mustache.Mustache;
import com.samskivert.mustache.Template;
import java.time.Duration;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.MailProperties;
import org.egov.fieldwatch.config.OverdueProperties;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/** Writes the email about overdue flags. It has the layout and the look of the daily summary. */
@Component
class OverdueTemplate {
    private record Line(String label, String value, String detail) {}

    private record Item(String title, String detail, String link) {}

    private final Template template;
    private final MailProperties mail;
    private final OverdueProperties settings;
    private final String link;
    private final DateTimeFormatter date;

    OverdueTemplate(Mustache.Compiler compiler, MailProperties mail, OverdueProperties settings, AlertProperties alerts, FieldWatchProperties properties) {
        this.template = compiler.emptyStringIsFalse(true).loadTemplate("summary-mail");
        this.mail = mail;
        this.settings = settings;
        this.link = alerts.dashboardUrl().replaceAll("/+$", "") + "/";
        ZoneId zone = properties.timezone();
        this.date = DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy, HH:mm", Locale.ENGLISH).withZone(zone);
    }

    String subject(OverdueMail overdue) {
        return mail.banner().title() + " - " + (overdue.manager() ? "For your information: " : "") + settings.title() + ": " + flags(overdue.total());
    }

    String html(OverdueMail overdue) {
        List<Line> rows = overdue.counts().stream()
                .map(c -> new Line(StringUtils.capitalize(c.severity()), String.valueOf(c.flags()), "open for " + length(settings.limit(c.severity())) + " or longer")).toList();
        List<Item> items = overdue.flags().stream().map(f -> new Item(f.title(),
                StringUtils.capitalize(f.severity()) + ", in " + f.area() + ", open for " + length(f.open())
                        + (f.supervisor() == null ? "" : ". Field supervisor: " + f.supervisor()), link + "flags/" + f.id())).toList();
        long more = overdue.total() - items.size();
        return template.execute(Map.ofEntries(Map.entry("mail", mail), Map.entry("subject", subject(overdue)), Map.entry("title", settings.title()),
                Map.entry("date", date.format(overdue.at())), Map.entry("lead", lead(overdue)), Map.entry("link", link), Map.entry("showLink", true),
                Map.entry("hasFirst", false), Map.entry("hasKinds", false), Map.entry("rows", rows), Map.entry("hasItems", true), Map.entry("items", items),
                Map.entry("more", more > 0 ? "And " + more + " more on the dashboard." : ""),
                Map.entry("penalty", overdue.manager() ? settings.penalty() : "")));
    }

    private static String lead(OverdueMail overdue) {
        String late = "Field supervisors in your areas have not finished " + flags(overdue.total()) + " in the time allowed.";
        return overdue.manager() ? "For your information: " + late.substring(0, 1).toLowerCase(Locale.ENGLISH) + late.substring(1)
                + " District supervisors get the same list for their own areas." : late + " Please follow up with them.";
    }

    private static String flags(long number) {
        return number + (number == 1 ? " flag" : " flags");
    }

    /** In the largest unit that says enough: "45 seconds", "90 minutes", "13 hours", "3 days". */
    static String length(Duration time) {
        if (time.compareTo(Duration.ofMinutes(1)) < 0) return unit(time.toSeconds(), "second");
        if (time.compareTo(Duration.ofHours(2)) < 0) return unit(time.toMinutes(), "minute");
        return time.compareTo(Duration.ofHours(72)) < 0 ? unit(time.toHours(), "hour") : unit(time.toDays(), "day");
    }

    private static String unit(long number, String name) {
        return number + " " + name + (number == 1 ? "" : "s");
    }
}
