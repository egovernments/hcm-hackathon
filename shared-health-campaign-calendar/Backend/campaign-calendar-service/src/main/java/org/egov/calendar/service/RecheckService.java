package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.egov.calendar.domain.CampaignStatus;
import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.service.match.PlaceResolver;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.RecheckResponse;
import org.egov.calendar.web.models.RequestInfo;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Works every saved flag out again with today's rules: stages move on with the dates (planned, ongoing,
 * completed), settings change, and area lists are uploaded after campaigns were saved. Flags that no longer
 * meet the rules are closed; new ones are opened. Each campaign is done in its own transaction.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RecheckService {

    private final CampaignRepository campaignRepository;
    private final ClashRuleRepository ruleRepository;
    private final PlaceResolver placeResolver;
    private final ClashService clashService;
    private final SavedClashService savedClashService;
    private final TransactionTemplate transactionTemplate;
    private final org.egov.calendar.service.audit.AuditLog auditLog;
    private final CampaignTypeService campaignTypes;

    private final AtomicBoolean running = new AtomicBoolean();

    /** Re-checks every planned or active campaign. Returns null when a re-check is already running here. */
    public RecheckResponse recheckAll(RequestInfo requestInfo) {
        if (!running.compareAndSet(false, true)) {
            return null;
        }
        long started = System.currentTimeMillis();
        int checked = 0;
        int flagged = 0;
        int closed = 0;
        int failed = 0;
        try {
            List<UUID> ids = campaignRepository.findCheckedIds();
            // first every campaign's places, so no campaign is missed because its places were not worked out yet
            for (UUID id : ids) {
                try {
                    transactionTemplate.executeWithoutResult(status -> refreshPlaces(id));
                } catch (RuntimeException e) {
                    log.warn("Places of campaign {} not refreshed: {}", id, e.getMessage());
                }
            }
            for (UUID id : ids) {
                try {
                    int[] r = transactionTemplate.execute(status -> recheckOne(requestInfo, id));
                    if (r != null) {
                        checked++;
                        flagged += r[0];
                        closed += r[1];
                    }
                } catch (RuntimeException e) {
                    failed++;
                    log.warn("Re-check of campaign {} failed: {}", id, e.getMessage());
                }
            }
        } finally {
            running.set(false);
        }
        log.info("Re-check done: {} campaigns, {} flags found, {} closed, {} failed", checked, flagged, closed, failed);
        return RecheckResponse.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .campaignsChecked(checked)
                .flagsFound(flagged)
                .flagsClosed(closed)
                .campaignsFailed(failed)
                .tookMs(System.currentTimeMillis() - started)
                .build();
    }

    /** The rules and places of a saved campaign, worked out again from its area list or codes, and stored. */
    private ClashService.Resolved refreshPlaces(UUID id) {
        // waits for saves, so a campaign changed a moment ago is not given its old places back
        campaignRepository.lockForSave();
        StoredCampaign c = campaignRepository.findById(id);
        if (c == null) {
            return null;
        }
        // a type added to the list later (or a new alias) is picked up here
        CampaignTypeService.Resolved type = campaignTypes.find(c.getProjectType());
        if (type == null) {
            type = new CampaignTypeService.Resolved(c.getCampaignType() != null ? c.getCampaignType()
                    : CampaignTypeService.key(c.getProjectType()), c.getProjectType(), false);
        } else if (!type.code().equals(c.getCampaignType())) {
            campaignRepository.setCampaignType(id, type.code());
        }
        List<PlaceResolver.Listed> saved = campaignRepository.findListedAreas(List.of(id)).getOrDefault(id, List.of());
        List<PlaceResolver.Listed> listed = placeResolver.withMissingFoundAgain(saved);
        ClashSetting setting = ruleRepository.findSetting(null);
        if (listed == null) {
            // a place it listed is no longer in the area list and cannot be found again by its names: keep everything
            // as saved, so a re-check never drops a place or a flag
            log.warn("A place of campaign {} is no longer in the area list; its saved places are kept", id);
            return new ClashService.Resolved(setting, new PlaceResolver.Places(false, null, List.of(), List.of(),
                    new java.util.ArrayList<>()), type);
        }
        List<String[]> boundaries = campaignRepository.findBoundaries(id);
        PlaceResolver.Places places = placeResolver.fromStored(listed, boundaries, c.getHierarchyType(),
                setting.checkBoundaryType());
        if (places.countryKey() != null) {
            ClashSetting own = ruleRepository.findSetting(places.countryKey());
            if (!own.checkBoundaryType().equalsIgnoreCase(setting.checkBoundaryType())) {
                places = placeResolver.fromStored(listed, boundaries, c.getHierarchyType(), own.checkBoundaryType());
            }
            setting = own;
        }
        if (places.listed().isEmpty() && places.indexKeys().isEmpty()) {
            // nothing could be worked out (for example its areas were taken out of the area list): keep what is
            // saved, so a re-check never empties a campaign's places or country and it does not vanish from search
            log.warn("Places of campaign {} not found again; its saved places are kept", id);
            return new ClashService.Resolved(setting, places, type);
        }
        campaignRepository.savePlaces(id, places.countryKey(), places.areaMode() ? places.listed() : List.of(),
                places.indexKeys());
        // a new area list can change a campaign's country and places: the audit log notes it (nothing when unchanged)
        List<String> codes = boundaries.stream().map(b -> b[0]).toList();
        List<String> areasAfter = places.areaMode()
                ? places.listed().stream().filter(l -> l.level() > 0).map(PlaceResolver.Listed::key).toList() : List.of();
        auditLog.campaignSaved(id,
                org.egov.calendar.service.audit.CampaignDiff.Snapshot.of(c, codes,
                        saved.stream().map(PlaceResolver.Listed::key).toList()),
                org.egov.calendar.service.audit.CampaignDiff.Snapshot.of(
                        c.toBuilder().countryKey(places.countryKey()).build(), codes, areasAfter),
                org.egov.calendar.service.audit.Actor.system(), c.getSourceSystem(), places.countryKey());
        return new ClashService.Resolved(setting, places, type);
    }

    /** {flags found, flags closed}, or null when the campaign is gone or no longer checked. */
    private int[] recheckOne(RequestInfo requestInfo, UUID id) {
        campaignRepository.lockForSave();
        StoredCampaign c = campaignRepository.findById(id);
        if (c == null) {
            return null;
        }
        CampaignStatus status = CampaignStatus.valueOf(c.getStatus());
        if (status != CampaignStatus.PLANNED && status != CampaignStatus.ACTIVE) {
            return null;
        }
        ClashService.Resolved resolved = refreshPlaces(id);
        PlaceResolver.Places places = resolved.places();
        if (places.listed().isEmpty() && places.indexKeys().isEmpty()) {
            // its places could not be worked out again: its saved places and flags stay as they are
            return new int[]{0, 0};
        }
        ClashService.CheckRun run = clashService.run(requestInfo, details(c), resolved, id, Integer.MAX_VALUE);
        List<UUID> closedIds = savedClashService.recordForCampaign(id, TelemetryService.scope(places.countryKey()),
                status, run.response().getResults(), run.complete());
        return new int[]{run.response().getResults().size(), closedIds.size()};
    }

    /** The saved campaign as the rules read it. */
    static CampaignDetails details(StoredCampaign c) {
        return CampaignDetails.builder()
                .id(c.getExternalId())
                .tenantId(c.getTenantId())
                .sourceSystem(c.getSourceSystem())
                .campaignName(c.getName())
                .organisationName(c.getOrganisationName())
                .projectType(c.getProjectType())
                .stage(c.getOwnerStage())
                .seriesId(c.getSeriesId())
                .hierarchyType(c.getHierarchyType())
                .startDate(c.getStartDate())
                .endDate(c.getEndDate())
                .build();
    }
}
