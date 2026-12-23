package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.Builder;
import lombok.Value;

import java.util.List;

/** What was fetched from OpenStreetMap and saved as the country's area list. */
@Value
@Builder
@JsonInclude(JsonInclude.Include.NON_NULL)
public class AreaFetchResult {

    @JsonProperty("ResponseInfo")
    ResponseInfo responseInfo;
    String country;
    String countryCode;
    String source;
    /** Required by OpenStreetMap's licence wherever the names are shown. */
    String attribution;
    List<LevelCount> levels;
    /** Places saved, the country included. */
    int places;
    /** Places with the same name under the same parent, kept once. */
    int merged;
    /** Places without a name, left out. */
    int skipped;
    /** The level overlap checks run at for this country. */
    String checkLevel;
    List<String> notes;

    @Value
    @Builder
    public static class LevelCount {
        int level;
        String name;
        Integer adminLevel;
        int places;
    }
}
