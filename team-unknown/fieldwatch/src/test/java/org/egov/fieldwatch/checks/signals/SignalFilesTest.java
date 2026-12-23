package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.TestSignals;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Subject;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;

/** A new measurement is one file. These tests write such files and run them, without any code of their own. */
class SignalFilesTest {
    private static final String REFUSALS = """
            code: worker_refusals
            description: Families that refused
            subject: WORKER
            params:
              - {name: at_least, description: Smallest number shown, min: 0, max: 100, default: 2}
            metrics:
              - {name: refusals, unit: families, min: 0, max: 1000}
            settings: {weight: 1}
            read:
              - name: refused
                sql: SELECT worker_ref(createdby) AS worker, 3 AS refusals FROM project_task WHERE tenantid = :tenant -- not :this
            measure: |
              SELECT worker, 'd1/b1/v1/' AS area, :now AS at, refusals * :weight AS refusals, jsonb_build_object('first_at', 0, 'note', 'a: b') AS evidence
              FROM jsonb_to_recordset(:refused::jsonb) AS r(worker text, refusals int) WHERE refusals >= :at_least
            """;

    private static SignalFile file(String yaml) throws IOException {
        return SignalFiles.read(new ByteArrayResource(yaml.getBytes(StandardCharsets.UTF_8)));
    }

    private static List<Reading> run(String yaml, Map<String, Object> params, String... rows) throws IOException {
        return TestSignals.readings(new ConfiguredSignal(file(yaml), TestSignals.giving(List.of(rows)), TestSignals.own()), params);
    }

    @Test
    void aNewMeasurementNeedsOnlyAFile() throws IOException {
        String row = "{\"worker\": \"W-0123456789\", \"refusals\": 3}";
        assertThat(run(REFUSALS, Map.of(), row)).singleElement().satisfies(r -> {
            assertThat(r.workerRef()).isEqualTo("W-0123456789");
            assertThat(r.metrics().get("refusals").value()).isEqualByComparingTo("3");
            assertThat(r.evidence()).isEqualTo(Map.of("first_at", "1970-01-01T00:00:00Z", "note", "a: b"));
        });
        assertThat(run(REFUSALS, Map.of("at_least", 4), row)).isEmpty();
    }

    @Test
    void everyRealFileCanRun() throws IOException {
        Resource[] files = new PathMatchingResourcePatternResolver().getResources("classpath:signals/*.yaml");
        assertThat(files).hasSizeGreaterThanOrEqualTo(4).allSatisfy(f -> assertThat(SignalFiles.read(f).code() + ".yaml").isEqualTo(f.getFilename()));
        assertThat(TestSignals.file("area_coverage").info().subject()).isEqualTo(Subject.AREA);
    }

    @Test
    void aRealIdNeverReachesAFlag() {
        assertThatThrownBy(() -> run(REFUSALS, Map.of(), "{\"worker\": \"8c1f-user-uuid\", \"refusals\": 3}")).hasMessageContaining("without worker_ref()");
    }

    @Test
    void refusesAFileThatCannotRun() {
        assertBroken(REFUSALS.replace("default: 2", "default: 200"), "The default of at_least must be a whole number from 0 to 100");
        assertBroken(REFUSALS.replace(":weight", ":wieght"), "measure uses :wieght, which has no value there");
        assertBroken(REFUSALS.replace("tenantid = :tenant", "tenantid = :now"), "read refused uses :now, which has no value there");
        assertBroken(REFUSALS.replace(">= :at_least", ">= :at_least; DELETE FROM flag"), "measure must be one SELECT, without a semicolon");
        assertBroken(REFUSALS.replace("name: refused", "name: at_least"), "The name at_least is used twice");
        assertBroken(REFUSALS.replace("{weight: 1}", "{salt: 1}"), "The name salt is used twice");
        assertBroken(REFUSALS.replace("name: refusals,", "name: missing_families,"), "measure does not give missing_families");
        assertBroken(REFUSALS.replace("subject: WORKER", ""), "subject must be WORKER or AREA");
        assertBroken(REFUSALS.replace("code: worker_refusals", "code: Worker Refusals"), "code must be a name such as worker_spots");
        assertBroken(REFUSALS.replace("measure: |", "mesure: |"), "cannot be read");
        assertBroken("code: empty", "read is missing");
        assertBroken("", "is empty");
    }

    private static void assertBroken(String yaml, String message) {
        assertThatThrownBy(() -> file(yaml)).isInstanceOf(IllegalStateException.class).hasMessageContaining(message);
    }
}
