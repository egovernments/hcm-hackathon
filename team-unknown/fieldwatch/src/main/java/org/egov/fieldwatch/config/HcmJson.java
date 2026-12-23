package org.egov.fieldwatch.config;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import org.egov.common.contract.models.AuditDetails;
import org.egov.common.contract.request.PlainAccessRequest;
import org.egov.common.contract.request.RequestInfo;
import org.egov.common.contract.request.Role;
import org.egov.common.contract.request.User;
import org.egov.common.contract.response.ResponseInfo;
import org.egov.tracer.model.Error;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** The shared HCM classes keep their own field names and take unknown fields, although our old calls use snake_case and refuse them. */
@Configuration
class HcmJson {
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @JsonIgnoreProperties(ignoreUnknown = true)
    interface Names {}

    @Bean
    Jackson2ObjectMapperBuilderCustomizer hcmFieldNames() {
        return builder -> {
            for (Class<?> shared : new Class<?>[] {RequestInfo.class, PlainAccessRequest.class, User.class, Role.class, ResponseInfo.class,
                    AuditDetails.class, Error.class}) {
                builder.mixIn(shared, Names.class);
            }
        };
    }
}
