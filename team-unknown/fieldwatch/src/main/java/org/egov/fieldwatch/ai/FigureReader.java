package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.ai.FigureFile.Figure;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.HcmDatabase;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Reads the numbers of the campaign from HCM and saves them for each area. HCM adds them up, so no single record comes here. */
@Slf4j
@Component
class FigureReader {
    /** What the SQL of a figure file gives. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    record Row(String figure, String area, long amount) {}

    private final Figures figures;
    private final FigureCounts counts;
    private final HcmDatabase hcm;
    private final CampaignDay day;
    private final FieldWatchProperties properties;
    private final ObjectMapper json;
    private final Duration every;
    // Its own thread: the checks and alerts must never wait for a number that somebody may ask about.
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> new Thread(r, "campaign-figures"));
    private Instant next = Instant.MIN;
    private volatile Instant readUntil;

    FigureReader(Figures figures, FigureCounts counts, HcmDatabase hcm, CampaignDay day, FieldWatchProperties properties, ObjectMapper json,
                 @Value("${fieldwatch.figures-every}") Duration every) {
        this.figures = figures;
        this.counts = counts;
        this.hcm = hcm;
        this.day = day;
        this.properties = properties;
        this.json = json;
        this.every = every;
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
    }

    /** Again from time to time while the campaign clock moves, because more records may have arrived. After a failed read too. */
    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void today() {
        Instant now = day.dataTime(); // stands still once the day is over, so a finished day is not read again and again
        if (!day.isLoaded() || !properties.hasSource() || now.equals(readUntil) || Instant.now().isBefore(next)) return;
        next = Instant.now().plus(every);
        worker.execute(() -> {
            if (read(properties.day(), now.toEpochMilli())) readUntil = now;
        });
    }

    /** Reads these days of the campaign where they are not saved yet. Stops at the first failure, because all teams share HCM's database. */
    void earlier(List<LocalDate> dates) {
        for (LocalDate date : dates) {
            if (!counts.isSaved(date, figures.all()) && !read(date, (Long) hcm.timesOf(date).get("replay_end"))) return;
        }
    }

    /** False when a read failed. */
    boolean read(LocalDate date, long until) {
        try {
            Map<String, Object> values = new HashMap<>(hcm.timesOf(date));
            List<Map.Entry<String, String>> areas = List.copyOf(hcm.areas().entrySet());
            values.put("projects", areas.stream().map(Map.Entry::getKey).toArray(String[]::new));
            values.put("area_paths", areas.stream().map(Map.Entry::getValue).toArray(String[]::new));
            values.put("read_until", until);
            for (FigureFile file : figures.files()) {
                int accounts = file.accountsPerQuery() == null ? HcmDatabase.ALL : file.accountsPerQuery();
                List<Row> rows = hcm.rows(file.sql(), accounts, values).stream().map(this::row).toList();
                counts.save(date, file.figures().stream().map(Figure::code).toList(), rows);
            }
            return true;
        } catch (RuntimeException e) {
            // Only the kind of error: its text could hold data.
            log.warn("The campaign's numbers could not be read: {}", NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
            return false;
        }
    }

    private Row row(String text) {
        try {
            return json.readValue(text, Row.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("A figure file gives a row without figure, area and amount");
        }
    }
}
