package org.egov.fieldwatch.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Limits and time windows of the engine. Every value is set in application.properties, under fieldwatch.tuning, and can be
 * changed there or with an environment variable, like any HCM service: fieldwatch.tuning.stock.lookback-days is
 * FIELDWATCH_TUNING_STOCK_LOOKBACKDAYS.
 *
 * @param hcm      reading HCM's own Postgres
 * @param engine   the engine's own clock and retries
 * @param stock    stock movements and what workers gave out
 * @param sync     when workers' phones synced
 * @param spot     where workers recorded their visits
 * @param ages     children whose age was changed before a dose
 * @param visit    visits of the campaign day and the days before
 * @param coverage children visited against the target
 * @param review   how long each severity may wait for a supervisor
 */
@ConfigurationProperties("fieldwatch.tuning")
public record TuningProperties(Hcm hcm, Engine engine, Stock stock, Sync sync, Spot spot, Ages ages, Visit visit, Coverage coverage,
                               Review review) {

    /**
     * @param poolSize          connections to HCM's database. All teams share it, so keep it small.
     * @param statementTimeout  longest time one read may take
     * @param socketTimeout     longer than statementTimeout, for a connection that was cut silently
     * @param idleTimeout       an unused connection is given back after this
     * @param connectionTimeout longest wait for a connection
     * @param fetchSize         rows fetched at a time
     * @param restAfterFailure  no read is sent for this long after a failed one
     */
    public record Hcm(int poolSize, Duration statementTimeout, Duration socketTimeout, Duration idleTimeout,
                      Duration connectionTimeout, int fetchSize, Duration restAfterFailure) {}

    /**
     * @param retryAfterFailure wait before loading the day again after a failed run
     * @param replayLength      the replay runs this long from the start of the campaign day, so late records still arrive
     */
    public record Engine(Duration retryAfterFailure, Duration replayLength) {}

    /**
     * @param lookbackDays     days before the campaign day from which stock movements are read
     * @param accountsPerQuery accounts read in one query for what workers gave out
     */
    public record Stock(int lookbackDays, int accountsPerQuery) {}

    /**
     * @param daysBefore       days before the campaign day from which arrivals are read, to know a worker's last sync before it
     * @param accountsPerQuery accounts read in one query
     */
    public record Sync(int daysBefore, int accountsPerQuery) {}

    /** @param accountsPerQuery accounts read in one query */
    public record Ages(int accountsPerQuery) {}

    /** @param accountsPerQuery accounts read in one query */
    public record Spot(int accountsPerQuery) {}

    /** @param daysBefore days before the campaign day read to find earlier records of the same cycle */
    public record Visit(int daysBefore) {}

    /**
     * @param timeToSync time after the campaign day for phones to sync before coverage is judged
     * @param daysBack   days looked back for the first day of the round. Rounds are about four weeks apart.
     * @param restDays   quiet days in a row that end the search for the round's first day
     * @param busyShare  a day is busy with at least 1/busyShare of the busiest day's records
     */
    public record Coverage(Duration timeToSync, int daysBack, int restDays, int busyShare) {}

    /**
     * @param high            time to start the review of a high flag
     * @param medium          time to start the review of a medium flag
     * @param highClose       time to close a high flag
     * @param mediumCloseDays a medium flag is due at midnight this many days after the day it was raised
     */
    public record Review(Duration high, Duration medium, Duration highClose, int mediumCloseDays) {}
}
