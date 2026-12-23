package org.egov.calendar.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.egov.calendar.domain.CampaignStatus;
import org.egov.calendar.domain.DeliveryWindow;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.web.models.BoundaryRef;
import org.egov.calendar.web.models.CalendarCampaign;
import org.egov.calendar.web.models.CampaignDetails;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Converts between HCM's CampaignDetails, the stored campaign and API output. */
@Component
@RequiredArgsConstructor
public class CampaignMapper {

    public static final String DEFAULT_SOURCE_SYSTEM = "HCM";

    private final ObjectMapper objectMapper;
    private final org.egov.calendar.config.CalendarProperties properties;
    private final CampaignTypeService campaignTypes;

    public static String sourceSystem(CampaignDetails d) {
        return StringUtils.hasText(d.getSourceSystem())
                ? d.getSourceSystem().trim().toUpperCase(Locale.ROOT)
                : DEFAULT_SOURCE_SYSTEM;
    }

    /**
     * The campaign's dates as whole calendar days in {@code zone}: from the first day at 00:00 to the last day at
     * 23:59:59.999. HCM Console sends the start as UTC midnight on create and as the end of the local day on edit,
     * so comparing raw timestamps could count a day wrongly; whole days cannot. Delivery cycle dates are not used.
     */
    public static DeliveryWindow wholeDays(long startDate, long endDate, ZoneId zone) {
        LocalDate first = LocalDate.ofInstant(Instant.ofEpochMilli(startDate), zone);
        LocalDate last = LocalDate.ofInstant(Instant.ofEpochMilli(endDate), zone);
        if (last.isBefore(first)) {
            last = first;
        }
        long start = first.atStartOfDay(zone).toInstant().toEpochMilli();
        long end = last.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli() - 1;
        return new DeliveryWindow(start, end);
    }

    /** The campaign's whole days in the configured time zone. */
    public DeliveryWindow campaignDays(CampaignDetails d) {
        return wholeDays(d.getStartDate(), d.getEndDate(), ZoneId.of(properties.getTimezone()));
    }

    /** Distinct boundary codes whose type is the check level (case-insensitive). */
    public static List<String> codesAtLevel(CampaignDetails d, String checkBoundaryType) {
        Set<String> codes = new LinkedHashSet<>();
        if (d.getBoundaries() == null) {
            return List.of();
        }
        for (BoundaryRef b : d.getBoundaries()) {
            if (b.getType().trim().equalsIgnoreCase(checkBoundaryType.trim())) {
                codes.add(b.getCode().trim());
            }
        }
        return new ArrayList<>(codes);
    }

    /** Boundaries to store as {code, type}, one per code (the first type seen wins). */
    public static List<String[]> boundaryRows(CampaignDetails d) {
        Map<String, String> byCode = new LinkedHashMap<>();
        if (d.getBoundaries() == null) {
            return List.of();
        }
        for (BoundaryRef b : d.getBoundaries()) {
            byCode.putIfAbsent(b.getCode().trim(), b.getType().trim());
        }
        return byCode.entrySet().stream().map(e -> new String[]{e.getKey(), e.getValue()}).toList();
    }

    /**
     * The campaign to store. {@code externalId} is its id in the system it came from; partners adding a campaign
     * by hand may have none, and then one is made for them.
     */
    public StoredCampaign toStored(CampaignDetails d, String externalId, String campaignType, long now) {
        DeliveryWindow days = campaignDays(d);
        return StoredCampaign.builder()
                .id(UUID.randomUUID())
                .tenantId(trimToNull(d.getTenantId()))
                .sourceSystem(sourceSystem(d))
                .externalId(externalId)
                .campaignType(campaignType)
                .ownerStage(org.egov.calendar.domain.Stage.ownerChoice(d.getStage(),
                        org.egov.calendar.domain.SourceKind.of(sourceSystem(d))).name())
                .seriesId(trimToNull(d.getSeriesId()))
                .ownerEmail(d.getOwnerEmail() == null || d.getOwnerEmail().isBlank() ? null
                        : d.getOwnerEmail().trim().toLowerCase(Locale.ROOT))
                .campaignNumber(trimToNull(d.getCampaignNumber()))
                .name(d.getCampaignName().trim())
                .projectType(d.getProjectType().trim())
                .organisationName(trimToNull(d.getOrganisationName()))
                .tags(normaliseTags(d.getTags()))
                .planUrl(trimToNull(d.getPlanUrl()))
                .hierarchyType(trimToNull(d.getHierarchyType()))
                .status(CampaignStatus.fromHcm(d.getStatus(), d.getAction()).name())
                .startDate(days.start())
                .endDate(days.end())
                .createdTime(now)
                .lastModifiedTime(now)
                .activities(activities(d.getActivities(), ZoneId.of(properties.getTimezone())))
                .sharedBoundaryCodes(List.of())
                .build();
    }

