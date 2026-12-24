package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Stream;

/**
 * What one analysis reads. Times are those of HCM's server.
 *
 * @param from     everything up to here was read by an earlier analysis. Null: nothing was
 * @param until    records after this are left for the next analysis
 * @param accounts HCM accounts that hold the records of the workers with something new
 * @param workers  those workers, by their pseudonym
 * @param changed  whether anything is new, also something without a worker, such as a shipment between two stores
 */
public record Window(Instant from, Instant until, Set<String> accounts, Set<String> workers, boolean changed) {
    /** Whether rows read up to this time only miss what this analysis finds new. */
    public boolean follows(Instant time) {
        return from != null && time != null && !time.isBefore(from);
    }

    /** The rows there were, with those of the workers with new records replaced. An account can hold rows of other workers too: these stay as they were. */
    public <T> List<T> join(List<T> before, List<T> read, Function<T, String> worker) {
        return Stream.concat(before.stream().filter(r -> !workers.contains(worker.apply(r))), read.stream().filter(r -> workers.contains(worker.apply(r)))).toList();
    }
}
