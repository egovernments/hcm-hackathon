package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.service.SettingsService;
import org.egov.calendar.web.models.CombinablePairRequest;
import org.egov.calendar.web.models.SettingsResponse;
import org.egov.calendar.web.models.SettingsSearchRequest;
import org.egov.calendar.web.models.SettingsUpdateRequest;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Country administrator settings for the clash rules. Reading is open. Until login exists, changing them needs
 * the shared admin key (calendar.admin-key) in the X-Admin-Key header; with no key configured, changes are off.
 */
@RestController
@RequestMapping("/v1/settings")
@RequiredArgsConstructor
public class SettingsController {

    private final SettingsService settingsService;
    private final org.egov.calendar.config.AdminKeyGuard adminKeyGuard;

    static final String ADMIN_KEY_HEADER = org.egov.calendar.config.AdminKeyGuard.HEADER;

    private void requireAdminKey(String given) {
        adminKeyGuard.require(given);
    }

    @PostMapping(value = "/_search", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<SettingsResponse> search(@RequestBody(required = false) SettingsSearchRequest request) {
        if (request == null) {
            throw new CustomException(ErrorCodes.INVALID_COUNTRY, "country is required");
        }
        return ResponseEntity.ok(settingsService.get(request.getRequestInfo(),
                SettingsService.countryKey(request.getCountry()) != null ? request.getCountry() : request.getTenantId()));
    }

    @PostMapping(value = "/_update", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<SettingsResponse> update(@RequestBody(required = false) SettingsUpdateRequest request,
            @org.springframework.web.bind.annotation.RequestHeader(name = ADMIN_KEY_HEADER, required = false) String adminKey) {
        requireAdminKey(adminKey);
        if (request == null) {
            throw new CustomException(ErrorCodes.INVALID_SETTINGS, "Settings is required");
        }
        return ResponseEntity.ok(settingsService.update(request.getRequestInfo(), request.getSettings()));
    }

    @PostMapping(value = "/pairs/_add", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<SettingsResponse> addPair(@RequestBody(required = false) CombinablePairRequest request,
            @org.springframework.web.bind.annotation.RequestHeader(name = ADMIN_KEY_HEADER, required = false) String adminKey) {
        requireAdminKey(adminKey);
        if (request == null) {
            throw new CustomException(ErrorCodes.INVALID_COMBINABLE_PAIR, "CombinablePair is required");
        }
        return ResponseEntity.ok(settingsService.addPair(request.getRequestInfo(), request.getCombinablePair()));
    }

    @PostMapping(value = "/pairs/_remove", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<SettingsResponse> removePair(@RequestBody(required = false) CombinablePairRequest request,
            @org.springframework.web.bind.annotation.RequestHeader(name = ADMIN_KEY_HEADER, required = false) String adminKey) {
        requireAdminKey(adminKey);
        if (request == null) {
            throw new CustomException(ErrorCodes.INVALID_COMBINABLE_PAIR, "CombinablePair is required");
        }
        return ResponseEntity.ok(settingsService.removePair(request.getRequestInfo(), request.getCombinablePair()));
    }
}
