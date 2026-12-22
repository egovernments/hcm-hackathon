package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.CampaignCalendarResponse;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.CampaignImportResult;
import org.egov.calendar.web.models.CampaignImportResult.Action;
import org.egov.calendar.web.models.ErrorDetail;
import org.springframework.stereotype.Service;

import java.nio.file.Path;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Adds a file of campaigns to the calendar. Every row goes through the same checks as a campaign added on its own.
 * Rows are saved one by one: a wrong row is reported and the others are still added.
 */
@Service
@RequiredArgsConstructor
public class CampaignImportService {

    private final CampaignService campaignService;
    private final ClashService clashService;
    private final CampaignValidator validator;
    private final CampaignRepository repository;
    private final CalendarProperties properties;

    /** @param dryRun true to check the file and save nothing */
    public CampaignImportResult importFile(Path file, String fileName, boolean dryRun, User user) {
        List<CampaignFileReader.Entry> entries = CampaignFileReader.read(file, fileName,
                properties.getClash().getDefaultCheckBoundaryType(), ZoneId.of(properties.getTimezone()));
        List<CampaignImportResult.Row> rows = new ArrayList<>();
        for (CampaignFileReader.Entry e : entries) {
            rows.add(e.errors().isEmpty() ? add(e, dryRun, user) : failed(e, e.errors()));
        }
        return CampaignImportResult.builder()
                .responseInfo(ResponseInfoFactory.create(null, true))
                .dryRun(dryRun)
                .rows(rows.size())
                .added(count(rows, Action.ADDED))
                .alreadyInCalendar(count(rows, Action.ALREADY_IN_CALENDAR))
                .failed(count(rows, Action.FAILED))
                .results(rows)
                .build();
    }

    private CampaignImportResult.Row add(CampaignFileReader.Entry e, boolean dryRun, User user) {
        CampaignDetails details = e.details();
        try {
            validator.validateForUpsert(details, false);
            StoredCampaign same = repository.findIdBySource(CampaignFileReader.SOURCE_SYSTEM, details.getId())
                    .map(repository::findById).orElse(null);
            if (same != null) {
                // two partners may both number their campaigns 1, 2, 3: never report one as the other
                return same.getName().equalsIgnoreCase(details.getCampaignName()) ? row(e, Action.ALREADY_IN_CALENDAR).build()
                        : failed(e, Map.of(ErrorCodes.INVALID_CAMPAIGN_ID, "Campaign id " + details.getId()
                                + " is already used by another campaign. Give another id, or leave it empty"));
            }
            if (dryRun) {
                return row(e, Action.WOULD_ADD).flags(clashService.check(null, details, false).getResults().size()).build();
            }
            CampaignCalendarResponse saved = campaignService.addToCalendar(null, details, user);
            return row(e, Action.ADDED).campaignId(saved.getCampaign().getId())
                    .flags(saved.getClashCheck().getResults().size()).build();
        } catch (CustomException ex) {
            return ex.getErrors().containsKey(ErrorCodes.CAMPAIGN_ALREADY_IN_CALENDAR)
                    ? row(e, Action.ALREADY_IN_CALENDAR).build() : failed(e, ex.getErrors());
        }
    }

    private static CampaignImportResult.Row failed(CampaignFileReader.Entry e, Map<String, String> errors) {
        return row(e, Action.FAILED).errors(errors.entrySet().stream()
                .map(x -> ErrorDetail.builder().code(x.getKey()).message(x.getValue()).build()).toList()).build();
    }

    private static CampaignImportResult.Row.RowBuilder row(CampaignFileReader.Entry e, Action action) {
        return CampaignImportResult.Row.builder().row(e.row()).campaignName(e.name()).action(action);
    }

    private static int count(List<CampaignImportResult.Row> rows, Action action) {
        return (int) rows.stream().filter(r -> r.getAction() == action).count();
    }
}
