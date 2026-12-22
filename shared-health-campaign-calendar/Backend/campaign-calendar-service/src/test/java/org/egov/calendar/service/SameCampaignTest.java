package org.egov.calendar.service;

import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.service.match.PlaceResolver.Listed;
import org.egov.calendar.service.match.PlaceResolver.Places;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class SameCampaignTest {

    private static final UUID A = UUID.randomUUID();
    private static final UUID B = UUID.randomUUID();

    private static StoredCampaign by(String organisation, UUID partner, String source) {
        return StoredCampaign.builder().organisationName(organisation).createdBy(partner).sourceSystem(source).build();
    }

    private static Places names(String... keys) {
        List<Listed> listed = Arrays.stream(keys).map(k -> new Listed(k, k.split("/").length)).toList();
        return new Places(true, "nigeria", listed, List.of(), List.of());
    }

    private static Places codes(String... codes) {
        List<Listed> listed = Arrays.stream(codes).map(c -> new Listed("code:" + c, 0)).toList();
        return new Places(false, null, listed, List.of(), List.of());
    }

    @Test
    void capitalsSpacesAndPunctuationInANameDoNotCount() {
        assertThat(SameCampaign.sameName("SMC - Jos North ", "smc jos  north")).isTrue();
        assertThat(SameCampaign.sameName("Polio Round 1", "Polio Round 2")).isFalse();
        assertThat(SameCampaign.sameName("Round 1.1", "Round 11")).isFalse();
        assertThat(SameCampaign.sameName("पोलियो", "पोलिया")).isFalse();
        assertThat(SameCampaign.sameName("***", "###")).isFalse();
    }

    @Test
    void theOwnerIsTheOrganisationElseTheSignedInPartner() {
        assertThat(SameCampaign.sameOwner(by("Org A", A, "MANUAL"), by("org a", B, "CSV"))).isTrue();
        assertThat(SameCampaign.sameOwner(by("Org A", A, "MANUAL"), by("Org B", B, "MANUAL"))).isFalse();
        assertThat(SameCampaign.sameOwner(by("Org A", A, "MANUAL"), by(null, A, "CSV"))).isTrue();
        assertThat(SameCampaign.sameOwner(by("Org A", A, "MANUAL"), by(null, B, "CSV"))).isFalse();
        assertThat(SameCampaign.sameOwner(by(null, null, "MANUAL"), by(null, null, "CSV"))).isTrue();
        assertThat(SameCampaign.sameOwner(by(null, null, "MANUAL"), by(null, null, "HCM"))).isFalse();
    }

    @Test
    void areasAreComparedInAnyOrder() {
        assertThat(SameCampaign.sameAreas(names("nigeria/plateau/bassa", "nigeria/plateau/jos north"),
                names("nigeria/plateau/jos north", "nigeria/plateau/bassa"))).isTrue();
        assertThat(SameCampaign.sameAreas(names("nigeria/plateau/bassa"),
                names("nigeria/plateau/bassa", "nigeria/plateau/jos north"))).isFalse();
        assertThat(SameCampaign.sameAreas(codes("X", "Y"), codes("Y", "X"))).isTrue();
        assertThat(SameCampaign.sameAreas(codes(), codes())).isFalse();
        assertThat(SameCampaign.sameAreas(codes("X"), names("nigeria"))).isFalse();
    }
}
