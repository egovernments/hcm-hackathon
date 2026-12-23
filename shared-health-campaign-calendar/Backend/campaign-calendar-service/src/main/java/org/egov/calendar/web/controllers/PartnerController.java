package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.PartnerLogoRepository;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;
import java.util.concurrent.TimeUnit;

/** A partner organisation's logo, public so the calendar can show it with their campaigns. */
@RestController
@RequestMapping("/v1/partners")
@RequiredArgsConstructor
public class PartnerController {

    private final PartnerLogoRepository logos;

    /**
     * The logo as an image. Its path carries ?v=<last change>, so it can be cached for a long time. An SVG is sent with a
     * policy that stops any script in it from running, even when the image is opened on its own.
     */
    @GetMapping("/{id}/logo")
    public ResponseEntity<byte[]> logo(@PathVariable String id) {
        UUID userId;
        try {
            userId = UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            throw new CustomException(ErrorCodes.NOT_FOUND, "No logo", HttpStatus.NOT_FOUND);
        }
        PartnerLogoRepository.Logo logo = logos.find(userId).orElseThrow(() ->
                new CustomException(ErrorCodes.NOT_FOUND, "No logo", HttpStatus.NOT_FOUND));
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(logo.contentType()))
                .cacheControl(CacheControl.maxAge(1, TimeUnit.DAYS).cachePublic())
                .eTag("\"" + logo.updatedTime() + "\"")
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
                .body(logo.data());
    }
}
