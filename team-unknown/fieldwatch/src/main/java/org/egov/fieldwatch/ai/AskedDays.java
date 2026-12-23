package org.egov.fieldwatch.ai;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.Month;
import java.time.MonthDay;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.IntStream;
import java.util.stream.Stream;

/**
 * Days named in a question, such as "12 June", "since 12 June" or "12 to 14 June". The engine reads them itself, because only it knows
 * the days of the campaign.
 *
 * @param first null for "until 12 June"
 * @param last  null for "since 12 June"
 */
record AskedDays(MonthDay first, MonthDay last) {
    /** Both ends included. */
    record Period(LocalDate from, LocalDate to) {
        static final Period ALWAYS = new Period(null, null);
    }

    private static final String DAY = "\\d{1,2})(?:st|nd|rd|th)?";
    private static final String MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?"
            + "|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
    /** A month counts only beside a number, because April, May and June are also names. */
    static final String PATTERN = "(?:(?<since>since|from|after)\\s+|(?<until>until|till|before|by)\\s+)?(?:(?:(?<day0>" + DAY + "\\s*(?:to|until|till|and|-)\\s*)?(?<day1>"
            + DAY + "\\s+(?:of\\s+)?(?<month1>" + MONTH + "|(?<month2>" + MONTH + "\\s+(?<day2>" + DAY + ")";

    private static final Pattern NEAR = Pattern.compile("\\b(yesterday|this week|last week|(?:last|past) (\\d{1,3}) days)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern WITH_TODAY = Pattern.compile("\\b(today|now|since|than|this week)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern EARLIER = Pattern.compile("\\b(until|till|before|by)\\b", Pattern.CASE_INSENSITIVE);

    /** Days counted back: ago 1 and days 1 is yesterday. */
    record Back(int days, int ago) {}

    /**
     * Plain words such as "yesterday" and "last week", which a small model mixes up. Empty when there are none, or when the question is not
     * that plain: then the AI's reading counts. "Today" is left to it too, because "what should I do today" is not about today's flags.
     */
    static Optional<Back> back(String question) {
        Matcher m = NEAR.matcher(question);
        if (EARLIER.matcher(question).find() || !m.find()) return Optional.empty();
        boolean withToday = WITH_TODAY.matcher(question).find();
        if (m.group(2) != null) return Optional.of(new Back(Math.max(1, Integer.parseInt(m.group(2))), 0));
        return Optional.of(switch (m.group(1).toLowerCase(Locale.ROOT)) {
            case "yesterday" -> withToday ? new Back(2, 0) : new Back(1, 1);
            case "last week" -> withToday ? new Back(14, 0) : new Back(7, 7);
            default -> question.toLowerCase(Locale.ROOT).contains("last week") ? new Back(14, 0) : new Back(7, 0);
        });
    }

    /** Empty for a day that does not exist, such as 31 June. */
    static Optional<AskedDays> read(Matcher m) {
        boolean dayFirst = m.group("day1") != null;
        String month = m.group(dayFirst ? "month1" : "month2").substring(0, 3).toUpperCase(Locale.ROOT);
        Month in = Stream.of(Month.values()).filter(x -> x.name().startsWith(month)).findFirst().orElseThrow();
        try {
            MonthDay last = MonthDay.of(in, Integer.parseInt(m.group(dayFirst ? "day1" : "day2")));
            if (m.group("day0") != null) return Optional.of(new AskedDays(MonthDay.of(in, Integer.parseInt(m.group("day0"))), last));
            return Optional.of(new AskedDays(m.group("until") != null ? null : last, m.group("since") != null ? null : last));
        } catch (DateTimeException e) {
            return Optional.empty();
        }
    }

    /** From the first to the last day that was named. The year is the one that brings a day closest to today. */
    static Period period(List<AskedDays> asked, LocalDate today) {
        List<LocalDate> days = asked.stream().flatMap(a -> Stream.of(a.first, a.last)).filter(Objects::nonNull).map(d -> near(d, today)).sorted().toList();
        LocalDate first = days.get(0), last = days.get(days.size() - 1);
        if (asked.size() > 1) return new Period(first, last);
        return new Period(asked.get(0).first == null ? LocalDate.EPOCH : first, asked.get(0).last == null && today.isAfter(first) ? today : last);
    }

    private static LocalDate near(MonthDay day, LocalDate today) {
        return IntStream.rangeClosed(-1, 1).mapToObj(y -> day.atYear(today.getYear() + y))
                .min((a, b) -> Long.compare(Math.abs(a.toEpochDay() - today.toEpochDay()), Math.abs(b.toEpochDay() - today.toEpochDay()))).orElseThrow();
    }
}