    /** The team's activities as saved: whole days in the calendar's zone, the text trimmed, earliest first. */
    static List<org.egov.calendar.domain.Activity> activities(List<org.egov.calendar.web.models.CampaignActivity> given,
                                                              ZoneId zone) {
        if (given == null) {
            return List.of();
        }
        return given.stream()
                .map(a -> {
                    DeliveryWindow days = wholeDays(a.getStartDate(), a.getEndDate(), zone);
                    return new org.egov.calendar.domain.Activity(days.start(), days.end(), a.getWhat().trim());
                })
                .sorted(java.util.Comparator.comparingLong(org.egov.calendar.domain.Activity::startDate)
                        .thenComparingLong(org.egov.calendar.domain.Activity::endDate))
                .toList();
    }

    public String additionalDetailsJson(CampaignDetails d) {
        if (d.getAdditionalDetails() == null) {
            return null;
        }
        try {
            return objectMapper.writeValueAsString(d.getAdditionalDetails());
        } catch (JsonProcessingException e) {
            throw new CustomException(ErrorCodes.INVALID_REQUEST_BODY, "CampaignDetails.additionalDetails is not valid JSON");
        }
    }

    /** The campaign as shown, with its stage on {@code today}: PLANNED/CONFIRMED (owner), ONGOING, COMPLETED. */
    public static CalendarCampaign toApi(StoredCampaign c, ZoneId zone, LocalDate today) {
        org.egov.calendar.domain.SourceKind kind = org.egov.calendar.domain.SourceKind.of(c.getSourceSystem());
        String stage = c.getStatus() != null && (c.getStatus().equals("PLANNED") || c.getStatus().equals("ACTIVE")
                || c.getStatus().equals("COMPLETED"))
                ? org.egov.calendar.domain.Stage.on(today, day(c.getStartDate(), zone), day(c.getEndDate(), zone),
                        org.egov.calendar.domain.Stage.ownerChoice(c.getOwnerStage(), kind)).name()
                : null;
        return CalendarCampaign.builder()
                .campaignType(c.getCampaignType())
                .stage(stage)
                .seriesId(c.getSeriesId())
                .country(c.getCountryKey())
                .sourceKind(kind.name())
                .selfReported(kind == org.egov.calendar.domain.SourceKind.PAPER)
                .id(c.getId().toString())
                .tenantId(c.getTenantId())
                .sourceSystem(c.getSourceSystem())
                .externalId(c.getExternalId())
                .campaignNumber(c.getCampaignNumber())
                .campaignName(c.getName())
                .projectType(c.getProjectType())
                .organisationName(c.getOrganisationName())
                .tags(c.getTags())
                .planUrl(c.getPlanUrl())
                .hierarchyType(c.getHierarchyType())
                .status(c.getStatus())
                .startDate(c.getStartDate())
                .endDate(c.getEndDate())
                .days(ClashRuleEngine.days(c.getStartDate(), c.getEndDate()))
                .boundaryCount(c.getBoundaryCount())
                .createdTime(c.getCreatedTime())
                .lastModifiedTime(c.getLastModifiedTime())
                .activities(c.getActivities() == null ? List.of() : c.getActivities().stream()
                        .map(a -> org.egov.calendar.web.models.CampaignActivity.builder()
                                .startDate(a.startDate()).endDate(a.endDate()).what(a.what()).build())
                        .toList())
                .build();
    }

    /** Trimmed, lower case, without blanks or repeats, in the order given. */
    public static List<String> normaliseTags(List<String> tags) {
        if (tags == null) {
            return List.of();
        }
        Set<String> out = new LinkedHashSet<>();
        for (String t : tags) {
            if (StringUtils.hasText(t)) {
                out.add(t.trim().toLowerCase(Locale.ROOT));
            }
        }
        return new ArrayList<>(out);
    }

    private static LocalDate day(long epochMs, ZoneId zone) {
        return LocalDate.ofInstant(Instant.ofEpochMilli(epochMs), zone);
    }

    /** The campaign as shown, with its stage in the configured time zone. */
    public CalendarCampaign toApiNow(StoredCampaign c) {
        ZoneId zone = ZoneId.of(properties.getTimezone());
        CalendarCampaign api = toApi(c, zone, LocalDate.now(zone));
        api.setCampaignTypeName(campaignTypes.nameOf(c.getCampaignType()));
        api.setDisease(campaignTypes.diseaseOf(c.getCampaignType()));
        return api;
    }

    private static String trimToNull(String s) {
        return StringUtils.hasText(s) ? s.trim() : null;
    }
}
