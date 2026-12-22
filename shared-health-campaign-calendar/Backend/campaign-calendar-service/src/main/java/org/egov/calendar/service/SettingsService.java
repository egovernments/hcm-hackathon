package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.service.area.AreaNames;
import org.egov.calendar.service.audit.Actor;
import org.egov.calendar.service.audit.AuditLog;
import org.egov.calendar.service.audit.CampaignDiff;
import org.egov.calendar.web.models.ClashSettings;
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
    private final AuditLog auditLog;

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
                .placeWeight(effective.placeWeight())
                .datesWeight(effective.datesWeight())
                .typeWeight(effective.typeWeight())
                .appliesFrom(own ? "COUNTRY" : "DEFAULT")
                .build();
        return SettingsResponse.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .settings(settings)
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
        if (badWeight(input.getPlaceWeight()) || badWeight(input.getDatesWeight()) || badWeight(input.getTypeWeight())) {
            errors.putIfAbsent(ErrorCodes.INVALID_SETTINGS, "Settings.placeWeight, datesWeight and typeWeight must be "
                    + "between 0 and 100");
        }
        if (input.getCheckBoundaryType() == null && input.getWindowDays() == null && input.getFlagFromPct() == null
                && input.getStrongFromPct() == null && input.getBusyAreaCampaigns() == null
                && input.getPlaceWeight() == null && input.getDatesWeight() == null && input.getTypeWeight() == null) {
            errors.putIfAbsent(ErrorCodes.INVALID_SETTINGS, "Send at least one value to change: checkBoundaryType, "
                    + "windowDays, flagFromPct, strongFromPct, busyAreaCampaigns, placeWeight, datesWeight or typeWeight");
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
                input.getBusyAreaCampaigns() != null ? input.getBusyAreaCampaigns() : now.busyAreaCampaigns(),
                input.getPlaceWeight() != null ? input.getPlaceWeight() : now.placeWeight(),
                input.getDatesWeight() != null ? input.getDatesWeight() : now.datesWeight(),
                input.getTypeWeight() != null ? input.getTypeWeight() : now.typeWeight());
        if (next.strongFromPct() < next.flagFromPct()) {
            throw new CustomException(ErrorCodes.INVALID_SETTINGS, "Settings.strongFromPct (" + next.strongFromPct()
                    + ") must not be below flagFromPct (" + next.flagFromPct() + ")");
        }
        if (next.placeWeight() + next.datesWeight() + next.typeWeight() != 100) {
            throw new CustomException(ErrorCodes.INVALID_SETTINGS, "Settings.placeWeight + datesWeight + typeWeight must "
                    + "add up to 100; now " + next.placeWeight() + " + " + next.datesWeight() + " + " + next.typeWeight());
        }
        repository.saveSetting(next);
        Map<String, Object> changes = settingChanges(now, next);
        if (!changes.isEmpty()) {
            auditLog.record(AuditLog.SETTING, key, AuditLog.UPDATED,
                    changes, Actor.admin(requestInfo), null, key);
        }
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("checkBoundaryType", next.checkBoundaryType());
        event.put("windowDays", next.windowDays());
        event.put("flagFromPct", next.flagFromPct());
        event.put("strongFromPct", next.strongFromPct());
        event.put("busyAreaCampaigns", next.busyAreaCampaigns());
        event.put("weights", next.placeWeight() + "/" + next.datesWeight() + "/" + next.typeWeight());
        telemetry.record(key, TelemetryService.SETTINGS_CHANGED, null, null, null, event);
        return get(requestInfo, key);
    }

    /** Each value that changed, as {"from": what applied before, "to": the new value}. */
    static Map<String, Object> settingChanges(ClashSetting before, ClashSetting after) {
        Map<String, Object> changes = new LinkedHashMap<>();
        changed(changes, "checkBoundaryType", before.checkBoundaryType(), after.checkBoundaryType());
        changed(changes, "windowDays", before.windowDays(), after.windowDays());
        changed(changes, "flagFromPct", before.flagFromPct(), after.flagFromPct());
        changed(changes, "strongFromPct", before.strongFromPct(), after.strongFromPct());
        changed(changes, "busyAreaCampaigns", before.busyAreaCampaigns(), after.busyAreaCampaigns());
        changed(changes, "placeWeight", before.placeWeight(), after.placeWeight());
        changed(changes, "datesWeight", before.datesWeight(), after.datesWeight());
        changed(changes, "typeWeight", before.typeWeight(), after.typeWeight());
        return changes;
    }

    private static void changed(Map<String, Object> changes, String field, Object from, Object to) {
        if (!java.util.Objects.equals(from, to)) {
            changes.put(field, CampaignDiff.fromTo(from, to));
        }
    }

    private static boolean badWeight(Integer w) {
        return w != null && (w < 0 || w > 100);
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
