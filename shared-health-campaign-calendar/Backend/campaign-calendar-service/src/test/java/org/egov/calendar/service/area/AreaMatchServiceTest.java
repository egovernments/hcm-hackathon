package org.egov.calendar.service.area;

import org.egov.calendar.repository.AreaMatchRepository;
import org.egov.calendar.repository.AreaMatchRepository.AreaMatch;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.egov.calendar.service.audit.AuditLog;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** A campaign's HCM codes (and partners' names) are put on the area list, with what was corrected remembered. */
class AreaMatchServiceTest {

    private final AreaRepository areas = mock(AreaRepository.class);
    private final AreaMatchRepository matches = mock(AreaMatchRepository.class);
    private final AreaNameAi ai = mock(AreaNameAi.class);
    private final AreaMatchRecorder recorder = mock(AreaMatchRecorder.class);
    private final AuditLog auditLog = mock(AuditLog.class);
    private AreaMatchService service;

    private static final AreaRow NIGERIA = new AreaRow("nigeria", "Nigeria", 1, "Country", null, "nigeria", "Nigeria");
    private static final AreaRow KOGI = state("Kogi");
    private static final AreaRow BAUCHI = state("Bauchi");
    private static final AreaRow BASSA_KOGI = lga(KOGI, "Bassa");
    private static final AreaRow JAMAARE = lga(BAUCHI, "Jama'Are");

    private static AreaRow state(String n) {
        return new AreaRow("nigeria/" + AreaNames.nameKey(n), n, 2, "Province", "nigeria", "nigeria", "Nigeria / " + n);
    }

    private static AreaRow lga(AreaRow state, String n) {
        return new AreaRow(state.key() + "/" + AreaNames.nameKey(n), n, 3, "District", state.key(), "nigeria",
                state.displayPath() + " / " + n);
    }

    @BeforeEach
    void setUp() {
        service = new AreaMatchService(areas, matches, new AreaNameMatcher(areas, ai), recorder, auditLog);
        when(areas.countryExists("nigeria")).thenReturn(true);
        when(areas.findByKeys(List.of("nigeria"))).thenReturn(List.of(NIGERIA));
        when(areas.children("nigeria")).thenReturn(List.of(BAUCHI, KOGI, state("Plateau")));
        when(areas.children("nigeria/kogi")).thenReturn(List.of(BASSA_KOGI, lga(KOGI, "Ibaji")));
        when(areas.children("nigeria/bauchi")).thenReturn(List.of(JAMAARE, lga(BAUCHI, "Toro")));
        when(areas.hasChildren(anyString())).thenAnswer(a -> ((String) a.getArgument(0)).split("/").length < 3);
        when(matches.find(anyString(), any(), anyString())).thenReturn(Optional.empty());
    }

    @Test
    void aCampaignsCodesAreReadAsNamesAndPlacedUnderTheirParents() {
        List<String> codes = List.of("NIGERIA_NI", "NIGERIA_NI_02_KOGI", "NIGERIA_NI_02_01_BASSA", "NIGERIA_NI_01_BAUCHI",
                "NIGERIA_NI_01_04_JAMAARE", "NIGERIA_NI_01_04_02_SOME_WARD", "NIGERIA_NI_01_04_02_03_A_VILLAGE");

        AreaMatchService.CodeResult r = service.matchCodes("NIGERIA", codes, Map.of());

        assertThat(r.places().get("NIGERIA_NI_02_01_BASSA")).isEqualTo(BASSA_KOGI); // Kogi's Bassa, not Plateau's
        assertThat(r.places().get("NIGERIA_NI_01_04_JAMAARE")).isEqualTo(JAMAARE);
        assertThat(r.places().get("NIGERIA_NI")).isEqualTo(NIGERIA);
        // a ward and a village under the lowest level count as their LGA
        assertThat(r.places().get("NIGERIA_NI_01_04_02_SOME_WARD")).isEqualTo(JAMAARE);
        assertThat(r.places().get("NIGERIA_NI_01_04_02_03_A_VILLAGE")).isEqualTo(JAMAARE);
        assertThat(r.warnings()).anyMatch(w -> w.contains("\"Jamaare\"") && w.contains("Nigeria / Bauchi / Jama'Are"));
        assertThat(r.warnings()).anyMatch(w -> w.contains("2 HCM boundaries lie below"));

        ArgumentCaptor<AreaMatch> saved = ArgumentCaptor.forClass(AreaMatch.class);
        verify(recorder, atLeastOnce()).record(saved.capture(), eq("NIGERIA"), anyString());
        AreaMatch jamaare = saved.getAllValues().stream().filter(m -> m.given().equals("NIGERIA_NI_01_04_JAMAARE")).findFirst().orElseThrow();
        assertThat(jamaare.status()).isEqualTo(AreaMatchService.CORRECTED);
        assertThat(jamaare.method()).isEqualTo("CLOSE");
        AreaMatch bassa = saved.getAllValues().stream().filter(m -> m.given().equals("NIGERIA_NI_02_01_BASSA")).findFirst().orElseThrow();
        assertThat(bassa.status()).isEqualTo(AreaMatchService.MATCHED);
    }

