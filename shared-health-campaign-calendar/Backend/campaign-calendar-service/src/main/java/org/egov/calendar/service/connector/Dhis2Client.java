package org.egov.calendar.service.connector;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Reads programs, places and event dates from a DHIS2 server with the partner's own sign-in, through DHIS2's
 * web API. Only reads (GET); redirects are not followed; every call has a time limit and a size limit.
 */
@Component
public class Dhis2Client {

    /** A DHIS2 program: its places are its organisation units, by their path of ids from the top. */
    public record Program(String id, String name, String programType, List<OrgUnitRef> orgUnits) {
    }

    public record OrgUnitRef(String id, String path, int level) {
    }

    public record OrgUnit(String id, String name, int level) {
    }

    public record Server(String name, String version) {
    }

    /** The first and last day with an event. */
    public record EventDays(LocalDate first, LocalDate last) {
    }

    private final CalendarProperties properties;
    private final ObjectMapper json;
    private final HttpClient http;

    public Dhis2Client(CalendarProperties properties, ObjectMapper json) {
        this.properties = properties;
        this.json = json;
        this.http = HttpClient.newBuilder()
                .followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(Duration.ofSeconds(Math.min(10, properties.getConnectors().getTimeoutSeconds())))
                .build();
    }

    /** The Authorization header for a user name and password, or for a personal access token. */
    public static String authorization(String username, String password, String token) {
        if (StringUtils.hasText(token)) {
            return "ApiToken " + token.trim();
        }
        return "Basic " + Base64.getEncoder().encodeToString((username + ":" + password).getBytes(StandardCharsets.UTF_8));
    }

    /** Signs in (the sign-in is checked by asking who it is) and tells which DHIS2 it is. */
    public Server signIn(URI base, String auth) {
        get(base, "/api/me?fields=id", auth, true);
        try {
            JsonNode info = get(base, "/api/system/info?fields=version,systemName", auth, false);
            return new Server(text(info, "systemName"), text(info, "version"));
        } catch (CustomException e) {
            return new Server(null, null); // some users may not read system info: not needed
        }
    }

    /** The programs the user can see, with their places; only these ids when given. */
    public List<Program> programs(URI base, String auth, Collection<String> ids) {
        String filter = ids == null || ids.isEmpty() ? ""
                : "&filter=" + enc("id:in:[" + String.join(",", ids) + "]");
        JsonNode root = get(base, "/api/programs?paging=false&fields="
                + enc("id,displayName,programType,organisationUnits[id,path,level]") + filter, auth, false);
        List<Program> list = new ArrayList<>();
        for (JsonNode p : root.path("programs")) {
            List<OrgUnitRef> units = new ArrayList<>();
            for (JsonNode o : p.path("organisationUnits")) {
                units.add(new OrgUnitRef(text(o, "id"), text(o, "path"), o.path("level").asInt(0)));
            }
            list.add(new Program(text(p, "id"), text(p, "displayName"), text(p, "programType"), units));
        }
        return list;
    }

    /** The places from the top down to this level, by id. */
    public Map<String, OrgUnit> orgUnitsUpTo(URI base, String auth, int level) {
        JsonNode root = get(base, "/api/organisationUnits?paging=false&fields=" + enc("id,displayName,level")
                + "&filter=" + enc("level:le:" + level), auth, false);
        Map<String, OrgUnit> units = new HashMap<>();
        for (JsonNode o : root.path("organisationUnits")) {
            units.put(text(o, "id"), new OrgUnit(text(o, "id"), text(o, "displayName"), o.path("level").asInt(0)));
        }
        return units;
    }

    /** The first and last day with an event of the program between the two days (either may be null). */
    public Optional<EventDays> eventDays(URI base, String auth, String programId, LocalDate from, LocalDate to) {
        String window = (from == null ? "" : "&occurredAfter=" + from) + (to == null ? "" : "&occurredBefore=" + to);
        String q = "/api/tracker/events?program=" + enc(programId) + "&fields=occurredAt&pageSize=1&totalPages=false" + window;
        JsonNode first = send(base, q + "&order=" + enc("occurredAt:asc"), auth, false, true);
        if (first != null) {
            return days(first, get(base, q + "&order=" + enc("occurredAt:desc"), auth, false), "occurredAt");
        }
        // DHIS2 before 2.36 has no tracker API
        String oldWindow = (from == null ? "" : "&startDate=" + from) + (to == null ? "" : "&endDate=" + to);
        String old = "/api/events?program=" + enc(programId) + "&fields=eventDate&pageSize=1&totalPages=false" + oldWindow;
        return days(get(base, old + "&order=" + enc("eventDate:asc"), auth, false),
                get(base, old + "&order=" + enc("eventDate:desc"), auth, false), "eventDate");
    }

