package org.egov.fieldwatch.engine;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/**
 * The replayed day and its clock. Rows live in memory only and are never written to disk.
 * All engine and API times come from now(), never from the system clock. A day that another day follows ends at midnight, and the clock
 * waits there until the next day is loaded. Its last late records arrive while the next day runs: late().
 * After the last day the clock goes on in real time, so review deadlines pass, while the rules keep looking at the end of the replay:
 * dataTime().
 */
@Component
public class CampaignDay {
    /**
     * What is loaded now. One object, so nobody ever sees the rows of one day with the clock of another.
     *
     * @param before the day before, until its last late records have been looked at, or null
     */
    private record Loaded(int place, List<Delivery> deliveries, Instant startedAt, Instant resumedAt, Loaded before) {
        Loaded without() {
            return new Loaded(place, deliveries, startedAt, resumedAt, null);
        }

        List<Delivery> arrivedBy(Instant time) {
            return deliveries.stream().filter(d -> !d.arrivedAt().isAfter(time)).toList();
        }
    }

    private final FieldWatchProperties properties;
    private final Duration replayLength;
    private final boolean clockGoesOn;
    private final List<LocalDate> nextDays;
    private volatile Loaded loaded;
    /** Null while the engine runs by itself. */
    private volatile Clock onDemand;
    private volatile Instant analysedUntil;

    /** The campaign clock of a campaign that is analysed on demand: it showed this time at that moment, and goes on from there. */
    private record Clock(Instant shows, Instant at) {}

    CampaignDay(FieldWatchProperties properties, TuningProperties tuning) {
        this.properties = properties;
        this.replayLength = tuning.engine().replayLength();
        this.clockGoesOn = tuning.engine().clockGoesOn();
        this.nextDays = tuning.engine().nextDays();
    }

    /** lastEvent: the newest entry in the audit trail, or null. The clock goes on from there, so it never runs backwards after a restart. */
    void load(List<Delivery> rows, Instant lastEvent) {
        Instant end = end();
        loaded = new Loaded(place(), List.copyOf(rows), Instant.now(), lastEvent == null || lastEvent.isBefore(end) ? end : lastEvent, null);
    }

    /** Goes on to the next day, which starts at its midnight. */
    void loadNext(List<Delivery> rows) {
        int next = place() + 1;
        loaded = new Loaded(next, List.copyOf(rows), Instant.now(), endOf(next), loaded.without());
    }

    /**
     * From now on somebody starts each analysis. Without a replay the clock begins when all records of the day are in, else at the start of the day.
     *
     * @param last what the clock showed before a restart, or null
     */
    void onDemand(Instant last) {
        Instant real = Instant.now(), first = properties.replaySpeed() <= 0 ? endOf(0) : startOf(properties.day());
        onDemand = new Clock(isLive(real) ? real : last != null ? last : first, real);
    }

    /** Without a replay, a campaign day that is not over has the real time: what arrived while the engine was down must be found at once. */
    private boolean isLive(Instant real) {
        return properties.replaySpeed() <= 0 && real.isBefore(endOf(0));
    }

    public boolean isOnDemand() {
        return onDemand != null;
    }

    /** An analysis looks at the records up to this time. Only the first one on a finished day may set the clock back, because no flag has a time yet. */
    void analysing(Instant until) {
        Instant now = now(), real = Instant.now();
        boolean mayGoBack = analysedUntil == null && !isLive(real);
        onDemand = new Clock(mayGoBack || until.isAfter(now) ? until : now, real);
    }

    /** The records of the campaign day up to this time are there. */
    void analysed(List<Delivery> rows, Instant until) {
        analysedUntil = until;
        loaded = new Loaded(0, List.copyOf(rows), Instant.now(), until, null);
    }

    /** The time up to which an analysis on demand has read, or null: nothing yet, or the engine runs by itself. */
    public Instant analysedUntil() {
        return analysedUntil;
    }

    /** What a rule sees when it runs at the given time. */
    RunContext context(List<Delivery> rows, LocalDate date, Instant time) {
        return new RunContext(rows.stream().filter(d -> !d.arrivedAt().isAfter(time)).toList(), properties.campaign(), time, date, properties.timezone());
    }

