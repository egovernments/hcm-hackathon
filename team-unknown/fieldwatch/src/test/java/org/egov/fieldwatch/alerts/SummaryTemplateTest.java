package org.egov.fieldwatch.alerts;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.samskivert.mustache.Mustache;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.MailProperties;
import org.egov.fieldwatch.config.SummaryProperties;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.mustache.MustacheResourceTemplateLoader;

class SummaryTemplateTest {
    private static final Instant SEVEN = Instant.parse("2026-01-15T01:30:00Z");

    private static SummaryTemplate template(String logo, String support, String note) {
        FieldWatchProperties properties = mock(FieldWatchProperties.class);
        when(properties.timezone()).thenReturn(ZoneId.of("Asia/Kolkata"));
        MailProperties mail = new MailProperties(new MailProperties.Banner("Watch & Care", logo, "Our logo", "#112233"),
                new MailProperties.Text("Good morning", "Good evening", "Hello,", "In short", "Do first", "By kind", "Go", note), "#445566", "#778899", support,
                "The Care Team", new MailProperties.Footer(logo, "Made-up Ministry", "No replies"));
        return new SummaryTemplate(Mustache.compiler().withLoader(new MustacheResourceTemplateLoader("classpath:/templates/", ".mustache")), mail,
                new SummaryProperties(true, List.of(), Duration.ofHours(6), 3, 3), new AlertProperties("https://watch.example.org//", List.of("high"), false, List.of(), 1, 1), properties);
    }

    private static SummaryMail summary(String... areas) {
        return new SummaryMail(SEVEN, SEVEN.minusSeconds(43200), List.of(areas), false, new SummaryMail.Counts(1, 1, 0, 0, 1, 1, 1, 0, 1, 0, 0),
                List.of(new SummaryMail.Kind("Visits < 1 minute", 1)));
    }

    @Test
    void theBannerTheHeadingsTheColoursAndTheFooterCanBeSet() {
        SummaryTemplate template = template("https://logo.example.org/a.png", "help@example.org", "Worth a look");
        assertThat(template.subject(summary("North"))).isEqualTo("Watch & Care - Good morning, 15 Jan: 1 new, 1 open");
        assertThat(template.html(summary("North"))).contains("Watch &amp; Care", "src=\"https://logo.example.org/a.png\"", "alt=\"Our logo\"", "background:#112233",
                "Good morning", "Hello,", "In short", "Do first", "By kind", ">Go</a>", "Worth a look", "color:#445566", "background:#778899", "mailto:help@example.org",
                "The Care Team", "Made-up Ministry", "No replies", "href=\"https://watch.example.org/\"").doesNotContain("{{");
    }

    @Test
    void withoutALogoANoteOrAHelpAddressThosePartsAreLeftOut() {
        assertThat(template("", "", "").html(summary("North"))).contains("Watch &amp; Care")
                .doesNotContain("<img", "<p style=\"margin:0 0 15px\">", "mailto:", "For any help", "|&nbsp;");
    }

    @Test
    void namesFromOutsideAreEscapedAndAtMostThreeAreasAreListed() {
        String html = template("", "", "").html(summary("<b>North</b>", "East", "South", "West", "Middle"));
        assertThat(html).contains("&lt;b&gt;North&lt;/b&gt;, East, South and 2 more", "Visits &lt; 1 minute").doesNotContain("<b>North", "West");
    }
}