    @Test
    void aNameThatCannotBePlacedWaitsForTheAdministratorAndIsLeftOut() {
        AreaMatchService.CodeResult r = service.matchCodes("NIGERIA",
                List.of("NIGERIA_NI_02_KOGI", "NIGERIA_NI_02_09_XYZABC"), Map.of());

        assertThat(r.places()).containsKey("NIGERIA_NI_02_KOGI").doesNotContainKey("NIGERIA_NI_02_09_XYZABC");
        assertThat(r.warnings()).anyMatch(w -> w.contains("\"Xyzabc\"") && w.contains("until the administrator"));
        ArgumentCaptor<AreaMatch> saved = ArgumentCaptor.forClass(AreaMatch.class);
        verify(recorder).record(saved.capture(), isNull(), isNull());
        assertThat(saved.getValue().status()).isEqualTo(AreaMatchService.NEEDS_MATCHING);
        assertThat(saved.getValue().parentKey()).isEqualTo("nigeria/kogi");
    }

    @Test
    void codesKnownBeforeAreKeptAndACountryNotInTheListMatchesNothing() {
        AreaMatchService.CodeResult r = service.matchCodes("NIGERIA", List.of("NIGERIA_NI_02_KOGI", "NIGERIA_NI_02_01_BASSA"),
                Map.of("NIGERIA_NI_02_KOGI", KOGI));
        assertThat(r.places()).containsEntry("NIGERIA_NI_02_KOGI", KOGI).containsEntry("NIGERIA_NI_02_01_BASSA", BASSA_KOGI);

        when(areas.countryExists(anyString())).thenReturn(false);
        assertThat(service.matchCodes("GHANA", List.of("GHANA_GH_01_ASHANTI"), Map.of()).places()).isEmpty();
    }

    @Test
    void aPartnersNameIsCorrectedAndTheCorrectionRemembered() {
        List<String> warnings = new java.util.ArrayList<>();
        Optional<AreaRow> r = service.correctPath(List.of("Nigeria", "Bauchi", "Jamaare"), warnings);

        assertThat(r).contains(JAMAARE);
        assertThat(warnings).singleElement().satisfies(w -> assertThat(w).contains("was read as Nigeria / Bauchi / Jama'Are"));
        ArgumentCaptor<AreaMatch> saved = ArgumentCaptor.forClass(AreaMatch.class);
        verify(recorder).record(saved.capture(), isNull(), isNull());
        assertThat(saved.getValue().source()).isEqualTo(AreaMatchRepository.SOURCE_NAME);
        assertThat(saved.getValue().given()).isEqualTo("nigeria/bauchi/jamaare");

        // next time the remembered correction is used
        when(matches.find(AreaMatchRepository.SOURCE_NAME, "", "nigeria/bauchi/jamaare")).thenReturn(Optional.of(saved.getValue()));
        when(areas.findByKeys(List.of(JAMAARE.key()))).thenReturn(List.of(JAMAARE));
        assertThat(service.correctPath(List.of("Nigeria", "Bauchi", "Jamaare"), new java.util.ArrayList<>())).contains(JAMAARE);
    }

    @Test
    void theAdministratorPicksAPlaceAndItIsRememberedForTheCode() {
        UUID id = UUID.randomUUID();
        when(matches.findById(id)).thenReturn(Optional.of(new AreaMatch(id, "nigeria", AreaMatchRepository.SOURCE_HCM_CODE,
                "NIGERIA", "NIGERIA_NI_02_09_XYZABC", "Xyzabc", "nigeria/kogi", null, "NONE", AreaMatchService.NEEDS_MATCHING, 1L, 1L)));
        when(areas.findByKeys(List.of("nigeria/kogi/ibaji"))).thenReturn(List.of(lga(KOGI, "Ibaji")));

        AreaMatch decided = service.decide(id, null, List.of("Nigeria", "Kogi", "Ibaji"), false);

        assertThat(decided.status()).isEqualTo(AreaMatchService.CONFIRMED);
        assertThat(decided.method()).isEqualTo("ADMIN");
        verify(areas).upsertAliases("NIGERIA", Map.of("NIGERIA_NI_02_09_XYZABC", "nigeria/kogi/ibaji"));
        verify(auditLog).record(eq(AuditLog.AREA_MATCH), eq(id.toString()), eq(AuditLog.UPDATED), any(), any(), any(), eq("nigeria"));
    }

    @Test
    void aNameAlreadyWaitingIsNotSentToAiAgain() {
        when(matches.find(eq(AreaMatchRepository.SOURCE_HCM_CODE), eq("NIGERIA"), eq("NIGERIA_NI_02_09_XYZABC")))
                .thenReturn(Optional.of(new AreaMatch(UUID.randomUUID(), "nigeria", AreaMatchRepository.SOURCE_HCM_CODE, "NIGERIA",
                        "NIGERIA_NI_02_09_XYZABC", "Xyzabc", "nigeria/kogi", null, "NONE", AreaMatchService.NEEDS_MATCHING, 1L, 1L)));
        service.matchCodes("NIGERIA", List.of("NIGERIA_NI_02_KOGI", "NIGERIA_NI_02_09_XYZABC"), Map.of());
        org.mockito.Mockito.verify(ai, org.mockito.Mockito.never()).choose(anyString(), anyString(), anyList());
    }
}
