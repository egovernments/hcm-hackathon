package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * Fetch a country's area list from OpenStreetMap: {"countryCode": "NG", "levels"?: [{"adminLevel": 4, "name": "Province"},
 * {"adminLevel": 6, "name": "District"}], "refresh"?: false}.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
public class AreaFetchRequest {

    /** ISO 3166-1 two-letter code, for example NG. */
    private String countryCode;
    /** The OSM admin levels to read below the country, top first, with the name each gets in the calendar. */
    private List<Level> levels;
    /** Fetch again although the country was fetched before. */
    private boolean refresh;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Level {
        private Integer adminLevel;
        private String name;
    }
}
