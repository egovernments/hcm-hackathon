package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.service.CalendarFileService;
import org.egov.calendar.service.CalendarFileService.CalendarFile;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;

/**
 * Calendar files for Google Calendar, Outlook and phone calendars. These are plain links (GET), because
 * calendar apps can only open a link. No login is needed.
 */
@RestController
@RequestMapping("/v1/calendar")
@RequiredArgsConstructor
public class CalendarController {

    private static final MediaType TEXT_CALENDAR = new MediaType("text", "calendar", StandardCharsets.UTF_8);

    private final CalendarFileService calendarFileService;

    /**
     * Download one campaign. {id} is this service's campaign id, or the HCM campaign id
     * (with ?sourceSystem= when it is not HCM).
     */
    @GetMapping("/campaign/{id}.ics")
    public ResponseEntity<String> campaign(@PathVariable("id") String id,
                                           @RequestParam(name = "sourceSystem", required = false) String sourceSystem) {
        return file(calendarFileService.campaignFile(id, sourceSystem), true);
    }

    /**
     * Subscription link: every campaign in a place or under it (never above), kept up to date by the calendar
     * app. ?area= is a name path such as Nigeria/Plateau/Jos North, or an HCM boundary code.
     */
    @GetMapping("/area.ics")
    public ResponseEntity<String> areaByName(@RequestParam(name = "area") String area) {
        return file(calendarFileService.areaFeed(area), false);
    }

    /** The same feed for one HCM boundary code (older link; ?tenantId= is no longer needed). */
    @GetMapping("/area/{areaCode}.ics")
    public ResponseEntity<String> area(@PathVariable("areaCode") String areaCode) {
        return file(calendarFileService.areaFeed(areaCode), false);
    }

    private static ResponseEntity<String> file(CalendarFile file, boolean download) {
        ContentDisposition disposition = (download ? ContentDisposition.attachment() : ContentDisposition.inline())
                // file names are always plain letters, digits, - and _, so no special encoding is needed
                .filename(file.fileName())
                .build();
        return ResponseEntity.ok()
                .contentType(TEXT_CALENDAR)
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
                .header(HttpHeaders.CACHE_CONTROL, "max-age=300")
                .body(file.content());
    }
}
