package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;
import org.egov.fieldwatch.api.CaseDto;

/** TotalCount and Cases follow the search. Lanes counts every heading, also those that were not asked for. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CaseBulkResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("TotalCount")
    private Long totalCount;

    @JsonProperty("Lanes")
    private List<CaseDto.LaneCount> lanes;

    @JsonProperty("Cases")
    private List<CaseDto.Case> cases;
}
