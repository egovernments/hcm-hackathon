package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * "5 campaigns are running in Moma in February 2027" (overlap rules, step 12): many campaigns in one area in
 * one month, whether or not they pair up. No score and no suggestion.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonInclude(JsonInclude.Include.NON_NULL)
public class BusyAreaNotice {
    /** Area key (nigeria/plateau/jos north) or HCM code. */
    private String area;
    /** Nigeria / Plateau / Jos North, or the code. */
    private String areaName;
    /** YYYY-MM */
    private String month;
    private Integer campaigns;
    private List<String> campaignNames;
    private String message;
}
