package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.AdminKeyGuard;
import org.egov.calendar.repository.EmailRepository;
import org.egov.calendar.service.ResponseInfoFactory;
import org.egov.calendar.service.notify.EmailSender;
import org.egov.calendar.service.notify.EmailTokens;
import org.egov.calendar.service.notify.NotificationService;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Admin tools for emails (header X-Admin-Key): see what was written, send reminders or a batch now. */
@RestController
@RequestMapping("/v1/notifications")
@RequiredArgsConstructor
public class NotificationController {

    private static final int MAX = 200;

    private final AdminKeyGuard adminKeyGuard;
    private final EmailRepository emails;
    private final NotificationService notifications;
    private final EmailSender sender;
    private final org.egov.calendar.service.notify.EmailOutbox outbox;

    /** The latest emails, addresses masked. {"kind"?: FLAG, FLAG_STRONG, REMINDER, AREA_FLAG, NEW_CAMPAIGN, VERIFY, "limit"?} */
    @PostMapping(value = "/_search", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> search(@RequestBody(required = false) Map<String, Object> body,
                                                      @RequestHeader(name = AdminKeyGuard.HEADER, required = false) String key) {
        adminKeyGuard.require(key);
        String kind = body == null || body.get("kind") == null ? null : String.valueOf(body.get("kind"));
        int limit = 50;
        if (body != null && body.get("limit") instanceof Number n) {
            limit = Math.max(1, Math.min(MAX, n.intValue()));
        }
        List<Map<String, Object>> rows = emails.recent(kind, limit).stream().map(e -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", e.id());
            m.put("kind", e.kind());
            m.put("recipient", EmailTokens.mask(e.recipient()));
            m.put("subject", e.subject());
            m.put("body", e.body());
            m.put("attachmentName", e.attachmentName());
            m.put("status", e.status());
            m.put("attempts", e.attempts());
            m.put("lastError", e.lastError());
            m.put("createdTime", e.createdTime());
            m.put("sentTime", e.sentTime());
            return m;
        }).toList();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ResponseInfo", ResponseInfoFactory.create(null, true));
        out.put("emailEnabled", outbox.enabled());
        out.put("Emails", rows);
        return ResponseEntity.ok(out);
    }

    /** Writes today's reminders now (they also go every morning). */
    @PostMapping(value = "/_sendReminders", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> reminders(@RequestHeader(name = AdminKeyGuard.HEADER, required = false) String key) {
        adminKeyGuard.require(key);
        return ResponseEntity.ok(Map.of("ResponseInfo", ResponseInfoFactory.create(null, true),
                "remindersWritten", notifications.sendReminders()));
    }

    /** Sends one batch of waiting emails now (they also go every 15 seconds). */
    @PostMapping(value = "/_sendNow", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> sendNow(@RequestHeader(name = AdminKeyGuard.HEADER, required = false) String key) {
        adminKeyGuard.require(key);
        return ResponseEntity.ok(Map.of("ResponseInfo", ResponseInfoFactory.create(null, true),
                "emailEnabled", outbox.enabled(), "sent", outbox.enabled() ? sender.sendBatch() : 0));
    }
}
