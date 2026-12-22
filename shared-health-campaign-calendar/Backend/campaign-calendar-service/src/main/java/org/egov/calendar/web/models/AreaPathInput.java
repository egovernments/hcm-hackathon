package org.egov.calendar.web.models;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * A place given by its names, top level first: ["Nigeria", "Plateau", "Bassa"]. Levels in between may be left
 * out when the name is unique ("Nigeria", "Jos North"); a repeated name needs its parent ("Plateau", "Bassa").
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AreaPathInput {
    private List<String> path;
}
