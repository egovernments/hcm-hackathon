package org.egov.fieldwatch.config;

import com.fasterxml.jackson.core.StreamReadConstraints;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Stops reading a request after 64 KB. Our largest real one is about 2 KB, and sign-in is open to everyone. */
@Configuration
class JsonLimits {
    private static final int MAX_LENGTH = 64 * 1024;

    @Bean
    Jackson2ObjectMapperBuilderCustomizer smallRequestsOnly() {
        return builder -> builder.postConfigurer(mapper -> mapper.getFactory()
                .setStreamReadConstraints(StreamReadConstraints.builder().maxDocumentLength(MAX_LENGTH).build()));
    }
}
