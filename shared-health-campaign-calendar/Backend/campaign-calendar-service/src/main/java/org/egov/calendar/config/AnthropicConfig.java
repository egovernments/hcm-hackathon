package org.egov.calendar.config;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.util.StringUtils;

import java.time.Duration;

/** Claude client for place-name matching, created only when calendar.ai.enabled=true. */
@Configuration
@ConditionalOnProperty(prefix = "calendar.ai", name = "enabled", havingValue = "true")
public class AnthropicConfig {

    @Bean(destroyMethod = "close")
    public AnthropicClient anthropicClient(CalendarProperties properties) {
        CalendarProperties.Ai ai = properties.getAi();
        AnthropicOkHttpClient.Builder builder = AnthropicOkHttpClient.builder()
                .timeout(Duration.ofSeconds(ai.getTimeoutSeconds()))
                .maxRetries(ai.getMaxRetries());
        if (StringUtils.hasText(ai.getApiKey())) {
            builder.apiKey(ai.getApiKey());
        } else {
            // ANTHROPIC_API_KEY or an `ant auth login` profile
            builder.fromEnv();
        }
        return builder.build();
    }
}
