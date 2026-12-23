package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class FlagBulkResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    /** All matches, not only the ones on this page. */
    @JsonProperty("TotalCount")
    private Long totalCount;

    /** Whether sortBy SUGGESTED can be asked for. */
    @JsonProperty("suggestedOrder")
    private boolean suggestedOrder;

    @JsonProperty("Flags")
    private List<Flag> flags;
}