    /** What a rule sees when it looks at the day before once more, because the last record of that day has arrived. Null when there is nothing to do. */
    RunContext late(Instant time) {
        Loaded before = loaded.before();
        if (before == null) return null;
        LocalDate day = dayAt(before.place());
        Instant last = startOf(day).plus(replayLength);
        return time.isBefore(last) ? null : new RunContext(before.arrivedBy(last), properties.campaign(), last, day, properties.timezone());
    }

    /** The rules have seen the late records. */
    void lateIsDone() {
        loaded = loaded.without();
    }

    public boolean isLoaded() {
        return loaded != null;
    }

    /** The campaign day that is played now, or null when the engine has none. */
    public LocalDate day() {
        return dayAt(place());
    }

    /** Whether another day follows this one. */
    public boolean hasNext() {
        return place() < nextDays.size();
    }

    /** The day after this one. Only when there is one: hasNext(). */
    LocalDate next() {
        return dayAt(place() + 1);
    }

    /** The replay runs longer than the campaign day, so late records can still arrive. Another day starts at midnight. */
    Instant end() {
        return endOf(place());
    }

    /** From the start of a campaign day until the last record that belongs to it. */
    Duration replayLength() {
        return replayLength;
    }

    private int place() {
        Loaded now = loaded;
        return now == null ? 0 : now.place();
    }

    private LocalDate dayAt(int place) {
        return place == 0 ? properties.day() : nextDays.get(place - 1);
    }

    /** Midnight at the start of a day, in the campaign's own time zone. */
    Instant startOf(LocalDate day) {
        return day.atStartOfDay(properties.timezone()).toInstant();
    }

    private Instant endOf(int place) {
        return place < nextDays.size() ? startOf(dayAt(place).plusDays(1)) : startOf(dayAt(place)).plus(replayLength);
    }

    public Instant now() {
        if (properties.day() == null) return Instant.now();
        double speed = properties.replaySpeed();
        Clock asked = onDemand;
        if (asked != null) return notAhead(onDemandNow(asked, speed));
        Loaded on = loaded;
        if (on == null) return speed <= 0 ? endOf(0) : startOf(properties.day());
        boolean goesOn = clockGoesOn && on.place() == nextDays.size();
        Instant start = startOf(dayAt(on.place())), end = endOf(on.place());
        Duration elapsed = Duration.between(on.startedAt(), Instant.now());
        if (speed <= 0) return goesOn ? on.resumedAt().plus(elapsed) : end;
        Duration replay = Duration.ofMillis((long) (Duration.between(start, end).toMillis() / speed));
        if (elapsed.compareTo(replay) < 0) return start.plusMillis((long) (elapsed.toMillis() * speed));
        return goesOn ? end.plus(elapsed.minus(replay)) : end;
    }

    /** On the campaign day itself records are still coming, so an analysis must not mark a time as read that has not been yet. */
    static Instant notAhead(Instant time) {
        Instant real = Instant.now();
        return time.isAfter(real) ? real : time;
    }

    private Instant onDemandNow(Clock asked, double speed) {
        Duration elapsed = Duration.between(asked.at(), Instant.now()), left = Duration.between(asked.shows(), endOf(0));
        Duration replay = speed <= 0 || left.isNegative() ? Duration.ZERO : Duration.ofMillis((long) (left.toMillis() / speed));
        if (elapsed.compareTo(replay) < 0) return asked.shows().plusMillis((long) (elapsed.toMillis() * speed));
        Instant from = replay.isZero() ? asked.shows() : endOf(0);
        return clockGoesOn ? from.plus(elapsed.minus(replay)) : from;
    }

    /** The time up to which the rules see records: now, but never past the end of the replay. On demand: what the last analysis read. */
    public Instant dataTime() {
        if (analysedUntil != null) return analysedUntil;
        Instant now = now();
        return properties.day() != null && now.isAfter(end()) ? end() : now;
    }

    /** What a rule sees when it runs at the given time. */
    public RunContext context(Instant time) {
        return new RunContext(arrivedBy(time), properties.campaign(), time, day(), properties.timezone());
    }

    /** At speed 0 all flags of the day get the same time, so waiting times mean nothing. */
    public boolean standsStill() {
        return properties.day() != null && properties.replaySpeed() <= 0;
    }

    /** Only what the server had received by the given time. */
    public List<Delivery> arrivedBy(Instant time) {
        Loaded now = loaded;
        return now == null ? List.of() : now.arrivedBy(time);
    }
}
