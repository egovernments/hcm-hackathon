package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.service.area.AreaNames;
import org.egov.calendar.web.models.ClashSettings;
import org.egov.calendar.web.models.CombinablePair;
import org.egov.calendar.web.models.RequestInfo;
import org.egov.calendar.web.models.SettingsResponse;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The rules a country administrator controls: the area level compared to find campaigns that may meet, how
 * many days apart two campaigns may be, the match score cut-offs, the busy-area count and which interventions
 * can go together. Country "default" holds the values used by every country that has none of its own.
 * A change applies to every check from now on; saved flags are worked out again by a re-check
 * (POST /v1/clash/_recheck) or when a campaign is next saved.
 */
@Service
@RequiredArgsConstructor
public class SettingsService {

    static final String DEFAULT_TENANT = ClashRuleRepository.DEFAULT_TENANT;

    private final ClashRuleRepository repository;
    private final TelemetryService telemetry;

    public SettingsResponse get(RequestInfo requestInfo, String country) {
        String key = requireCountry(country, "country");
        ClashSetting effective = repository.findSetting(key);
        boolean own = repository.findOwnSetting(key).isPresent();
        ClashSettings settings = ClashSettings.builder()
                .country(key)
                .tenantId(key)
                .checkBoundaryType(effective.checkBoundaryType())
                .windowDays(effective.windowDays())
                .flagFromPct(effective.flagFromPct())
                .strongFromPct(effective.strongFromPct())
                .busyAreaCampaigns(effective.busyAreaCampaigns())
                .appliesFrom(own ? "COUNTRY" : "DEFAULT")
                .build();
        return SettingsResponse.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .settings(settings)
                .combinablePairs(repository.listPairs(key).stream()
                        .map(p -> CombinablePair.builder().country(p[0]).tenantId(p[0]).typeA(p[1]).typeB(p[2]).build())
                        .toList())
                .build();
    }

    /** Values left out keep what applies now (the country's own, else the default ones). */
    @Transactional
    public SettingsResponse update(RequestInfo requestInfo, ClashSettings input) {
        if (input == null) {
            throw new CustomException(ErrorCodes.INVALID_SETTINGS, "Settings is required");
        }
        Map<String, String> errors = new LinkedHashMap<>();
        String key = countryKey(either(input.getCountry(), input.getTenantId()));
        if (key == null) {
            errors.put(ErrorCodes.INVALID_COUNTRY, "Settings.country is required (a country name such as Nigeria, "
                    + "or \"default\"; at most 64 characters). tenantId is accepted as its older name.");
        }
        if (input.getCheckBoundaryType() != null && (!StringUtils.hasText(input.getCheckBoundaryType())
                || input.getCheckBoundaryType().trim().length() > 128)) {
            errors.put(ErrorCodes.INVALID_SETTINGS, "Settings.checkBoundaryType must be an area level such as District "
                    + "(at most 128 characters)");
        }
        if (input.getWindowDays() != null && (input.getWindowDays() < 0 || input.getWindowDays() > 365)) {
            errors.putIfAbsent(ErrorCodes.INVALID_SETTINGS, "Settings.windowDays must be between 0 and 365");
        }
        if (bad(input.getFlagFromPct()) || bad(input.getStrongFromPct())) {
            errors.putIfAbsent(ErrorCodes.INVALID_SETTINGS, "Settings.flagFromPct and strongFromPct must be between 1 and 100");
        }
        if (input.getBusyAreaCampaigns() != null && (input.getBusyAreaCampaigns() < 2 || input.getBusyAreaCampaigns() > 1000)) {
            errors.putIfAbsent(ErrorCodes.INVALID_SETTINGS, "Settings.busyAreaCampaigns must be between 2 and 1000");
        }
        if (input.getCheckBoundaryType() == null && input.getWindowDays() == null && input.getFlagFromPct() == null
                && input.getStrongFromPct() == null && input.getBusyAreaCampaigns() == null) {
            errors.putIfAbsent(ErrorCodes.INVALID_SETTINGS, "Send at least one value to change: checkBoundaryType, "
                    + "windowDays, flagFromPct, strongFromPct or busyAreaCampaigns");
        }
        if (!errors.isEmpty()) {
            throw new CustomException(errors);
        }
        ClashSetting now = repository.findSetting(key);
        ClashSetting next = new ClashSetting(key,
                input.getCheckBoundaryType() != null ? input.getCheckBoundaryType().trim() : now.checkBoundaryType(),
                input.getWindowDays() != null ? input.getWindowDays() : now.windowDays(),
                input.getFlagFromPct() != null ? input.getFlagFromPct() : now.flagFromPct(),
                input.getStrongFromPct() != null ? input.getStrongFromPct() : now.strongFromPct(),
                input.getBusyAreaCampaigns() != null ? input.getBusyAreaCampaigns() : now.busyAreaCampaigns());
        if (next.strongFromPct() < next.flagFromPct()) {
            throw new CustomException(ErrorCodes.INVALID_SETTINGS, "Settings.strongFromPct (" + next.strongFromPct()
                    + ") must not be below flagFromPct (" + next.flagFromPct() + ")");
        }
        repository.saveSetting(next);
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("checkBoundaryType", next.checkBoundaryType());
        event.put("windowDays", next.windowDays());
        event.put("flagFromPct", next.flagFromPct());
        event.put("strongFromPct", next.strongFromPct());
        event.put("busyAreaCampaigns", next.busyAreaCampaigns());
        telemetry.record(key, TelemetryService.SETTINGS_CHANGED, null, null, null, event);
        return get(requestInfo, key);
    }

