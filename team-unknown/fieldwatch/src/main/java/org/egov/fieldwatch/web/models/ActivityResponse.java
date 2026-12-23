package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.LocalDate;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;
import org.egov.fieldwatch.api.Dto;

/** The worker's day in hourly counts. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ActivityResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("Activity")
    private Activity activity;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @Schema(name = "DigitActivity")
    public static class Activity {
        private String workerRef;
        private String areaPath;
        private LocalDate day;
        private List<Dto.HourCount> hours;
        @Schema(description = Dto.USUAL_HELP)
        private List<Dto.HourCount> usualHours;
        private Long lastSyncAt;
        private List<Long> otherFlagIds;
        private List<OtherFlag> otherFlags;
    }

    /** Another flag of the same worker, and how it ended. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class OtherFlag {
        private Long id;
        private String title;
        private String status;
        private String reasonCode;
        private Long eventAt;
    }
}
