package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.CampaignStatus;
import org.egov.calendar.domain.ClashDecisionRules;
import org.egov.calendar.domain.ClashStatus;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.ClashRepository;
import org.egov.calendar.repository.ClashRepository.ClashRecord;
import org.egov.calendar.repository.ClashRepository.FoundClash;
import org.egov.calendar.repository.ClashRepository.HistoryRow;
import org.egov.calendar.validator.ClashValidator;
import org.egov.calendar.web.models.ClashDecisionInput;
import org.egov.calendar.web.models.ClashDecisionResponse;
import org.egov.calendar.web.models.ClashHistoryEntry;
import org.egov.calendar.web.models.ClashResult;
import org.egov.calendar.web.models.ClashSearchCriteria;
import org.egov.calendar.web.models.ClashSearchResponse;
import org.egov.calendar.web.models.OtherCampaign;
import org.egov.calendar.web.models.OverlapWindow;
import org.egov.calendar.web.models.RequestInfo;
import org.egov.calendar.web.models.SavedClash;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Keeps the saved clashes up to date and records the owners' decisions.
 *
 * <p>In short: every time a campaign is saved, the clashes the rules find for it are written down
 * (new ones start OPEN), and its earlier clashes that the rules no longer find are closed (RESOLVED).
 * Owners then decide on each open clash through {@link #decide}.
 */
@Service
@RequiredArgsConstructor
public class SavedClashService {

    private static final int DEFAULT_LIMIT = 50;

    static final String NO_LONGER_MEET = "The two campaigns no longer meet the overlap rules: their dates, areas, "
            + "campaign types or stages changed, or the match score is now below the cut-off.";

    private final ClashRepository repository;
    private final org.egov.calendar.repository.CampaignRepository campaigns;
    private final ClashValidator validator;
    private final CalendarProperties properties;
    private final TelemetryService telemetry;
    private final org.egov.calendar.service.notify.NotificationService notifications;

    /**
     * Brings the saved clashes of one campaign in line with a fresh check. Fills clashId and status
     * into the check results. Must run in the same transaction as the campaign save. Returns the ids of
     * the clashes it closed.
     *
     * @param scope    the country the flags belong to (its key), or "default"
     * @param complete false when the check stopped early (too many campaigns); then nothing is closed,
     *                 because a clash missing from the results may just not have been looked at
     */
    public List<UUID> recordForCampaign(UUID campaignId, String scope, CampaignStatus campaignStatus,
                                        List<ClashResult> results, boolean complete) {
        long now = System.currentTimeMillis();
        Map<UUID, ClashRecord> before = repository.lockForCampaign(campaignId).stream()
                .collect(Collectors.toMap(c -> c.otherSide(campaignId), Function.identity()));
        Map<UUID, ClashRecord> beforeById = before.values().stream()
                .collect(Collectors.toMap(ClashRecord::id, Function.identity()));
        List<HistoryRow> history = new ArrayList<>();
        List<UUID> resolved;
        List<UUID> started = new ArrayList<>();
        List<UUID> rose = new ArrayList<>();

        if (campaignStatus == CampaignStatus.PLANNED || campaignStatus == CampaignStatus.ACTIVE) {
            List<UUID> keep = new ArrayList<>();
            for (ClashResult r : results) {
                UUID other = UUID.fromString(r.getOtherCampaign().getId());
                ClashRepository.Saved saved = repository.save(found(scope, campaignId, other, r), now);
                UUID id = saved.id();
                keep.add(id);

                ClashRecord old = before.get(other);
                ClashStatus after;
                if (old == null) {
                    // null "old" but not created: the other campaign's save created it a moment ago
                    after = ClashStatus.OPEN;
                    if (saved.created()) {
                        history.add(system(id, "FOUND", null, after, r.getReason(), now));
                        started.add(id);
                    }
                } else if (old.status().closed()) {
                    after = ClashStatus.OPEN;
                    history.add(system(id, "REOPENED", old.status(), after, r.getReason(), now));
                    started.add(id);
                } else if (old.type() != r.getType()) {
                    after = ClashStatus.OPEN;
                    history.add(system(id, "TYPE_CHANGED", old.status(), after,
                            "Was " + old.type() + ", now " + r.getType() + ". " + r.getReason(), now));
                } else if (rose(old.strength(), r.getStrength())) {
                    after = old.status();
                    history.add(system(id, "STRENGTH_ROSE", old.status(), after,
                            "Was a good match (" + old.matchScore() + "%), now a strong match (" + r.getMatchScore() + "%).", now));
                    rose.add(id);
                } else {
                    after = old.status();
                }
                r.setClashId(id.toString());
                r.setStatus(after);
            }
            List<ClashRepository.Closed> closed = complete
                    ? repository.resolveOthers(campaignId, keep, NO_LONGER_MEET, now, todayStart()) : List.of();
            closed.forEach(c -> history.add(closedStep(c, beforeById.get(c.id()).status(), NO_LONGER_MEET, now)));
            resolved = closed.stream().map(ClashRepository.Closed::id).toList();
        } else {
            // a draft, cancelled, failed or completed campaign takes part in no clash
            String note = "The campaign is now " + campaignStatus + ", so it is no longer checked.";
            List<ClashRepository.Closed> closed = repository.resolveOthers(campaignId, List.of(), note, now, todayStart());
            closed.forEach(c -> history.add(closedStep(c, beforeById.get(c.id()).status(), note, now)));
            resolved = closed.stream().map(ClashRepository.Closed::id).toList();
        }
        repository.addHistory(history);
        // emails are written in this transaction and sent after it (rules 10 and 11)
        notifications.onFlags(started, rose, resolved);
        telemetry.recordAll(history.stream()
                .map(h -> telemetry.row(scope,
                        "AUTO_RESOLVED".equals(h.action()) || "ENDED".equals(h.action())
                                ? TelemetryService.CLASH_CLOSED : TelemetryService.CLASH_FLAGGED,
                        campaignId, h.clashId(), null, java.util.Map.of("step", h.action())))
                .toList());
        return resolved;
    }

    /** Adds clashId and status to preview results for pairs that are already saved. */
    public void markSaved(UUID campaignId, List<ClashResult> results) {
        if (results.isEmpty()) {
            return;
        }
        Map<UUID, ClashRecord> saved = repository.findForCampaign(campaignId).stream()
                .collect(Collectors.toMap(c -> c.otherSide(campaignId), Function.identity()));
        for (ClashResult r : results) {
            ClashRecord c = saved.get(UUID.fromString(r.getOtherCampaign().getId()));
            if (c != null) {
                r.setClashId(c.id().toString());
                r.setStatus(c.status());
            }
        }
    }

    /**
     * An owner's decision on a clash. Two decisions on the same clash at once are handled one after the other.
     *
     * @param user the signed-in partner, or null; a partner decides only for a campaign they added
     */
    @Transactional
    public ClashDecisionResponse decide(RequestInfo requestInfo, ClashDecisionInput input,
                                        org.egov.calendar.repository.UserRepository.User user) {
        validator.validateDecision(input);
        UUID clashId = UUID.fromString(input.getClashId().trim());
        ClashRecord clash = repository.lockById(clashId);
        if (clash == null) {
            throw new CustomException(ErrorCodes.CLASH_NOT_FOUND, "No clash with id " + clashId, HttpStatus.NOT_FOUND);
        }
        UUID acting = actingSide(clash, input.getActingCampaignId().trim());
        CampaignOwner.require(campaigns.findById(acting), user);

        ClashDecisionRules.Outcome outcome = ClashDecisionRules.apply(
                clash.type(), clash.status(), clash.proposedByCampaignId(), input.getDecision(), acting);

        long now = System.currentTimeMillis();
        repository.updateDecision(clashId, outcome.status(), outcome.proposedByCampaignId(), now);
        repository.addHistory(List.of(new HistoryRow(clashId, input.getDecision().name(), acting,
                trimToNull(input.getActedBy()), trimToNull(input.getNote()), clash.status(), outcome.status(), now)));
        telemetry.record(TelemetryService.scope(clash.tenantId()), TelemetryService.CLASH_ACTED_ON, acting, clashId, null,
                java.util.Map.of("decision", input.getDecision().name(), "toStatus", outcome.status().name()));

        ClashRecord updated = repository.findById(clashId);
        return ClashDecisionResponse.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .clash(toApi(updated, repository.findHistory(List.of(clashId)).get(clashId)))
                .build();
    }

    public ClashSearchResponse search(RequestInfo requestInfo, ClashSearchCriteria criteria) {
        validator.validateSearch(criteria);
        if (StringUtils.hasText(criteria.getCountry())) {
            criteria.setCountry(SettingsService.countryKey(criteria.getCountry()));
        }
        int limit = criteria.getLimit() != null ? criteria.getLimit() : DEFAULT_LIMIT;
        int offset = criteria.getOffset() != null ? criteria.getOffset() : 0;
        List<ClashRecord> rows = repository.search(criteria, limit, offset);
        Map<UUID, List<ClashHistoryEntry>> history = Boolean.TRUE.equals(criteria.getIncludeHistory())
                ? repository.findHistory(rows.stream().map(ClashRecord::id).toList())
                : new HashMap<>();
        return ClashSearchResponse.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .clashes(rows.stream().map(r -> toApi(r, history.get(r.id()))).toList())
                .totalCount(repository.count(criteria))
                .build();
    }

    /** The person speaks for one of the two campaigns: matched by this service's id or the HCM id. */
    private static UUID actingSide(ClashRecord clash, String given) {
        for (OtherCampaign side : List.of(clash.low(), clash.high())) {
            if (given.equalsIgnoreCase(side.getId()) || given.equals(side.getExternalId())) {
                return UUID.fromString(side.getId());
            }
        }
        throw new CustomException(ErrorCodes.NOT_PART_OF_CLASH,
                "actingCampaignId must be one of the two campaigns in this clash");
    }

    private SavedClash toApi(ClashRecord c, List<ClashHistoryEntry> history) {
        int cap = properties.getClash().getMaxSharedBoundariesInResponse();
        OverlapWindow overlap = c.overlapStart() == null ? null : OverlapWindow.builder()
                .startDate(c.overlapStart()).endDate(c.overlapEnd()).days(c.overlapDays()).build();
        return SavedClash.builder()
                .id(c.id().toString())
                .tenantId(c.tenantId())
                .country(c.tenantId())
                .type(c.type())
                .matchScore(c.matchScore())
                .strength(c.strength())
                .match(c.scoreDetail())
                .status(c.status())
                .campaigns(List.of(c.low(), c.high()))
                .sharedBoundaries(c.sharedBoundaries().stream().limit(cap).toList())
                .sharedBoundaryCount(c.sharedBoundaryCount())
                .overlap(overlap)
                .gapDays(c.gapDays())
                .reason(c.reason())
                .reasonCode(c.reasonCode())
                .reasonParams(c.reasonParams())
                .proposedByCampaignId(c.proposedByCampaignId() == null ? null : c.proposedByCampaignId().toString())
                .resolutionNote(c.resolutionNote())
                .allowedDecisions(ClashDecisionRules.allowed(c.type(), c.status()))
                .createdTime(c.createdTime())
                .lastModifiedTime(c.lastModifiedTime())
                .resolvedTime(c.resolvedTime())
                .history(history)
                .build();
    }

    /** The pair is always stored smaller id first; text order of the ids matches PostgreSQL's order. */
    /** A good match that became strong: the owners hear about it again (an email goes out once email is on). */
    static boolean rose(String before, String now) {
        return "GOOD".equals(before) && "STRONG".equals(now);
    }

    private static FoundClash found(String scope, UUID campaignId, UUID otherId, ClashResult r) {
        boolean campaignFirst = campaignId.toString().compareTo(otherId.toString()) < 0;
        Long overlapStart = null;
        Long overlapEnd = null;
        Integer overlapDays = null;
        if (r.getOverlaps() != null && !r.getOverlaps().isEmpty()) {
            overlapStart = r.getOverlaps().stream().mapToLong(OverlapWindow::getStartDate).min().orElseThrow();
            overlapEnd = r.getOverlaps().stream().mapToLong(OverlapWindow::getEndDate).max().orElseThrow();
            overlapDays = r.getOverlaps().stream().mapToInt(OverlapWindow::getDays).sum();
        }
        return new FoundClash(scope,
                campaignFirst ? campaignId : otherId,
                campaignFirst ? otherId : campaignId,
                r.getType(), r.getSharedBoundaries(), overlapStart, overlapEnd, overlapDays, r.getGapDays(),
                r.getReason(), r.getReasonCode(), r.getReasonParams(), r.getMatchScore(), r.getStrength(), r.getMatch());
    }

    /** The history step of a closed flag: ENDED when a campaign is over, else AUTO_RESOLVED. */
    private static HistoryRow closedStep(ClashRepository.Closed c, ClashStatus from, String note, long now) {
        return c.status() == ClashStatus.ENDED
                ? system(c.id(), "ENDED", from, ClashStatus.ENDED, ClashRepository.ENDED_NOTE, now)
                : system(c.id(), "AUTO_RESOLVED", from, ClashStatus.RESOLVED, note, now);
    }

    private long todayStart() {
        java.time.ZoneId zone = java.time.ZoneId.of(properties.getTimezone());
        return java.time.LocalDate.now(zone).atStartOfDay(zone).toInstant().toEpochMilli();
    }

    private static HistoryRow system(UUID clashId, String action, ClashStatus from, ClashStatus to, String note, long now) {
        return new HistoryRow(clashId, action, null, "system", note, from, to, now);
    }

    private static String trimToNull(String s) {
        return StringUtils.hasText(s) ? s.trim() : null;
    }
}
