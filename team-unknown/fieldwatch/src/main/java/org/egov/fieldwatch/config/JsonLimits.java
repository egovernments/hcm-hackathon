package org.egov.fieldwatch.config;

import com.fasterxml.jackson.core.StreamReadConstraints;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.converter.yaml.MappingJackson2YamlHttpMessageConverter;
import org.springframework.util.unit.DataSize;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Stops reading a request after fieldwatch.max-request-size. Our largest real one is about 2 KB, and sign-in is open to everyone. */
@Configuration
class JsonLimits implements WebMvcConfigurer {
    @Bean
    Jackson2ObjectMapperBuilderCustomizer smallRequestsOnly(@Value("${fieldwatch.max-request-size}") DataSize maxLength) {
        return builder -> builder.postConfigurer(mapper -> mapper.getFactory()
                .setStreamReadConstraints(StreamReadConstraints.builder().maxDocumentLength(maxLength.toBytes()).build()));
    }

    /** JSON only. Spring also reads YAML when it finds the library, and then this limit does not count. */
    @Override
    public void extendMessageConverters(List<HttpMessageConverter<?>> converters) {
        converters.removeIf(MappingJackson2YamlHttpMessageConverter.class::isInstance);
    }
}
