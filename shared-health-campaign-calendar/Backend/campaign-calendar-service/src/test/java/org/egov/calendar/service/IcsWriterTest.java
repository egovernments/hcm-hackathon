package org.egov.calendar.service;

import net.fortuna.ical4j.data.CalendarBuilder;
import net.fortuna.ical4j.model.Calendar;
import net.fortuna.ical4j.model.Component;
import net.fortuna.ical4j.model.component.VEvent;
import org.junit.jupiter.api.Test;

import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** The files we write are read back by ical4j, a separate and strict reader of the format. */
class IcsWriterTest {

    private static final Instant NOW = Instant.parse("2026-12-22T10:00:00Z");
    private static final long SAVED = Instant.parse("2026-12-01T00:00:00Z").toEpochMilli();

    private static Calendar parse(String ics) throws Exception {
        Calendar calendar = new CalendarBuilder().build(new StringReader(ics));
        calendar.validate();
        return calendar;
    }

    @Test
    void writesAllDayEventsThatAnIndependentReaderAccepts() throws Exception {
        String ics = IcsWriter.write("Health campaigns - MZ_NAMPULA_MOMA", List.of(
                new IcsWriter.Event("c1-1@campaign-calendar", LocalDate.of(2027, 2, 1), LocalDate.of(2027, 2, 5),
                        "SMC Round 1 (delivery 1 of 2)", "Type: SMC\nOrganisation: Ministry of Health",
                        "MZ_NAMPULA_MOMA, MZ_NAMPULA_ANGOCHE", false, SAVED),
                new IcsWriter.Event("c2-1@campaign-calendar", LocalDate.of(2027, 2, 3), LocalDate.of(2027, 2, 3),
                        "Polio NID", null, null, true, SAVED)), NOW, 6);

        Calendar calendar = parse(ics);
        List<VEvent> events = calendar.getComponents(Component.VEVENT);
        assertThat(events).hasSize(2);

        VEvent smc = events.get(0);
        assertThat(smc.getSummary().getValue()).isEqualTo("SMC Round 1 (delivery 1 of 2)");
        assertThat(smc.getStartDate().getValue()).isEqualTo("20270201");
        // the end is the day after the last day
        assertThat(smc.getEndDate().getValue()).isEqualTo("20270206");
        assertThat(smc.getDescription().getValue()).isEqualTo("Type: SMC\nOrganisation: Ministry of Health");
        assertThat(smc.getLocation().getValue()).isEqualTo("MZ_NAMPULA_MOMA, MZ_NAMPULA_ANGOCHE");
        assertThat(smc.getStatus().getValue()).isEqualTo("CONFIRMED");
        assertThat(smc.getUid().getValue()).isEqualTo("c1-1@campaign-calendar");

        VEvent polio = events.get(1);
        assertThat(polio.getStatus().getValue()).isEqualTo("CANCELLED");
        assertThat(polio.getEndDate().getValue()).isEqualTo("20270204");
    }

    @Test
    void specialCharactersSurviveTheRoundTrip() throws Exception {
        String tricky = "Polio; mop-up, phase 2 \\ \"Nampula\" – ⚠ வணக்கம் 😀\nsecond line";
        String ics = IcsWriter.write("Name, with; specials", List.of(new IcsWriter.Event("u1", LocalDate.of(2027, 1, 1),
                LocalDate.of(2027, 1, 1), tricky, tricky, tricky, false, SAVED)), NOW, 6);

        VEvent e = (VEvent) parse(ics).getComponents(Component.VEVENT).get(0);
        assertThat(e.getSummary().getValue()).isEqualTo(tricky);
        assertThat(e.getDescription().getValue()).isEqualTo(tricky);
    }

    @Test
    void longLinesAreSplitWithin75BytesWithoutBreakingCharacters() throws Exception {
        String longText = "வணக்கம் ".repeat(40) + "end";
        String ics = IcsWriter.write("x", List.of(new IcsWriter.Event("u1", LocalDate.of(2027, 1, 1),
                LocalDate.of(2027, 1, 1), longText, null, null, false, SAVED)), NOW, 6);

        for (String line : ics.split("\r\n")) {
            assertThat(line.getBytes(StandardCharsets.UTF_8).length).isLessThanOrEqualTo(75);
        }
        assertThat(ics).endsWith("END:VCALENDAR\r\n");
        VEvent e = (VEvent) parse(ics).getComponents(Component.VEVENT).get(0);
        assertThat(e.getSummary().getValue()).isEqualTo(longText);
    }

    @Test
    void sequenceGrowsWhenTheCampaignIsSavedAgain() throws Exception {
        String first = IcsWriter.write("x", List.of(new IcsWriter.Event("u1", LocalDate.of(2027, 1, 1),
                LocalDate.of(2027, 1, 1), "a", null, null, false, SAVED)), NOW, 6);
        String later = IcsWriter.write("x", List.of(new IcsWriter.Event("u1", LocalDate.of(2027, 1, 1),
                LocalDate.of(2027, 1, 1), "a", null, null, false, SAVED + 60_000)), NOW, 6);
        int s1 = ((VEvent) parse(first).getComponents(Component.VEVENT).get(0)).getSequence().getSequenceNo();
        int s2 = ((VEvent) parse(later).getComponents(Component.VEVENT).get(0)).getSequence().getSequenceNo();
        assertThat(s2).isGreaterThan(s1);
    }

    @Test
    void anEmptyFeedIsStillAValidCalendar() throws Exception {
        assertThat(parse(IcsWriter.write("Empty area", List.of(), NOW, 6)).getComponents(Component.VEVENT)).isEmpty();
    }

    @Test
    void anEventWhoseDatesTheFormatCannotHoldIsLeftOutAndTheRestStays() {
        String ics = IcsWriter.write("x", List.of(
                new IcsWriter.Event("ok", LocalDate.of(2027, 1, 1), LocalDate.of(2027, 1, 5), "Fine", null, null, false, 1L),
                new IcsWriter.Event("far", LocalDate.of(2027, 1, 1), LocalDate.of(9999, 12, 31), "Year 9999", null, null, false, 1L)),
                java.time.Instant.parse("2027-01-01T00:00:00Z"), 12);
        org.assertj.core.api.Assertions.assertThat(ics).contains("UID:ok").doesNotContain("UID:far")
                .contains("END:VCALENDAR");
    }
}
