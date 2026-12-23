package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;
import org.egov.fieldwatch.ai.Asker;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class QuestionBulkResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    /** Whether users may type a question of their own. That needs the AI agent; the ready-made ones do not. */
    @JsonProperty("typed")
    private boolean typed;

    @JsonProperty("Questions")
    private List<Asker.Suggestion> questions;
}
