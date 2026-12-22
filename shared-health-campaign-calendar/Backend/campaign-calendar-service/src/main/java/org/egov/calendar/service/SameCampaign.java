package org.egov.calendar.service;

import org.egov.calendar.domain.SourceKind;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.service.match.PlaceResolver;
import org.egov.calendar.service.match.PlaceResolver.Listed;
import org.egov.calendar.service.match.PlaceResolver.Places;

import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Whether two campaigns are one campaign added twice: same name, type, first and last day, areas and owner. The type
 * and days are compared when the saved campaigns are looked up; this class compares the rest.
 */
final class SameCampaign {

    private SameCampaign() {
    }

    /** Capitals, spaces and punctuation don't count; every letter and number does ("Round 1" is not "Round 2"). */
    static boolean sameName(String a, String b) {
        String x = key(a);
        return x.isEmpty() ? String.valueOf(a).trim().equals(String.valueOf(b).trim()) : x.equals(key(b));
    }

    /**
     * The same organisation. When one of them gives none: the same signed-in partner. When neither gives one there is
     * nothing to tell them apart, so they count as the same, except next to a campaign from HCM.
     */
    static boolean sameOwner(StoredCampaign a, StoredCampaign b) {
        String x = key(a.getOrganisationName());
        String y = key(b.getOrganisationName());
        if (!x.isEmpty() && !y.isEmpty()) {
            return x.equals(y);
        }
        if (a.getCreatedBy() != null && a.getCreatedBy().equals(b.getCreatedBy())) {
            return true;
        }
        return x.isEmpty() && y.isEmpty() && SourceKind.of(a.getSourceSystem()) != SourceKind.HCM
                && SourceKind.of(b.getSourceSystem()) != SourceKind.HCM;
    }

    /** The same places, in any order. Names are compared with names and HCM codes with HCM codes. */
    static boolean sameAreas(Places a, Places b) {
        if (a.areaMode() != b.areaMode()) {
            return false;
        }
        Set<String> x = keys(a);
        return !x.isEmpty() && x.equals(keys(b));
    }

    private static Set<String> keys(Places p) {
        List<Listed> places = p.areaMode() ? PlaceResolver.leaves(p.listed()) : p.listed();
        return places.stream().map(Listed::key).collect(Collectors.toSet());
    }

    private static String key(String s) {
        return s == null ? "" : Normalizer.normalize(s, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{M}\\p{N}]+", " ").trim();
    }
}
