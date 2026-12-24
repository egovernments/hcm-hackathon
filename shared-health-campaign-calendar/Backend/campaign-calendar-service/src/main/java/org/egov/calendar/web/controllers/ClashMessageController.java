package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.auth.AuthService;
import org.egov.calendar.service.notify.OwnerMessageService;
import org.egov.calendar.web.models.ClashMessageRequest;
import org.egov.calendar.service.ResponseInfoFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/** A partner's message to the owner of an overlapping campaign (sign-in needed). */
@RestController
@RequestMapping("/v1/clash")
@RequiredArgsConstructor
public class ClashMessageController {

    private final AuthService auth;
    private final OwnerMessageService messages;

    /** 202: the email is written down and goes out within seconds. */
    @PostMapping(value = "/_message", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> message(
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestBody(required = false) ClashMessageRequest request) {
        User sender = auth.required(authorization);
        String organisation = messages.send(sender, request == null ? null : request.getCampaignDetails(),
                request == null ? null : request.getMessage());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ResponseInfo", ResponseInfoFactory.create(request == null ? null : request.getRequestInfo(), true));
        out.put("status", "QUEUED");
        out.put("organisationName", organisation);
        return ResponseEntity.accepted().body(out);
    }
}
