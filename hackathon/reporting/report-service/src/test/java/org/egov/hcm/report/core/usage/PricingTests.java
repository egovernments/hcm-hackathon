package org.egov.hcm.report.core.usage;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.egov.hcm.report.core.usage.Pricing.Price;
import org.egov.hcm.report.core.usage.Pricing.Settings;
import org.egov.hcm.report.port.LlmPort.Usage;
import org.junit.jupiter.api.Test;

class PricingTests {

    final Pricing pricing = new Pricing(new Settings("test-prices-1", Map.of("model-a", new Price(3, 15, 0.3, 3.75))));

    @Test
    void costIsTokensTimesThePricePerMillionInMillionthsOfADollar() {
        assertThat(pricing.microUsd(new Usage("model-a", 1_000_000, 0, 0, 0, false))).isEqualTo(3_000_000);
        assertThat(pricing.microUsd(new Usage("model-a", 100, 10, 1000, 20, false))).isEqualTo(300 + 150 + 300 + 75);
        assertThat(pricing.version()).isEqualTo("test-prices-1");
    }

    @Test
    void anUnknownOrMissingModelCostsNothing() {
        assertThat(pricing.microUsd(new Usage("model-z", 1000, 1000, 0, 0, false))).isZero();
        assertThat(pricing.microUsd(Usage.NONE)).isZero();
    }
}
