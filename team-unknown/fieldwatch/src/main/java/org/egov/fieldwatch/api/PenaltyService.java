package org.egov.fieldwatch.api;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import java.time.Instant;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * A district supervisor or campaign manager penalises the field supervisor who let a flag pass its time limit. It is never about the worker,
 * and the flag itself stays as it is: only its history gets a line.
 */
@Service
@RequiredArgsConstructor
public class PenaltyService {
    private final PenaltyRepository penalties;
    private final FlagRepository flags;
    private final CampaignDay day;

    @Transactional
    public Dto.Penalty give(long flagId, String comments, Viewer viewer) {
        PenaltyRepository.Target flag = penalties.target(flagId, viewer).orElseThrow(() -> new ApiException(404, "NOT_FOUND", "Flag not found."));
        if (!viewer.isAbove(flag.areaPath())) throw new ApiException(403, "NOT_AUTHORIZED", "Only the people above a field supervisor can give a penalty.");
        if (flag.level() == 1) throw new ApiException(400, "NOT_REPORTED", "This flag is still with the field supervisor.", "Penalty.flagId");
        String supervisor = penalties.fieldSupervisor(flagId, flag.areaPath())
                .orElseThrow(() -> new ApiException(400, "NO_SUPERVISOR", "Nobody is the field supervisor of this area.", "Penalty.flagId"));
        Instant now = day.now();
        String note = comments == null || comments.isBlank() ? null : comments.strip();
        if (!penalties.save(flagId, supervisor, viewer.userId(), now, note)) {
            throw new ApiException(400, "DUPLICATE_PENALTY", "There is a penalty for this flag already.", "Penalty.flagId");
        }
        // Without a status, so that nothing counts this line as a decision about the flag.
        flags.audit(flagId, viewer.userId(), "PENALIZED", null, null, null, note, JsonNodeFactory.instance.objectNode(), now, null);
        return new Dto.Penalty(flagId, supervisor, viewer.userId(), now, note);
    }
}