    @Transactional
    public SettingsResponse addPair(RequestInfo requestInfo, CombinablePair pair) {
        String key = validatePair(pair);
        repository.addPair(key, pair.getTypeA().trim(), pair.getTypeB().trim());
        telemetry.record(key, TelemetryService.SETTINGS_CHANGED, null, null, null,
                Map.of("pairAdded", pair.getTypeA().trim() + " + " + pair.getTypeB().trim()));
        return get(requestInfo, key);
    }

    @Transactional
    public SettingsResponse removePair(RequestInfo requestInfo, CombinablePair pair) {
        String key = validatePair(pair);
        if (!repository.removePair(key, pair.getTypeA(), pair.getTypeB())) {
            boolean inDefault = !DEFAULT_TENANT.equals(key) && repository.listPairs(key).stream()
                    .anyMatch(p -> DEFAULT_TENANT.equals(p[0])
                            && ClashRuleRepository.pairKey(p[1], p[2]).equals(ClashRuleRepository.pairKey(pair.getTypeA(), pair.getTypeB())));
            throw new CustomException(ErrorCodes.PAIR_NOT_FOUND, inDefault
                    ? "This pair is set for every country. Remove it with country \"default\"."
                    : "No such pair for country " + key, HttpStatus.NOT_FOUND);
        }
        telemetry.record(key, TelemetryService.SETTINGS_CHANGED, null, null, null,
                Map.of("pairRemoved", pair.getTypeA().trim() + " + " + pair.getTypeB().trim()));
        return get(requestInfo, key);
    }

    private static String validatePair(CombinablePair pair) {
        if (pair == null) {
            throw new CustomException(ErrorCodes.INVALID_COMBINABLE_PAIR, "CombinablePair is required");
        }
        Map<String, String> errors = new LinkedHashMap<>();
        String key = countryKey(either(pair.getCountry(), pair.getTenantId()));
        if (key == null) {
            errors.put(ErrorCodes.INVALID_COUNTRY, "CombinablePair.country is required (a country name, or \"default\" "
                    + "for every country; at most 64 characters)");
        }
        if (!validType(pair.getTypeA()) || !validType(pair.getTypeB())) {
            errors.put(ErrorCodes.INVALID_COMBINABLE_PAIR,
                    "CombinablePair.typeA and typeB are required interventions (at most 128 characters each)");
        } else if (pair.getTypeA().trim().equalsIgnoreCase(pair.getTypeB().trim())) {
            errors.put(ErrorCodes.INVALID_COMBINABLE_PAIR, "typeA and typeB must be two different interventions");
        }
        if (!errors.isEmpty()) {
            throw new CustomException(errors);
        }
        return key;
    }

    private static boolean validType(String type) {
        return StringUtils.hasText(type) && type.trim().length() <= 128;
    }

    private static boolean bad(Integer pct) {
        return pct != null && (pct < 1 || pct > 100);
    }

    static String either(String first, String second) {
        return StringUtils.hasText(first) ? first : second;
    }

    /** "Nigeria" becomes "nigeria"; "default" stays; null when missing or too long. */
    public static String countryKey(String given) {
        if (!StringUtils.hasText(given) || given.trim().length() > 64) {
            return null;
        }
        if (given.trim().equalsIgnoreCase(DEFAULT_TENANT)) {
            return DEFAULT_TENANT;
        }
        String key = AreaNames.nameKey(given);
        return key.isEmpty() ? null : key;
    }

    private static String requireCountry(String country, String field) {
        String key = countryKey(country);
        if (key == null) {
            throw new CustomException(ErrorCodes.INVALID_COUNTRY, field + " is required (a country name such as Nigeria, "
                    + "or \"default\"; at most 64 characters)");
        }
        return key;
    }
}
