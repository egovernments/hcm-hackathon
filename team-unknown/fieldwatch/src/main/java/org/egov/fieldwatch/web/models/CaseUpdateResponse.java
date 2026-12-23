package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;
import org.egov.fieldwatch.api.CaseDto;

/** What happened to each flag that was sent, and the case as it is now. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CaseUpdateResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("Decided")
    private List<Long> decided;

    @JsonProperty("Skipped")
    private List<CaseDto.Skipped> skipped;

    @JsonProperty("TakenOut")
    private List<Long> takenOut;

    @JsonProperty("Case")
    private CaseDto.Case flagCase;
}
