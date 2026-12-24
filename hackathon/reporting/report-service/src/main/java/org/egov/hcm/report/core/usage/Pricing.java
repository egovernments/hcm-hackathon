package org.egov.hcm.report.core.usage;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import java.util.Map;
import org.egov.hcm.report.port.LlmPort.Usage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import org.springframework.validation.annotation.Validated;

@Component
@EnableConfigurationProperties(Pricing.Settings.class)
public class Pricing {

    @Validated
    @ConfigurationProperties("report.llm")
    public record Settings(@NotBlank String priceVersion, @NotNull Map<String, @Valid Price> prices) {
    }

    public record Price(@PositiveOrZero double input, @PositiveOrZero double output, @PositiveOrZero double cacheRead,
            @PositiveOrZero double cacheWrite) {
    }

    private static final Logger log = LoggerFactory.getLogger(Pricing.class);

    private final Settings settings;

    public Pricing(Settings settings) {
        this.settings = settings;
    }

    public String version() {
        return settings.priceVersion();
    }

    public long microUsd(Usage usage) {
        if (usage.model() == null) {
            return 0;
        }
        Price price = settings.prices().get(usage.model());
        if (price == null) {
            log.warn("no price for model={} cost recorded as 0", usage.model());
            return 0;
        }
        return Math.round(usage.inputTokens() * price.input() + usage.outputTokens() * price.output()
                + usage.cacheReadTokens() * price.cacheRead() + usage.cacheWriteTokens() * price.cacheWrite());
    }
}
