package org.egov.hcm.report.core.run;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.EnumMap;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Schedule.EndReasonEnum;
import org.egov.hcm.report.model.ScheduleParameters;
import org.egov.hcm.report.model.ScheduleType;
import org.springframework.stereotype.Component;

@Component
public class ScheduleTiming {

    interface Validate {
        void check(ScheduleParameters parameters, Instant now);
    }

    interface Next {
        Optional<Instant> after(ScheduleParameters parameters, ZoneId zone, Instant after);
    }

    private record Entry(Validate validate, Next first, Next next) {

        static Entry repeating(Validate validate, Next next) {
            return new Entry(validate, next, next);
        }
    }

    public record EffectiveEnd(LocalDate date, EndReasonEnum reason) {
    }

    private static final Pattern TIME_OF_DAY = Pattern.compile("([01][0-9]|2[0-3]):[0-5][0-9]");

    private final Map<ScheduleType, Entry> entries = new EnumMap<>(ScheduleType.class);

    public ScheduleTiming() {
        entries.put(ScheduleType.NOW, new Entry((p, now) -> {
        }, (p, zone, now) -> Optional.of(now), (p, zone, after) -> Optional.empty()));
        entries.put(ScheduleType.ONCE, new Entry((p, now) -> {
            if (p.getRunAt() == null) {
                throw invalid("runAt", "ONCE needs runAt.");
            }
            if (!p.getRunAt().toInstant().isAfter(now)) {
                throw invalid("runAt", "runAt must be in the future.");
            }
        }, (p, zone, now) -> Optional.of(p.getRunAt().toInstant()), (p, zone, after) -> Optional.of(p.getRunAt().toInstant()).filter(run -> run.isAfter(after))));
        entries.put(ScheduleType.DAILY, Entry.repeating((p, now) -> timeOfDay(p), (p, zone, after) -> {
            LocalTime time = LocalTime.parse(p.getTimeOfDay());
            for (LocalDate day = localDate(after, zone);; day = day.plusDays(1)) {
                Instant run = at(day, time, zone);
                if (run.isAfter(after)) {
                    return Optional.of(run);
                }
            }
        }));
        entries.put(ScheduleType.WEEKLY, Entry.repeating((p, now) -> {
            timeOfDay(p);
            if (p.getWeekday() == null) {
                throw invalid("weekday", "WEEKLY needs weekday.");
            }
        }, (p, zone, after) -> {
            LocalTime time = LocalTime.parse(p.getTimeOfDay());
            DayOfWeek weekday = DayOfWeek.valueOf(p.getWeekday().getValue());
            for (LocalDate day = localDate(after, zone);; day = day.plusDays(1)) {
                if (day.getDayOfWeek() == weekday) {
                    Instant run = at(day, time, zone);
                    if (run.isAfter(after)) {
                        return Optional.of(run);
                    }
                }
            }
        }));
        entries.put(ScheduleType.MONTHLY, Entry.repeating((p, now) -> {
            timeOfDay(p);
            if (p.getDayOfMonth() == null || p.getDayOfMonth() < 1 || p.getDayOfMonth() > 31) {
                throw invalid("dayOfMonth", "MONTHLY needs dayOfMonth from 1 to 31.");
            }
        }, (p, zone, after) -> {
            LocalTime time = LocalTime.parse(p.getTimeOfDay());
            for (YearMonth month = YearMonth.from(localDate(after, zone));; month = month.plusMonths(1)) {
                Instant run = at(month.atDay(Math.min(p.getDayOfMonth(), month.lengthOfMonth())), time, zone);
                if (run.isAfter(after)) {
                    return Optional.of(run);
                }
            }
        }));
        for (ScheduleType type : ScheduleType.values()) {
            if (!entries.containsKey(type)) {
                throw new IllegalStateException("No timing entry for schedule type " + type);
            }
        }
    }

    public ZoneId zone(String timezone) {
        if (timezone == null || !ZoneId.getAvailableZoneIds().contains(timezone)) {
            throw invalid("timezone", "timezone must be an IANA timezone id.");
        }
        return ZoneId.of(timezone);
    }

    public void validate(ScheduleType type, ScheduleParameters parameters, String timezone, Instant now) {
        zone(timezone);
        entries.get(type).validate().check(parameters == null ? new ScheduleParameters() : parameters, now);
    }

    public Optional<Instant> first(ScheduleType type, ScheduleParameters parameters, ZoneId zone, Instant createdAt) {
        return entries.get(type).first().after(parameters, zone, createdAt);
    }

    public Optional<Instant> next(ScheduleType type, ScheduleParameters parameters, ZoneId zone, Instant after) {
        return entries.get(type).next().after(parameters, zone, after);
    }

    private static boolean endedBefore(LocalDate campaignEndDate, LocalDate day) {
        return campaignEndDate != null && campaignEndDate.isBefore(day);
    }

    public static void checkUserEndDate(LocalDate userEndDate, LocalDate campaignEndDate, LocalDate today, int afterEndDays) {
        if (endedBefore(campaignEndDate, today)) {
            LocalDate latest = today.plusDays(afterEndDays);
            if (userEndDate == null || userEndDate.isAfter(latest)) {
                throw new ReportException(ErrorCode.INVALID_REQUEST, "The request is not valid.",
                        "The campaign has ended. Choose an end date on or before " + latest + ".",
                        Map.of("field", "schedule.endDate", "campaignEndDate", campaignEndDate.toString(), "latestEndDate", latest.toString()));
            }
            return;
        }
        if (userEndDate != null && campaignEndDate != null && userEndDate.isAfter(campaignEndDate)) {
            throw new ReportException(ErrorCode.INVALID_REQUEST, "The request is not valid.",
                    "endDate must be on or before the campaign end date.", Map.of("field", "schedule.endDate", "campaignEndDate", campaignEndDate.toString()));
        }
    }

    public static Optional<EffectiveEnd> effectiveEnd(LocalDate userEndDate, LocalDate campaignEndDate, LocalDate createdOn) {
        if (userEndDate == null && campaignEndDate == null) {
            return Optional.empty();
        }
        if (userEndDate != null && (campaignEndDate == null || endedBefore(campaignEndDate, createdOn) || !userEndDate.isAfter(campaignEndDate))) {
            return Optional.of(new EffectiveEnd(userEndDate, EndReasonEnum.USER));
        }
        return Optional.of(new EffectiveEnd(campaignEndDate, EndReasonEnum.CAMPAIGN_END));
    }

    public static boolean pastEnd(Instant run, EffectiveEnd end, ZoneId zone) {
        return end != null && localDate(run, zone).isAfter(end.date());
    }

    private static LocalDate localDate(Instant instant, ZoneId zone) {
        return instant.atZone(zone).toLocalDate();
    }

    private static Instant at(LocalDate day, LocalTime time, ZoneId zone) {
        return ZonedDateTime.of(day, time, zone).toInstant();
    }

    private static void timeOfDay(ScheduleParameters p) {
        if (p.getTimeOfDay() == null || !TIME_OF_DAY.matcher(p.getTimeOfDay()).matches()) {
            throw invalid("timeOfDay", "timeOfDay must be a local time as HH:mm.");
        }
    }

    private static ReportException invalid(String field, String description) {
        return new ReportException(ErrorCode.INVALID_REQUEST, "The request is not valid.", description, Map.of("field", "schedule.parameters." + field));
    }
}
