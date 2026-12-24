package org.egov.hcm.report.core.config;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

public record Limits(
        @JsonProperty(required = true) Long warnRows,
        Long hardMaxRows,
        @JsonProperty(required = true) Integer previewSampleRows,
        @JsonProperty(required = true) Duration downloadLinkLifetime,
        @JsonProperty(required = true) Integer runExecutorThreads,
        Long aiDailyTokens,
        Integer aiSessionTurns,
        Double aiTenantMonthlyCostUsd) {

    public List<String> problems() {
        List<String> problems = new ArrayList<>();
        if (warnRows == null || warnRows < 1) problems.add("warnRows must be positive");
        if (hardMaxRows != null && warnRows != null && hardMaxRows < warnRows) problems.add("hardMaxRows must not be below warnRows");
        if (previewSampleRows == null || previewSampleRows < 1) problems.add("previewSampleRows must be positive");
        if (downloadLinkLifetime == null || !downloadLinkLifetime.isPositive()) problems.add("downloadLinkLifetime must be positive");
        if (runExecutorThreads == null || runExecutorThreads < 1) problems.add("runExecutorThreads must be positive");
        if (aiDailyTokens != null && aiDailyTokens < 0) problems.add("aiDailyTokens must not be negative");
        if (aiSessionTurns != null && aiSessionTurns < 0) problems.add("aiSessionTurns must not be negative");
        if (aiTenantMonthlyCostUsd != null && aiTenantMonthlyCostUsd < 0) problems.add("aiTenantMonthlyCostUsd must not be negative");
        return problems;
    }
}
