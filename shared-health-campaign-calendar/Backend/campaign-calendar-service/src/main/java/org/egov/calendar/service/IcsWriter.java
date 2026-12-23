package org.egov.calendar.service;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.List;

/**
 * Writes calendar files (the .ics format that Google Calendar, Outlook and phone calendars read).
 * Each campaign becomes one all-day event, from its first to its last day.
 */
public final class IcsWriter {

    private static final String CRLF = "\r\n";
    private static final int MAX_LINE_BYTES = 75;
    private static final DateTimeFormatter DAY = DateTimeFormatter.BASIC_ISO_DATE;
    private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC);
    /** SEQUENCE counts seconds from this point, so it grows every time the campaign is saved. */
    private static final long SEQUENCE_START = Instant.parse("2026-01-01T00:00:00Z").getEpochSecond();

    private IcsWriter() {
    }

    /**
     * One calendar entry.
     *
     * @param uid          stays the same for the same campaign, so calendars update it instead of adding a copy
     * @param firstDay     first day of the period
     * @param lastDay      last day of the period (included)
     * @param cancelled    true makes calendars that already have it remove or strike it
     * @param lastModified when the campaign was last saved (epoch ms)
     */
    public record Event(String uid, LocalDate firstDay, LocalDate lastDay, String summary, String description,
                        String location, boolean cancelled, long lastModified) {
    }

    /**
     * @param name           calendar name shown in the calendar app
     * @param refreshHours   how often calendar apps are asked to fetch it again (a hint; apps may ignore it)
     */
    public static String write(String name, List<Event> events, Instant now, int refreshHours) {
        StringBuilder out = new StringBuilder();
        line(out, "BEGIN:VCALENDAR");
        line(out, "VERSION:2.0");
        line(out, "PRODID:-//eGov//Shared Health Campaign Calendar//EN");
        line(out, "CALSCALE:GREGORIAN");
        line(out, "METHOD:PUBLISH");
        line(out, "NAME:" + text(name));
        line(out, "X-WR-CALNAME:" + text(name));
        line(out, "REFRESH-INTERVAL;VALUE=DURATION:PT" + refreshHours + "H");
        line(out, "X-PUBLISHED-TTL:PT" + refreshHours + "H");
        String stamp = STAMP.format(now);
        for (Event e : events) {
            if (!printable(e)) {
                continue; // a date the format cannot hold must not break the whole file
            }
            line(out, "BEGIN:VEVENT");
            line(out, "UID:" + text(e.uid()));
            line(out, "DTSTAMP:" + stamp);
            line(out, "DTSTART;VALUE=DATE:" + DAY.format(e.firstDay()));
            // the end of an all-day event is the day after the last day
            line(out, "DTEND;VALUE=DATE:" + DAY.format(e.lastDay().plusDays(1)));
            line(out, "SUMMARY:" + text(e.summary()));
            if (e.description() != null && !e.description().isBlank()) {
                line(out, "DESCRIPTION:" + text(e.description()));
            }
            if (e.location() != null && !e.location().isBlank()) {
                line(out, "LOCATION:" + text(e.location()));
            }
            line(out, "STATUS:" + (e.cancelled() ? "CANCELLED" : "CONFIRMED"));
            // campaign days should not show the person as busy
            line(out, "TRANSP:TRANSPARENT");
            line(out, "SEQUENCE:" + Math.max(0, e.lastModified() / 1000 - SEQUENCE_START));
            line(out, "LAST-MODIFIED:" + STAMP.format(Instant.ofEpochMilli(e.lastModified())));
            line(out, "END:VEVENT");
        }
        line(out, "END:VCALENDAR");
        return out.toString();
    }

    /** Whether an event's days fit the format's four-digit years (the end written is the day after the last day). */
    static boolean printable(Event e) {
        return e.firstDay() != null && e.lastDay() != null && e.firstDay().getYear() >= 1 && e.lastDay().getYear() < 9999;
    }

    /** Escapes text the way the format requires: backslash, semicolon, comma and line breaks. */
    static String text(String value) {
        if (value == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '\\' -> sb.append("\\\\");
                case ';' -> sb.append("\\;");
                case ',' -> sb.append("\\,");
                case '\n' -> sb.append("\\n");
                case '\r' -> {
                    // dropped; \n already marks the line break
                }
                default -> {
                    if (c >= 0x20 || c == '\t') {
                        sb.append(c);
                    }
                }
            }
        }
        return sb.toString();
    }

    /**
     * Writes one line, split into pieces of at most 75 bytes as the format requires. Each extra piece starts
     * with a space. Characters are never cut in half.
     */
    static void line(StringBuilder out, String content) {
        int bytesOnLine = 0;
        int limit = MAX_LINE_BYTES;
        int i = 0;
        while (i < content.length()) {
            int codePoint = content.codePointAt(i);
            int size = new String(Character.toChars(codePoint)).getBytes(StandardCharsets.UTF_8).length;
            if (bytesOnLine + size > limit) {
                out.append(CRLF).append(' ');
                bytesOnLine = 1;
            }
            out.appendCodePoint(codePoint);
            bytesOnLine += size;
            i += Character.charCount(codePoint);
        }
        out.append(CRLF);
    }
}
