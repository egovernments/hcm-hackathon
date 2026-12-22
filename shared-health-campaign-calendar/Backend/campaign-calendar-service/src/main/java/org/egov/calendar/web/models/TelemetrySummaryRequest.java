package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
public class TelemetrySummaryRequest {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;
    /** Country name or key. */
    private String country;
    /** Older name of country; still accepted. */
    private String tenantId;
    /** Epoch ms; default 30 days before toDate. */
    private Long fromDate;
    /** Epoch ms; default now. */
    private Long toDate;
}
