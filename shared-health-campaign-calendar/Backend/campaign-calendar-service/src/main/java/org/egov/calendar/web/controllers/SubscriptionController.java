package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.SubscriptionRepository.Subscription;
import org.egov.calendar.service.ResponseInfoFactory;
import org.egov.calendar.service.notify.EmailOutbox;
import org.egov.calendar.service.notify.SubscriptionService;
import org.egov.calendar.web.models.SubscriptionRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.util.HtmlUtils;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Emails about a place. Signing up is JSON; the links in emails open small pages. A link opened by a mail
 * scanner changes nothing: each page has a button that does the change (POST). Mail apps' one-click unsubscribe
 * POSTs straight to the unsubscribe link.
 */
@RestController
@RequestMapping("/v1/subscriptions")
@RequiredArgsConstructor
public class SubscriptionController {

    private final SubscriptionService subscriptions;
    private final EmailOutbox outbox;

    @PostMapping(value = "/_subscribe", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> subscribe(@RequestBody(required = false) SubscriptionRequest request) {
        if (request == null || request.getSubscription() == null) {
            throw new CustomException(ErrorCodes.INVALID_EMAIL, "Subscription with email and area is required");
        }
        subscriptions.subscribe(request.getSubscription().getEmail(), request.getSubscription().getArea());
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ResponseInfo", ResponseInfoFactory.create(request.getRequestInfo(), true));
        body.put("message", "If this address can receive email, a confirmation link is on its way. "
                + "Emails start once the link is used.");
        if (!outbox.enabled()) {
            body.put("emailSwitchedOff", true);
        }
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(body);
    }

    @GetMapping(value = "/_confirm", produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> confirmPage(@RequestParam(name = "token", required = false) String token) {
        Subscription s = subscriptions.forConfirm(token);
        return s == null ? page(HttpStatus.NOT_FOUND, "Link not valid", "This link is wrong or has expired. Sign up again to get a new one.")
                : form("Confirm emails", "Get emails about campaigns in " + s.placeName() + "?", "Yes, send me emails");
    }

    @PostMapping(value = "/_confirm", produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> confirm(@RequestParam(name = "token", required = false) String token) {
        Subscription s = subscriptions.confirm(token);
        return s == null ? page(HttpStatus.NOT_FOUND, "Link not valid", "This link is wrong or has expired. Sign up again to get a new one.")
                : page(HttpStatus.OK, "Confirmed", "You will get emails about campaigns in " + s.placeName()
                        + ". Each email has a link to stop them.");
    }

    @GetMapping(value = "/_unsubscribe", produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> unsubscribePage(@RequestParam(name = "s", required = false) String id,
                                                  @RequestParam(name = "t", required = false) String token) {
        if (!subscriptions.validUnsubscribeLink(id, token)) {
            return page(HttpStatus.NOT_FOUND, "Link not valid", "This link is wrong.");
        }
        Subscription s = subscriptions.forUnsubscribe(id, token);
        return s == null ? page(HttpStatus.OK, "Unsubscribed", "You get no more emails from this sign-up.")
                : form("Unsubscribe", "Stop emails about campaigns in " + s.placeName() + "?", "Unsubscribe");
    }

    @PostMapping(value = "/_unsubscribe", produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> unsubscribe(@RequestParam(name = "s", required = false) String id,
                                              @RequestParam(name = "t", required = false) String token) {
        if (!subscriptions.validUnsubscribeLink(id, token)) {
            return page(HttpStatus.NOT_FOUND, "Link not valid", "This link is wrong.");
        }
        subscriptions.unsubscribe(id, token);
        return page(HttpStatus.OK, "Unsubscribed", "You get no more emails from this sign-up.");
    }

    @GetMapping(value = "/_stopOwnerEmails", produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> stopPage(@RequestParam(name = "c", required = false) String id,
                                           @RequestParam(name = "t", required = false) String token) {
        StoredCampaign c = subscriptions.forStopOwnerEmails(id, token);
        return c == null ? page(HttpStatus.NOT_FOUND, "Link not valid", "This link is wrong.")
                : form("Stop emails", "Stop emails about " + c.getName() + "? Flags still show in the calendar.", "Stop emails");
    }

    @PostMapping(value = "/_stopOwnerEmails", produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> stop(@RequestParam(name = "c", required = false) String id,
                                       @RequestParam(name = "t", required = false) String token) {
        StoredCampaign c = subscriptions.stopOwnerEmails(id, token);
        return c == null ? page(HttpStatus.NOT_FOUND, "Link not valid", "This link is wrong.")
                : page(HttpStatus.OK, "Emails stopped", "No more emails about " + c.getName()
                        + ". Saving the campaign with a new owner email starts them again.");
    }

    /** A page whose button POSTs to the same link (query string kept). */
    private static ResponseEntity<String> form(String title, String question, String button) {
        return ResponseEntity.ok().contentType(MediaType.TEXT_HTML).body(html(title,
                "<p>" + HtmlUtils.htmlEscape(question) + "</p><form method=\"post\"><button type=\"submit\">"
                        + HtmlUtils.htmlEscape(button) + "</button></form>"));
    }

    private static ResponseEntity<String> page(HttpStatus status, String title, String text) {
        return ResponseEntity.status(status).contentType(MediaType.TEXT_HTML)
                .body(html(title, "<p>" + HtmlUtils.htmlEscape(text) + "</p>"));
    }

    private static String html(String title, String inner) {
        return "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" "
                + "content=\"width=device-width, initial-scale=1\"><meta name=\"robots\" content=\"noindex\"><title>"
                + HtmlUtils.htmlEscape(title) + "</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;"
                + "margin:3rem auto;padding:0 1rem;line-height:1.5}button{font-size:1rem;padding:.6rem 1.2rem;"
                + "cursor:pointer}</style></head><body><h1>" + HtmlUtils.htmlEscape(title) + "</h1>" + inner
                + "<p><small>Shared Health Campaign Calendar</small></p></body></html>";
    }
}
