package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * One step of what happens during a campaign, told by the campaign team: for example 14-18 Dec "Vaccination at
 * health centres". Mostly for non-digital campaigns, which no other system describes.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CampaignActivity {
    /** First day, epoch milliseconds. Saved as the start of that day. */
    private Long startDate;
    /** Last day, epoch milliseconds. Saved as the end of that day. */
    private Long endDate;
    /** What happens, in a few words (at most 200 characters). */
    private String what;
}
