package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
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
    private final FigureProperties settings;
    // Its own thread: the checks and alerts must never wait for a number that somebody may ask about.
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> new Thread(r, "campaign-figures"));
    private Instant next = Instant.MIN;
    private volatile Instant readUntil;
    private volatile LocalDate reading;
    private volatile boolean hasAll;
    private Map<String, String> lastAreas;

    FigureReader(Figures figures, FigureCounts counts, HcmDatabase hcm, CampaignDay day, FieldWatchProperties properties, ObjectMapper json,
                 FigureProperties settings) {
        this.figures = figures;
        this.counts = counts;
        this.hcm = hcm;
        this.day = day;
        this.properties = properties;
        this.json = json;
        this.settings = settings;
    }

    @PreDestroy
    void stop() {
        worker.shutdownNow();
    }

    /**
     * First the loaded day, again from time to time while its records still arrive. Then once each earlier day of this campaign and the days of the
     * one before it. What failed is tried again later.
     */
    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void read() {
        Instant now = day.dataTime(); // stands still once the day is over, so a finished day is not read again and again
        LocalDate today = day.day();
        boolean isRead = now.equals(readUntil);
        if (!day.isLoaded() || !properties.hasSource() || isRead && hasAll || Instant.now().isBefore(next)) return;
        next = Instant.now().plus(settings.every());
        worker.execute(() -> {
            LocalDate before = reading;
            if (before != null && !before.equals(today)) { // the replay went on, so the day before gets its last records
                if (!read(properties.campaign(), before, (Long) hcm.timesOf(before).get("replay_end"))) return;
                hasAll = false;
            }
            reading = today;
            if (!isRead && !read(properties.campaign(), today, now.toEpochMilli())) return;
            readUntil = now;
            hasAll = earlier(properties.campaign(), today.minusDays(1), settings.days() - 1)
                    && (!settings.hasLast() || earlier(settings.lastCampaign(), settings.lastDay(), settings.days()));
        });
    }

    /** Reads the days that are not saved yet, newest first. Stops at the first failure, because all teams share HCM's database. */
    private boolean earlier(String campaign, LocalDate last, int days) {
        for (LocalDate date = last; date.isAfter(last.minusDays(days)); date = date.minusDays(1)) {
            if (!counts.isSaved(campaign, date, figures.all()) && !read(campaign, date, (Long) hcm.timesOf(date).get("replay_end"))) return false;
        }
        return true;
    }

    /** False when a read failed. */
    boolean read(String campaign, LocalDate date, long until) {
        try {
            Map<String, Object> values = new HashMap<>(hcm.timesOf(date));
            List<Map.Entry<String, String>> areas = List.copyOf(areasOf(campaign).entrySet());
            values.put("campaign", campaign);
            values.put("projects", areas.stream().map(Map.Entry::getKey).toArray(String[]::new));
            values.put("area_paths", areas.stream().map(Map.Entry::getValue).toArray(String[]::new));
            values.put("read_until", until);
            for (FigureFile file : figures.files()) {
                int accounts = file.accountsPerQuery() == null ? HcmDatabase.ALL : file.accountsPerQuery();
                List<Row> rows = hcm.rows(file.sql(), accounts, values).stream().map(this::row).toList();
                counts.save(campaign, date, file.figures().stream().map(Figure::code).toList(), rows);
            }
            return true;
        } catch (RuntimeException e) {
            // Only the kind of error: its text could hold data.
            log.warn("The numbers of {} campaign could not be read: {}", campaign.equals(properties.campaign()) ? "this" : "the last",
                    NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
            return false;
        }
    }

    private Map<String, String> areasOf(String campaign) {
        if (campaign.equals(properties.campaign())) return hcm.areas();
        if (lastAreas == null) lastAreas = hcm.areasOf(campaign);
        return lastAreas;
    }

    private Row row(String text) {
        try {
            return json.readValue(text, Row.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("A figure file gives a row without figure, area and amount");
        }
    }
}
