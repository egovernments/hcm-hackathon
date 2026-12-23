package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import lombok.ToString;

import java.util.List;

/**
 * Find or publish campaigns from a partner's own platform:
 * {"Connection": {"url", "username", "password"} or {"url", "token"}, "fromDate"?, "toDate"?, "programs"?: [...]}.
 * The sign-in is used for this request only and never stored or logged.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
public class ConnectorRequest {

    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Connection")
    private Connection connection;

    /** Only events on or after this day count for a program's dates (epoch milliseconds). */
    private Long fromDate;
    /** Only events on or before this day count (epoch milliseconds). */
    private Long toDate;

    /** The programs to check or publish, with the partner's choices. Left out in _find: every program. */
    private List<Program> programs;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Connection {
        /** The platform's address, for example https://play.im.dhis2.org/dev */
        private String url;
        private String username;
        @ToString.Exclude
        private String password;
        /** A DHIS2 personal access token (d2pat_...), instead of username and password. */
        @ToString.Exclude
        private String token;
    }

    /** One program, as the partner chose it on the review screen. Every field but id is optional. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Program {
        private String id;
        /** A type from GET /v1/campaign-types, when the program name does not say which. */
        private String campaignType;
        /** The name to show in the calendar instead of the program's name. */
        private String campaignName;
        /** The campaign's first and last day, instead of the first and last event's. */
        private Long startDate;
        private Long endDate;
    }
}
