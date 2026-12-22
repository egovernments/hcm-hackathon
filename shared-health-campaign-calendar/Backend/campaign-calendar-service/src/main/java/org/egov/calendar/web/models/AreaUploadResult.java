package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/** What an HCM boundary file upload did. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonInclude(JsonInclude.Include.NON_NULL)
public class AreaUploadResult {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;
    private String hierarchyType;
    private List<String> countries;
    /** Level names from the file's first row, top level first. */
    private List<String> levels;
    /** Rows read, places now in the list from this file, and codes linked to them. */
    private int rows;
    private int areas;
    private int codes;
    /** Rows skipped: a blank name above the row's own level, or no code. */
    private int skippedRows;
    /** Places listed more than once under the same parent with different codes (they become one place). */
    private List<String> sameNameUnderSameParent;
}
