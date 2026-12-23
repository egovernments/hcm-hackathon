package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;

/**
 * How a flag's match score was worked out (Niharika's sheet "Hackathon Cases"): place 40 + dates 30 + campaign
 * type 30 (the weights are country settings).
 * Campaign A is the one being checked (or, for a saved flag, the first in its campaigns list).
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class MatchDetail {
    /** True when both campaigns have the same campaign type (30 points), false when they differ (0). */
    private Boolean sameType;
    /** Each campaign's type, keyed by campaign id. */
    private Map<String, String> campaignTypes;
    /** PARTLY_OVERLAP, ONE_INSIDE_OTHER, EXACT_SAME or NO_SHARED_DAY. */
    private String datesMeet;
    /** The score before rounding; the cut-offs are compared with it (79.6 is a good match). */
    private Double exactScore;
    private Double placePoints;
    private Double datesPoints;
    private Double typePoints;
    /** e.g. "Place 40 x 1/1 = 40. Dates 30 x 3/7 = 12.86. Type 30 (same type). (40+12.86+30) / 100 = 83%." */
    private String calculation;
    private Integer sharedAreas;
    private Integer areasTogether;
    /** Areas of the smaller campaign: the place points are 40 x sharedAreas / areasOfSmaller. */
    private Integer areasOfSmaller;
    /** The level the areas were compared at, e.g. District or Village. */
    private String areaLevel;
    /** True when the area list had nothing finer, so the area match is rough. */
    private Boolean roughAreaMatch;
    private Integer sharedDays;
    private Integer daysTogether;
    private Integer gapDays;
    /** Stages on the day of the check: PLANNED, CONFIRMED, ONGOING. Keyed by campaign id. */
    private Map<String, String> stages;
    /** Who has more room to change: a campaign id, EITHER (both planned) or NEITHER (both settled). */
    private String moreRoomToChange;
    /** Where each campaign's dates are changed: HCM, its own platform or the calendar. Keyed by campaign id. */
    private Map<String, String> whereToChange;
    /** Each campaign's own percentages. Keyed by campaign id. */
    private Map<String, Share> shares;
    /** The message for each owner, line by line ("Strong match (83%)", "60% of your campaign's days overlap", ...). */
    private Map<String, List<String>> messages;
    /** The suggestion shown on the flag, line by line, in the overlap rules' words. */
    private List<String> suggestion;
    /** Short notes: dates not final, self-reported, rough area match. */
    private List<String> notes;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Share {
        private Integer daysOverlapPct;
        private Integer areasSharedPct;
    }
}
