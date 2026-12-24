package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.CampaignStatus;
import org.egov.calendar.domain.DeliveryWindow;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.CalendarCampaign;
import org.egov.calendar.web.models.CampaignCalendarResponse;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.egov.calendar.web.models.CampaignSearchResponse;
import org.egov.calendar.web.models.ClashCheckResponse;
import org.egov.calendar.web.models.ClashResult;
import org.egov.calendar.web.models.RequestInfo;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.ZoneId;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class CampaignService {

    private static final int DEFAULT_SEARCH_LIMIT = 50;

    static final String CREATED = "CREATED";
    static final String UPDATED = "UPDATED";

    private final CampaignValidator validator;
    private final CampaignMapper mapper;
    private final CampaignRepository repository;
    private final ClashService clashService;
    private final SavedClashService savedClashService;
    private final TelemetryService telemetry;
    private final CampaignLookup campaignLookup;
    private final CalendarProperties properties;
    private final org.egov.calendar.service.notify.NotificationService notifications;
    private final org.egov.calendar.service.audit.AuditLog auditLog;

    /** Partners' logos, shown with their campaigns; absent in unit tests that build this service by hand. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private org.egov.calendar.service.auth.PartnerLogoService partnerLogos;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private org.egov.calendar.service.area.ShownCountries shownCountries;

    /**
     * A campaign just created in HCM (or added by a partner) goes into the calendar. Refused (409) when the same
     * campaign is already there, by its id or, for a partner's campaign, by its details ({@link SameCampaign}): use
     * {@link #syncToCalendar} for changes.
     */
    @Transactional
    public CampaignCalendarResponse addToCalendar(RequestInfo requestInfo, CampaignDetails details) {
        return addToCalendar(requestInfo, details, null);
    }

    /** @param user the signed-in partner, or null (HCM, or nobody signed in) */
    @Transactional
    public CampaignCalendarResponse addToCalendar(RequestInfo requestInfo, CampaignDetails details,
                                                  org.egov.calendar.repository.UserRepository.User user) {
        return save(requestInfo, details, true, user, null);
    }

    /**
     * A campaign changed in HCM (dates, areas, interventions, stage, status): the calendar copy is replaced by
     * what is sent and its clashes are checked again. A campaign not yet in the calendar is added, so an
     * edit is never lost.
     */
    @Transactional
    public CampaignCalendarResponse syncToCalendar(RequestInfo requestInfo, CampaignDetails details) {
        return syncToCalendar(requestInfo, details, null);
    }

    @Transactional
    public CampaignCalendarResponse syncToCalendar(RequestInfo requestInfo, CampaignDetails details,
                                                   org.egov.calendar.repository.UserRepository.User user) {
        return syncToCalendar(requestInfo, details, user, null);
    }

    /** @param reason why the campaign is being changed, as the person chose it on the edit screen; kept in its history */
    @Transactional
    public CampaignCalendarResponse syncToCalendar(RequestInfo requestInfo, CampaignDetails details,
                                                   org.egov.calendar.repository.UserRepository.User user, String reason) {
        checkReason(reason);
        return save(requestInfo, details, false, user, reason);
    }

    /** Most characters of a reason for a change or a delete. */
    public static final int MAX_REASON = 200;

    private static void checkReason(String reason) {
        if (reason != null && reason.trim().length() > MAX_REASON) {
            throw new CustomException(ErrorCodes.INVALID_FIELD_LENGTH, "reason must be at most " + MAX_REASON + " characters");
        }
    }

    /**
     * Saves the campaign, checks it against the others and keeps its saved clashes up to date, all in one
     * transaction.
     * <ul>
     *   <li>Planned or active: clashes found are saved; earlier ones no longer found are closed.</li>
     *   <li>Draft: the check is shown as a preview only; its earlier clashes are closed.</li>
     *   <li>Cancelled, failed or completed: not checked; its earlier clashes are closed.</li>
     * </ul>
     */
    private CampaignCalendarResponse save(RequestInfo requestInfo, CampaignDetails details, boolean addOnly,
                                          org.egov.calendar.repository.UserRepository.User user, String reason) {
        fillFromPartner(details, addOnly, user);
        String source = details == null ? null : CampaignMapper.sourceSystem(details);
        // a partner adding a campaign by hand may have no id of their own: one is made for them
        boolean idOptional = addOnly && !CampaignMapper.DEFAULT_SOURCE_SYSTEM.equals(source);
        validator.validateForUpsert(details, idOptional);
        if (!org.springframework.util.StringUtils.hasText(details.getId())) {
            details.setId("CAL-" + UUID.randomUUID());
        }
        String externalId = details.getId().trim();
        details.setId(externalId);
        // areas are checked before anything is written, so a wrong name changes nothing
        ClashService.Resolved resolved = clashService.resolve(details);
        String countryKey = resolved.places().countryKey();
        StoredCampaign toSave = toStored(details, externalId, resolved, user);
        // one save at a time, so two campaigns saved together still find each other
        repository.lockForSave();

        StoredCampaign before = repository.findIdBySource(source, externalId)
                .map(repository::findById)
                .orElse(null);
        if (addOnly && before != null) {
            throw new CustomException(ErrorCodes.CAMPAIGN_ALREADY_IN_CALENDAR,
                    "Campaign " + externalId + " is already in the calendar. "
                            + "Use /v1/campaign/syncToCalendar to update it.", HttpStatus.CONFLICT);
        }
        if (before != null) {
            CampaignOwner.require(before, user);
        } else {
            findSame(toSave, resolved.places()).ifPresent(same -> {
                throw new CustomException(ErrorCodes.CAMPAIGN_ALREADY_IN_CALENDAR, "\"" + same.getName()
                        + "\" is already in the calendar with the same type, dates and areas (id " + same.getExternalId()
                        + "). Use /v1/campaign/syncToCalendar to update it.", HttpStatus.CONFLICT);
            });
        }

        // the stored copy before the change, for the audit log (with its codes and areas)
        org.egov.calendar.service.audit.CampaignDiff.Snapshot beforeSnapshot = before == null ? null : auditLog.snapshot(before);

        UUID id = repository.upsert(toSave, mapper.additionalDetailsJson(details), CampaignMapper.boundaryRows(details),
                details.getOwnerEmail() != null);
        repository.savePlaces(id, countryKey, resolved.places().areaMode() ? resolved.places().listed() : List.of(),
                resolved.places().indexKeys());
        // what changed goes into the audit log in this transaction; a save that changes nothing writes nothing
        auditLog.campaignSaved(id, beforeSnapshot, auditLog.snapshot(repository.findById(id)),
                actor(requestInfo, user, source), toSave.getSourceSystem(), countryKey, reason);
        CampaignStatus status = CampaignStatus.valueOf(toSave.getStatus());
        String scope = TelemetryService.scope(countryKey);

        ClashCheckResponse check;
        List<UUID> closed;
        if (status == CampaignStatus.PLANNED || status == CampaignStatus.ACTIVE) {
            // full list of shared areas is saved; the response is trimmed below
            ClashService.CheckRun run = clashService.run(requestInfo, details, resolved, id, Integer.MAX_VALUE);
            check = run.response();
            closed = savedClashService.recordForCampaign(id, scope, status, check.getResults(), run.complete());
        } else if (status == CampaignStatus.DRAFT) {
            check = clashService.run(requestInfo, details, resolved, id, Integer.MAX_VALUE).response();
            closed = savedClashService.recordForCampaign(id, scope, status, List.of(), true);
            ClashService.addWarning(check, ClashService.warning(ClashService.WARN_DRAFT_PREVIEW_ONLY, java.util.Map.of(),
                    "This is a draft: the flags above are a preview and are not saved until it is published."));
        } else {
            check = clashService.notChecked(requestInfo, resolved.setting(), status.name());
            closed = savedClashService.recordForCampaign(id, scope, status, List.of(), true);
        }
        trimSharedBoundaries(check.getResults());
        boolean listedBefore = before != null && ("PLANNED".equals(before.getStatus()) || "ACTIVE".equals(before.getStatus()));
        if ((status == CampaignStatus.PLANNED || status == CampaignStatus.ACTIVE) && !listedBefore) {
            // a campaign coming to a place: people signed up for it hear once
            notifications.onCampaignListed(repository.findById(id),
                    resolved.places().areaMode() ? resolved.places().listed().stream()
                            .map(org.egov.calendar.service.match.PlaceResolver.Listed::key).toList() : List.of(),
                    CampaignMapper.boundaryRows(details).stream().map(b -> b[0]).toList());
        }

        java.util.Map<String, Object> event = new java.util.LinkedHashMap<>();
        event.put("status", toSave.getStatus());
        if (before != null) {
            event.put("datesChanged", before.getStartDate() != toSave.getStartDate()
                    || before.getEndDate() != toSave.getEndDate());
            event.put("statusChanged", !before.getStatus().equals(toSave.getStatus()));
        }
        telemetry.record(scope, before == null ? TelemetryService.CAMPAIGN_ADDED : TelemetryService.CAMPAIGN_UPDATED,
                id, null, toSave.getSourceSystem(), event);

        CampaignCalendarResponse.CampaignCalendarResponseBuilder response = CampaignCalendarResponse.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .action(before == null ? CREATED : UPDATED)
                .campaign(mapper.toApiNow(repository.findById(id)))
                .closedClashIds(closed.isEmpty() ? null : closed.stream().map(UUID::toString).toList())
                .clashCheck(check);
        if (before != null) {
            response.previousStartDate(before.getStartDate())
                    .previousEndDate(before.getEndDate())
                    .previousStatus(before.getStatus());
        }
        return response.build();
    }

    /** A signed-in partner's email, organisation and source, unless the request gives others. */
    private static void fillFromPartner(CampaignDetails details, boolean addOnly,
                                        org.egov.calendar.repository.UserRepository.User user) {
        if (user == null || details == null) {
            return;
        }
        if (addOnly && details.getOwnerEmail() == null) {
            details.setOwnerEmail(user.email());
        }
        // an edit sends back the platform's name as the organisation (StoredCampaign.runBy): keep the partner's own
        if (StoredCampaign.isPulledIn(details.getSourceSystem(), details.getId())
                && details.getSourceSystem().trim().equalsIgnoreCase(details.getOrganisationName())) {
            details.setOrganisationName(null);
        }
        if (!org.springframework.util.StringUtils.hasText(details.getOrganisationName()) && user.organisation() != null) {
            details.setOrganisationName(user.organisation());
        }
        // a signed-in partner's campaign is entered in the calendar, not taken from HCM
        if (!org.springframework.util.StringUtils.hasText(details.getSourceSystem())) {
            details.setSourceSystem("MANUAL");
        }
        CampaignOwner.requireNotHcm(details.getSourceSystem(), user);
    }

    private StoredCampaign toStored(CampaignDetails details, String externalId, ClashService.Resolved resolved,
                                    org.egov.calendar.repository.UserRepository.User user) {
        return mapper.toStored(details, externalId, resolved.type().code(), System.currentTimeMillis()).toBuilder()
                .countryKey(resolved.places().countryKey())
                .createdBy(user == null ? null : user.id())
                .lastModifiedBy(user == null ? null : user.id())
                .build();
    }

    /** A partner's campaign as it would be saved, with its places. */
    public record Unsaved(StoredCampaign campaign, org.egov.calendar.service.match.PlaceResolver.Places places) {

        /** The same campaign twice in one file. */
        public boolean sameAs(Unsaved o) {
            return SameCampaign.sameName(campaign.getName(), o.campaign.getName())
                    && campaign.getCampaignType().equals(o.campaign.getCampaignType())
                    && campaign.getStartDate() == o.campaign.getStartDate() && campaign.getEndDate() == o.campaign.getEndDate()
                    && SameCampaign.sameOwner(campaign, o.campaign) && SameCampaign.sameAreas(places, o.places);
        }
    }

    /** What would be saved for this partner campaign. Its type and areas are checked; nothing is saved. */
    public Unsaved prepare(CampaignDetails details, org.egov.calendar.repository.UserRepository.User user) {
        fillFromPartner(details, true, user);
        ClashService.Resolved resolved = clashService.resolve(details);
        return new Unsaved(toStored(details, details.getId(), resolved, user), resolved.places());
    }

    /** Whether this campaign is in the calendar already under another id. */
    public boolean isInCalendar(Unsaved c) {
        return findSame(c.campaign(), c.places()).isPresent();
    }

    /** The same campaign saved under another id. HCM's own campaigns are known by their HCM id only. */
    private Optional<StoredCampaign> findSame(StoredCampaign c, org.egov.calendar.service.match.PlaceResolver.Places places) {
        if (CampaignMapper.DEFAULT_SOURCE_SYSTEM.equals(c.getSourceSystem())) {
            return Optional.empty();
        }
        ZoneId zone = ZoneId.of(properties.getTimezone());
        DeliveryWindow first = CampaignMapper.wholeDays(c.getStartDate(), c.getStartDate(), zone);
        DeliveryWindow last = CampaignMapper.wholeDays(c.getEndDate(), c.getEndDate(), zone);
        List<StoredCampaign> close = repository.findByTypeAndDays(c.getCampaignType(), first.start(), first.end(),
                        last.start(), last.end()).stream()
                .filter(o -> o.getCampaignType() != null || CampaignTypeService.key(o.getProjectType()).equals(c.getCampaignType()))
                .filter(o -> SameCampaign.sameName(o.getName(), c.getName()) && SameCampaign.sameOwner(o, c))
                .toList();
        List<UUID> ids = close.stream().map(StoredCampaign::getId).toList();
        var listed = repository.findListedAreas(ids);
        var keys = repository.findIndexKeys(ids);
        return close.stream().filter(o -> SameCampaign.sameAreas(places,
                ClashService.storedPlaces(o, listed.get(o.getId()), keys.get(o.getId())))).findFirst();
    }

    /**
     * Deletes a campaign from the calendar. Only the signed-in partner who added it may: without a sign-in 401,
     * anyone else 403. HCM campaigns and campaigns added without a sign-in have no such partner, so they are
     * not deleted here (HCM cancels its campaigns with a sync). Its flags with other campaigns go with it.
     *
     * @param user   the signed-in partner, or null
     * @param reason why it is being deleted, as the person chose it; kept in its history
     */
    @Transactional
    public org.egov.calendar.web.models.CampaignDeleteResponse delete(RequestInfo requestInfo, String id, String sourceSystem,
                                                                     org.egov.calendar.repository.UserRepository.User user,
                                                                     String reason) {
        if (user == null) {
            throw new CustomException(ErrorCodes.SIGN_IN_REQUIRED, "Sign in with Google to delete a campaign you added",
                    HttpStatus.UNAUTHORIZED);
        }
        if (!org.springframework.util.StringUtils.hasText(id) || id.trim().length() > 128) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_ID,
                    "Campaign.id is required: this service's campaign id, or its id in the system it came from");
        }
        checkReason(reason);
        // one change at a time, as for saves, so a campaign being saved never compares with a half-deleted one
        repository.lockForSave();
        StoredCampaign campaign = campaignLookup.find(id.trim(), sourceSystem);
        if (campaign == null) {
            throw new CustomException(ErrorCodes.CAMPAIGN_NOT_FOUND, "No campaign with id " + id.trim(), HttpStatus.NOT_FOUND);
        }
        if (!user.id().equals(campaign.getCreatedBy())) {
            throw new CustomException(ErrorCodes.NOT_YOUR_CAMPAIGN, "Only the partner who added this campaign can delete it",
                    HttpStatus.FORBIDDEN);
        }
        int flags = repository.countFlags(campaign.getId());
        repository.delete(campaign.getId());
        // what was deleted, for the history: never the owner's email
        java.util.Map<String, Object> changes = new java.util.LinkedHashMap<>();
        changes.put("name", org.egov.calendar.service.audit.CampaignDiff.fromTo(campaign.getName(), null));
        changes.put("status", org.egov.calendar.service.audit.CampaignDiff.fromTo(campaign.getStatus(), null));
        changes.put("removedFlags", flags);
        if (reason != null && !reason.isBlank()) {
            changes.put("reason", reason.trim());
        }
        auditLog.record(org.egov.calendar.service.audit.AuditLog.CAMPAIGN, campaign.getId().toString(),
                org.egov.calendar.service.audit.AuditLog.DELETED, changes,
                org.egov.calendar.service.audit.Actor.partner(user.id(), requestInfo), campaign.getSourceSystem(),
                campaign.getCountryKey());
        telemetry.record(TelemetryService.scope(campaign.getCountryKey()), TelemetryService.CAMPAIGN_DELETED, campaign.getId(), null,
                campaign.getSourceSystem(), java.util.Map.of("removedFlags", flags));
        return org.egov.calendar.web.models.CampaignDeleteResponse.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .campaignId(campaign.getId().toString())
                .externalId(campaign.getExternalId())
                .sourceSystem(campaign.getSourceSystem())
                .campaignName(campaign.getName())
                .removedFlags(flags)
                .build();
    }

    /**
     * One campaign with all its areas and its open flags. {@code id} is this service's id, or the id in the
     * system it came from (with sourceSystem when it is not HCM).
     */
    public org.egov.calendar.web.models.CampaignDetailResponse detail(String id, String sourceSystem) {
        StoredCampaign campaign = campaignLookup.find(id.trim(), sourceSystem);
        if (campaign == null) {
            throw new CustomException(ErrorCodes.CAMPAIGN_NOT_FOUND, "No campaign with id " + id, HttpStatus.NOT_FOUND);
        }
        List<org.egov.calendar.web.models.BoundaryRef> boundaries = repository.findBoundaries(campaign.getId()).stream()
                .map(b -> org.egov.calendar.web.models.BoundaryRef.builder().code(b[0]).type(b[1]).build())
                .toList();
        List<org.egov.calendar.domain.ClashStatus> open = java.util.Arrays.stream(org.egov.calendar.domain.ClashStatus.values())
                .filter(s -> !s.closed()).toList();
        var clashes = savedClashService.search(null, org.egov.calendar.web.models.ClashSearchCriteria.builder()
                .campaignIds(List.of(campaign.getId().toString()))
                .statuses(open)
                .limit(org.egov.calendar.validator.ClashValidator.MAX_LIMIT)
                .build()).getClashes();
        StoredCampaign withCount = campaign.toBuilder().boundaryCount(boundaries.size()).build();
        CalendarCampaign api = mapper.toApiNow(withCount);
        if (partnerLogos != null) {
            api.setOrganisationLogoUrl(partnerLogos.urlsOf(List.of(campaign)).get(campaign.getId()));
        }
        return org.egov.calendar.web.models.CampaignDetailResponse.builder()
                .responseInfo(ResponseInfoFactory.create(null, true))
                .campaign(api)
                .areas(repository.findListedAreas(List.of(campaign.getId())).getOrDefault(campaign.getId(), List.of())
                        .stream().map(org.egov.calendar.service.match.PlaceResolver.Listed::key).sorted().toList())
                .boundaries(boundaries)
                .clashes(clashes)
                .calendarFilePath("/v1/calendar/campaign/" + campaign.getId() + ".ics")
                .build();
    }

    public CampaignSearchResponse search(RequestInfo requestInfo, CampaignSearchCriteria criteria) {
        return search(requestInfo, criteria, null);
    }

    /** @param user the signed-in partner, or null; needed for "mine" */
    public CampaignSearchResponse search(RequestInfo requestInfo, CampaignSearchCriteria criteria,
                                         org.egov.calendar.repository.UserRepository.User user) {
        validator.validateSearch(criteria);
        criteria.setAddedBy(null);
        criteria.setShownCountries(null);
        if (Boolean.TRUE.equals(criteria.getMine())) {
            if (user == null) {
                throw new CustomException(ErrorCodes.SIGN_IN_REQUIRED, "Sign in with Google to see your campaigns (mine: true)",
                        HttpStatus.UNAUTHORIZED);
            }
            criteria.setAddedBy(user.id());
        } else if (shownCountries != null || properties.getCountries() != null) {
            // the calendar shows only the shown countries (from MDMS, else calendar.countries; empty: all); a
            // partner's own list shows all
            List<String> shown = shownCountries != null ? shownCountries.keys()
                    : properties.getCountries().stream().filter(org.springframework.util.StringUtils::hasText)
                    .map(c -> org.egov.calendar.service.area.ShownCountries.resolve(c).key()).distinct().toList();
            if (!shown.isEmpty()) {
                criteria.setShownCountries(shown);
            }
        }
        int limit = criteria.getLimit() != null ? criteria.getLimit() : DEFAULT_SEARCH_LIMIT;
        int offset = criteria.getOffset() != null ? criteria.getOffset() : 0;
        List<StoredCampaign> found = repository.search(criteria, limit, offset);
        java.util.Map<UUID, String> logoUrls = partnerLogos == null ? java.util.Map.of()
                : partnerLogos.urlsOf(found);
        List<CalendarCampaign> campaigns = found.stream()
                .map(c -> {
                    CalendarCampaign api = mapper.toApiNow(c);
                    api.setOrganisationLogoUrl(logoUrls.get(c.getId()));
                    if (user != null) {
                        api.setAddedByMe(user.id().equals(c.getCreatedBy()));
                    }
                    return api;
                })
                .toList();
        return CampaignSearchResponse.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .campaigns(campaigns)
                .totalCount(repository.count(criteria))
                .build();
    }

    /** Who saved the campaign, for the audit log: a signed-in partner, HCM, or a partner without sign-in. */
    private static org.egov.calendar.service.audit.Actor actor(RequestInfo requestInfo,
                                                               org.egov.calendar.repository.UserRepository.User user,
                                                               String sourceSystem) {
        if (user != null) {
            return org.egov.calendar.service.audit.Actor.partner(user.id(), requestInfo);
        }
        return CampaignMapper.DEFAULT_SOURCE_SYSTEM.equals(sourceSystem)
                ? org.egov.calendar.service.audit.Actor.hcm(requestInfo)
                : org.egov.calendar.service.audit.Actor.partner(null, requestInfo);
    }

    private void trimSharedBoundaries(List<ClashResult> results) {
        int cap = properties.getClash().getMaxSharedBoundariesInResponse();
        for (ClashResult r : results) {
            if (r.getSharedBoundaries() != null && r.getSharedBoundaries().size() > cap) {
                r.setSharedBoundaries(r.getSharedBoundaries().subList(0, cap));
            }
        }
    }

}
