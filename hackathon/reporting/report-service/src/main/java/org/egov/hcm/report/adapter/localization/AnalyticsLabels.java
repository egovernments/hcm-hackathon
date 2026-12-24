package org.egov.hcm.report.adapter.localization;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.egov.hcm.report.core.config.Messages;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.egov.hcm.report.port.AnalyticsStorePort.Caller;
import org.egov.hcm.report.port.AnalyticsStorePort.Lookup;
import org.egov.hcm.report.port.LocalizationPort;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import org.springframework.validation.annotation.Validated;

@Component
@EnableConfigurationProperties(AnalyticsLabels.Settings.class)
public class AnalyticsLabels implements LocalizationPort {

    @Validated
    @ConfigurationProperties("report.localization")
    public record Settings(
            @NotNull @Pattern(regexp = "[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)?") String table,
            @NotBlank String defaultLocale, @Min(1) int batchSize) {
    }

    private static final Logger log = LoggerFactory.getLogger(AnalyticsLabels.class);

    private final AnalyticsStorePort store;
    private final Settings settings;

    public AnalyticsLabels(AnalyticsStorePort store, Settings settings) {
        this.store = store;
        this.settings = settings;
        store.register(Lookup.LABELS, """
                SELECT code, argMax(value, last_modified_date) AS label
                FROM %s
                WHERE tenant_id = {tenant_id:String} AND locale = {locale:String} AND code IN {codes:Array(String)}
                  AND notEmpty(trimBoth(value))
                GROUP BY code""".formatted(settings.table()));
    }

    @Override
    public Map<String, String> labels(String tenantId, String locale, Collection<String> codes) {
        Map<String, String> labels = new LinkedHashMap<>();
        codes.forEach(code -> labels.put(code, code));
        String wanted = Objects.requireNonNullElse(locale, settings.defaultLocale());
        boolean up = fill(labels, tenantId, wanted, labels.keySet());
        addOurs(labels, wanted);
        if (!wanted.equals(settings.defaultLocale())) {
            if (up) {
                fill(labels, tenantId, settings.defaultLocale(), missing(labels));
            }
            addOurs(labels, settings.defaultLocale());
        }
        addOurs(labels, "en");
        return labels;
    }

    private boolean fill(Map<String, String> labels, String tenantId, String locale, Collection<String> codes) {
        try {
            labels.putAll(find(tenantId, locale, codes));
            return true;
        } catch (ReportException e) {
            if (e.code() != ErrorCode.ANALYTICS_UNAVAILABLE) {
                throw e;
            }
            log.warn("label source unavailable, codes are used code={}", e.code());
            return false;
        }
    }

    private static List<String> missing(Map<String, String> labels) {
        return labels.keySet().stream().filter(code -> labels.get(code).equals(code)).toList();
    }

    private static void addOurs(Map<String, String> labels, String locale) {
        Map<String, String> ours = Messages.of(locale);
        missing(labels).forEach(code -> labels.put(code, ours.getOrDefault(code, code)));
    }

    private Map<String, String> find(String tenantId, String locale, Collection<String> codes) {
        Map<String, String> found = new LinkedHashMap<>();
        List<String> all = List.copyOf(codes);
        for (int from = 0; from < all.size(); from += settings.batchSize()) {
            List<String> batch = all.subList(from, Math.min(from + settings.batchSize(), all.size()));
            store.lookup(Lookup.LABELS, new Caller(tenantId, null, null), Map.of("locale", locale, "codes", batch))
                    .forEach(row -> found.put(row.get("code").toString(), row.get("label").toString()));
        }
        return found;
    }
}
