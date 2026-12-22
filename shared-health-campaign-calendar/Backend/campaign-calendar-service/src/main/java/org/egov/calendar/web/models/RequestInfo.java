package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;

/** DIGIT RequestInfo. Optional on every API of this service; the token is not checked yet. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class RequestInfo {
    private String apiId;
    private String ver;
    private Long ts;
    private String action;
    private String did;
    private String key;
    private String msgId;
    private String authToken;
    private Map<String, Object> userInfo;
}
