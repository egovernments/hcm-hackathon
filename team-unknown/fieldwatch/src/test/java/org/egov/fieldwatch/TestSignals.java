package org.egov.fieldwatch;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.checks.SignalInput;
import org.egov.fieldwatch.checks.signals.ConfiguredSignal;
import org.egov.fieldwatch.checks.signals.SignalFile;
import org.egov.fieldwatch.checks.signals.SignalFiles;
import org.egov.fieldwatch.engine.HcmDatabase;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.simple.JdbcClient;

/** The real files of resources/signals, for tests without Spring. The measure part runs in one small Postgres for all of these tests. */
public final class TestSignals {
    private static JdbcClient own;

    private TestSignals() {}

    public static SignalFile file(String code) {
        try {
            return SignalFiles.read(new ClassPathResource("signals/" + code + ".yaml"));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public static synchronized JdbcClient own() {
        try {
            if (own == null) own = JdbcClient.create(EmbeddedPostgres.start().getPostgresDatabase());
            return own;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** The signal on this HCM database. */
    public static ConfiguredSignal on(HcmDatabase hcm, String code) {
        return new ConfiguredSignal(file(code), hcm, own());
    }

    /** An HCM database that gives these rows, one list for each read of the file. */
    @SafeVarargs
    public static HcmDatabase giving(List<String>... reads) {
        HcmDatabase hcm = mock(HcmDatabase.class);
        Iterator<List<String>> next = Arrays.asList(reads).iterator();
        when(hcm.rows(any(), anyInt(), any())).thenAnswer(call -> next.next());
        return hcm;
    }

    /** What the signal measures on 15 January 2026 in India, two days after the day began. */
    public static List<Reading> readings(Signal signal, Map<String, Object> params) {
        RunContext late = new RunContext(List.of(), "CMP-1", Instant.parse("2026-01-16T18:30:00Z"), LocalDate.of(2026, 1, 15), ZoneId.of("Asia/Kolkata"));
        return signal.read(new SignalInput(late, Rule.builder().signal(signal.info().code()).params(params).build(), signal.info()));
    }
}
