package org.egov.fieldwatch.api;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.AnalysisRunner;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.AnalysisStore;
import org.egov.fieldwatch.store.AnalysisStore.Analysis;
import org.egov.fieldwatch.store.AnalysisStore.Scope;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;

/** The Analyse button: starts an analysis and tells how far it is. */
@Service
public class AnalysisService {
    private static final int MANAGER_LEVEL = 3;

    private final FieldWatchProperties properties;
    private final CampaignDay day;
    private final AnalysisStore store;
    /** Null when the engine runs by itself. */
    private final AnalysisRunner runner;

    AnalysisService(FieldWatchProperties properties, CampaignDay day, AnalysisStore store, ObjectProvider<AnalysisRunner> runner) {
        this.properties = properties;
        this.day = day;
        this.store = store;
        this.runner = runner.getIfAvailable();
    }

    /** @param analysedUntil campaign time, or null when nothing was analysed */
    public record Current(boolean onDemand, boolean mayStart, Long runningId, Instant analysedUntil) {}

    public Analysis start(String tenant, String campaign, Scope scope, LocalDate fromDay, Instant until, Viewer viewer) {
        if (!properties.tenant().equals(tenant)) throw new ApiException(400, "TENANT_ID_INVALID", "This campaign belongs to another state.", "Analysis.tenantId");
        checkCampaign(campaign);
        if (runner == null) throw new ApiException(400, "ANALYSIS_AUTOMATIC", "This engine checks the records by itself, so there is nothing to start.");
        if (!runner.isReady()) throw new ApiException(503, "NOT_READY", "The campaign is still loading. Try again in a minute.");
        if (fromDay != null && (fromDay.isBefore(runner.firstDay()) || fromDay.isAfter(properties.day()))) {
            throw new ApiException(400, "INVALID_ENTITY", "Choose a day from " + runner.firstDay() + " to " + properties.day() + ".", "Analysis.fromDay");
        }
        Instant first = store.lastCompleted().map(Analysis::dataUntil).orElse(runner.earliest());
        if (until != null && (until.isBefore(first) || until.isAfter(runner.latest()))) {
            throw new ApiException(400, "INVALID_ENTITY", "Choose a time from " + first + " to " + runner.latest() + ".", "Analysis.dataUntil");
        }
        return runner.start(scope == null ? Scope.NEW : scope, fromDay, until, viewer.userId()).orElseThrow(() -> new ApiException(400, "ANALYSIS_RUNNING",
                "An analysis is running already.", store.open().map(a -> String.valueOf(a.id())).stream().toArray(String[]::new)));
    }

    public Current current(Viewer viewer) {
        Long running = store.open().map(Analysis::id).orElse(null);
        if (runner == null) return new Current(false, false, null, day.isLoaded() ? day.dataTime() : null);
        return new Current(true, running == null && runner.isReady() && seesCounts(viewer), running, store.lastCompleted().map(Analysis::dataUntil).orElse(null));
    }

    public List<Analysis> list(String campaign, Set<Long> ids, int limit, long offset) {
        checkCampaign(campaign);
        return store.list(ids, limit, offset);
    }

    public long count(Set<Long> ids) {
        return store.count(ids);
    }

    /** The counts cover the whole campaign, and a supervisor sees only their own areas. */
    public boolean seesCounts(Viewer viewer) {
        return viewer.assignments().stream().anyMatch(a -> a.level() >= MANAGER_LEVEL);
    }

    private void checkCampaign(String campaign) {
        if (!properties.campaign().equals(campaign)) {
            throw new ApiException(400, "NON_EXISTENT_ENTITY", "You are not signed in to this campaign.", "Analysis.campaignNumber");
        }
    }
}
