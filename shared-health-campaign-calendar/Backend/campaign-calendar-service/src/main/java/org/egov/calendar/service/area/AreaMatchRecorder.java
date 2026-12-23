package org.egov.calendar.service.area;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.repository.AreaMatchRepository;
import org.egov.calendar.repository.AreaRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Map;

/**
 * Saves how a name was matched in its own transaction, so a name that waits for the administrator is kept even when
 * the campaign it came with is refused.
 */
@Component
@RequiredArgsConstructor
public class AreaMatchRecorder {

    private final AreaMatchRepository matches;
    private final AreaRepository areas;

    /** @param aliasHierarchy with aliasCode: also remember that this HCM code means the matched place */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void record(AreaMatchRepository.AreaMatch match, String aliasHierarchy, String aliasCode) {
        matches.save(match);
        if (aliasCode != null && match.areaKey() != null) {
            areas.upsertAliases(aliasHierarchy, Map.of(aliasCode, match.areaKey()));
        }
    }
}
