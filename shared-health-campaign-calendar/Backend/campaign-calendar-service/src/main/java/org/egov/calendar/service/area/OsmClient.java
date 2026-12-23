package org.egov.calendar.service.area;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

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
import java.util.ArrayList;
import java.util.List;

/**
 * Reads a country's administrative places from OpenStreetMap through the Overpass API: the country and, for each
 * OSM admin level asked (4 = states in Nigeria, 6 = LGAs), the places inside each place of the level above. Only
 * the configured Overpass address is called; nothing from users goes into the query but a checked country code and
 * level numbers.
 */
@Component
public class OsmClient {

    /** One place: its OSM relation id, name, the id of the place it lies in (null for the country) and depth (1 = country). */
    public record OsmPlace(long id, String name, Long parentId, int depth) {
    }

    private final CalendarProperties properties;
    private final ObjectMapper json;
    private final HttpClient http;

    public OsmClient(CalendarProperties properties, ObjectMapper json) {
        this.properties = properties;
        this.json = json;
        this.http = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(Duration.ofSeconds(20)).build();
    }

    /** Answers that mean the public server is busy for a moment: asked again, up to {@link #ATTEMPTS} times. */
    static final java.util.Set<Integer> BUSY = java.util.Set.of(429, 502, 503, 504);
    static final int ATTEMPTS = 3;

    /** @param countryCode ISO 3166-1 alpha-2, checked by the caller (two letters) */
    public List<OsmPlace> fetch(String countryCode, List<Integer> adminLevels) {
        String query = query(countryCode, adminLevels, properties.getOsm().getTimeoutSeconds());
        int status = 0;
        for (int attempt = 1; attempt <= ATTEMPTS; attempt++) {
            if (attempt > 1) {
                pause(properties.getOsm().getRetryWaitSeconds() * (attempt - 1));
            }
            HttpResponse<InputStream> response = send(query);
            status = response.statusCode();
            try (InputStream body = response.body()) {
                if (BUSY.contains(status)) {
                    continue;
                }
                if (status != 200) {
                    throw unreachable("OpenStreetMap answered HTTP " + status);
                }
                long max = properties.getOsm().getMaxResponseMb() * 1024L * 1024L;
                byte[] bytes = body.readNBytes((int) Math.min(Integer.MAX_VALUE - 8, max + 1));
                if (bytes.length > max) {
                    throw unreachable("OpenStreetMap's answer is larger than " + properties.getOsm().getMaxResponseMb() + " MB");
                }
                return parse(json.readTree(bytes));
            } catch (IOException e) {
                throw unreachable("OpenStreetMap's answer could not be read");
            }
        }
        throw unreachable("OpenStreetMap is busy (HTTP " + status + " after " + ATTEMPTS + " tries). Try again in a few minutes");
    }

    private HttpResponse<InputStream> send(String query) {
        HttpRequest request = HttpRequest.newBuilder(URI.create(properties.getOsm().getOverpassUrl()))
                .timeout(Duration.ofSeconds(properties.getOsm().getTimeoutSeconds() + 30L))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .header("User-Agent", "campaign-calendar (area list import)")
                .POST(HttpRequest.BodyPublishers.ofString("data=" + URLEncoder.encode(query, StandardCharsets.UTF_8)))
                .build();
        try {
            return http.send(request, HttpResponse.BodyHandlers.ofInputStream());
        } catch (HttpTimeoutException e) {
            throw unreachable("OpenStreetMap did not answer in time. Try again later");
        } catch (IOException e) {
            throw unreachable("Could not reach OpenStreetMap (" + URI.create(properties.getOsm().getOverpassUrl()).getHost() + ")");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw unreachable("Stopped while waiting for OpenStreetMap");
        }
    }

    private static void pause(int seconds) {
        try {
            Thread.sleep(seconds * 1000L);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw unreachable("Stopped while waiting for OpenStreetMap");
        }
    }

    static List<OsmPlace> parse(JsonNode root) {
        List<OsmPlace> places = new ArrayList<>();
        for (JsonNode e : root.path("elements")) {
            JsonNode t = e.path("tags");
            // the local name, unless it is in another script (India: Hindi): then the English one
            String name = t.path("name").asText("").trim();
            String english = t.path("name_en").asText("").trim();
            if (name.isEmpty() || (!latin(name) && !english.isEmpty())) {
                name = english;
            }
            String parent = t.path("parent").asText("");
            places.add(new OsmPlace(e.path("id").asLong(), name, parent.isEmpty() ? null : Long.parseLong(parent),
                    Integer.parseInt(t.path("depth").asText("1"))));
        }
        return places;
    }

    /** Latin letters (with accents), digits and punctuation only. */
    static boolean latin(String s) {
        return s.codePoints().allMatch(c -> c < 0x250 || (c >= 0x2010 && c <= 0x2027));
    }

    /**
     * The Overpass query: the country, then for each level the places inside each place of the level above, each
     * written out as {id, name, parent, depth}.
     */
    static String query(String countryCode, List<Integer> adminLevels, int timeoutSeconds) {
        String cc = countryCode.toUpperCase(java.util.Locale.ROOT);
        StringBuilder q = new StringBuilder();
        q.append("[out:json][timeout:").append(timeoutSeconds).append("];\n");
        q.append("area[\"ISO3166-1\"=\"").append(cc).append("\"][\"boundary\"=\"administrative\"][\"admin_level\"=\"2\"]->.a0;\n");
        q.append("rel[\"ISO3166-1\"=\"").append(cc).append("\"][\"boundary\"=\"administrative\"][\"admin_level\"=\"2\"]->.p0;\n");
        q.append(".p0 convert place ::id=id(), name=t[\"name\"], name_en=t[\"name:en\"], parent=\"\", depth=\"1\";\nout;\n");
        level(q, adminLevels, 0);
        return q.toString();
    }

    private static void level(StringBuilder q, List<Integer> adminLevels, int i) {
        if (i >= adminLevels.size()) {
            return;
        }
        int n = i + 1;
        q.append("rel(area.a").append(i).append(")[\"boundary\"=\"administrative\"][\"admin_level\"=\"")
                .append(adminLevels.get(i)).append("\"]->.s").append(n).append(";\n");
        q.append("foreach.s").append(n).append("->.p").append(n).append("(\n");
        q.append(".p").append(n).append(" convert place ::id=id(), name=t[\"name\"], name_en=t[\"name:en\"], parent=p")
                .append(i).append(".u(id()), depth=\"").append(n + 1).append("\";\nout;\n");
        if (n < adminLevels.size()) {
            q.append(".p").append(n).append(" map_to_area->.a").append(n).append(";\n");
            level(q, adminLevels, n);
        }
        q.append(");\n");
    }

    private static CustomException unreachable(String message) {
        return new CustomException(ErrorCodes.OSM_UNREACHABLE, message, HttpStatus.BAD_GATEWAY);
    }
}