    private static Optional<EventDays> days(JsonNode first, JsonNode last, String field) {
        LocalDate a = day(first, field);
        LocalDate b = day(last, field);
        if (a == null || b == null) {
            return Optional.empty();
        }
        return Optional.of(a.isAfter(b) ? new EventDays(b, a) : new EventDays(a, b));
    }

    private static LocalDate day(JsonNode root, String field) {
        JsonNode events = root.has("events") ? root.get("events") : root.path("instances");
        String t = events.isArray() && !events.isEmpty() ? text(events.get(0), field) : null;
        if (t == null || t.length() < 10) {
            return null;
        }
        try {
            return LocalDate.parse(t.substring(0, 10));
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * One GET. The answer must be JSON; a wrong sign-in on the sign-in call is CONNECTOR_SIGN_IN_FAILED, any other
     * failure CONNECTOR_UNREACHABLE (with the path, never the sign-in).
     */
    private JsonNode get(URI base, String pathAndQuery, String auth, boolean signIn) {
        return send(base, pathAndQuery, auth, signIn, false);
    }

    /** @param missingIsNull a 404 gives null (the call is not in this DHIS2 version) */
    private JsonNode send(URI base, String pathAndQuery, String auth, boolean signIn, boolean missingIsNull) {
        CalendarProperties.Connectors s = properties.getConnectors();
        HttpRequest request = HttpRequest.newBuilder(URI.create(base + pathAndQuery))
                .timeout(Duration.ofSeconds(s.getTimeoutSeconds()))
                .header("Authorization", auth)
                .header("Accept", "application/json")
                .GET().build();
        String what = pathAndQuery.substring(0, pathAndQuery.indexOf('?') < 0 ? pathAndQuery.length() : pathAndQuery.indexOf('?'));
        HttpResponse<InputStream> response;
        try {
            response = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
        } catch (HttpTimeoutException e) {
            throw unreachable("DHIS2 did not answer in " + s.getTimeoutSeconds() + " seconds (" + what + ")");
        } catch (IOException e) {
            throw unreachable("Could not reach DHIS2 at " + base.getHost());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw unreachable("Stopped while waiting for DHIS2");
        }
        try (InputStream body = response.body()) {
            int status = response.statusCode();
            if (signIn && (status == 401 || status == 403)) {
                throw new CustomException(ErrorCodes.CONNECTOR_SIGN_IN_FAILED,
                        "DHIS2 did not accept this user name and password (or token)");
            }
            if (!signIn && (status == 401 || status == 403)) {
                // signed in, but this user may not read this part (one program, for example): only that part is skipped
                throw new CustomException(ErrorCodes.CONNECTOR_NO_ACCESS, "This DHIS2 user may not read it (HTTP " + status
                        + " for " + what + ")");
            }
            if (status >= 300 && status < 400) {
                throw unreachable("DHIS2 sent the calendar to another address (HTTP " + status
                        + "). Give the server's own address, for example https://dhis2.example.org");
            }
            if (status == 404 && missingIsNull) {
                return null;
            }
            if (status == 404) {
                throw unreachable("There is no DHIS2 at this address (" + what + " was not found)");
            }
            if (status < 200 || status >= 300) {
                throw unreachable("DHIS2 answered HTTP " + status + " for " + what);
            }
            byte[] bytes = body.readNBytes((int) Math.min(Integer.MAX_VALUE - 8, s.getMaxResponseMb() * 1024L * 1024L) + 1);
            if (bytes.length > s.getMaxResponseMb() * 1024L * 1024L) {
                throw unreachable("DHIS2's answer for " + what + " is larger than " + s.getMaxResponseMb() + " MB");
            }
            try {
                JsonNode node = json.readTree(bytes);
                if (node == null || !node.isObject()) {
                    throw new IOException("not an object");
                }
                return node;
            } catch (IOException e) {
                throw unreachable("The answer for " + what + " is not DHIS2's: check the address");
            }
        } catch (IOException e) {
            throw unreachable("Could not read DHIS2's answer for " + what);
        }
    }

    private static CustomException unreachable(String message) {
        return new CustomException(ErrorCodes.CONNECTOR_UNREACHABLE, message, HttpStatus.BAD_GATEWAY);
    }

    private static String text(JsonNode n, String field) {
        JsonNode v = n.get(field);
        return v == null || v.isNull() ? null : v.asText();
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }
}
