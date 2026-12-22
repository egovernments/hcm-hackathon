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
 * How a flag's match score was worked out ("Flagged_overlap_cases"): place 40 + dates 30 + interventions 30.
 * Campaign A is the one being checked (or, for a saved flag, the first in its campaigns list).
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class MatchDetail {
    /** COMBINABLE_PAIR or SAME_INTERVENTION. */
    private String kindOfPair;
    /** PARTLY_OVERLAP, ONE_INSIDE_OTHER or NO_SHARED_DAY. */
    private String datesMeet;
    private Double placePoints;
    private Double datesPoints;
    private Double interventionPoints;
    /** e.g. "Place 40 x 1/1 = 40. Dates 30 x 3/7 = 12.86. Intervention 30 x 2/2 = 30. (40+12.86+30) / 100 = 83%." */
    private String calculation;
    private Integer sharedAreas;
    private Integer areasTogether;
    /** The level the areas were compared at, e.g. District or Village. */
    private String areaLevel;
    /** True when the area list had nothing finer, so the area match is rough. */
    private Boolean roughAreaMatch;
    private Integer sharedDays;
    private Integer daysTogether;
    private Integer gapDays;
    private Integer interventionsPairingUp;
    private Integer interventionsTogether;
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
        private Integer interventionsPct;
    }
}
