package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** A place in the area list. {@code key} is its name path and never changes between clusters. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonInclude(JsonInclude.Include.NON_NULL)
public class AreaInfo {
    /** e.g. nigeria/plateau/bassa */
    private String key;
    /** e.g. Bassa */
    private String name;
    /** 1 = country, 2 = the level under it, ... */
    private Integer level;
    /** e.g. District */
    private String levelName;
    /** e.g. Nigeria / Plateau / Bassa */
    private String path;
}
