package org.egov.calendar.service.area;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaMatchRepository;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.service.audit.AuditLog;
import org.egov.calendar.service.match.PlaceResolver;
import org.egov.calendar.web.models.AreaFetchRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** A country's places from OpenStreetMap, once, with the country's own level names and check level. */
class OsmImportServiceTest {

    private final OsmClient osm = mock(OsmClient.class);
    private final AreaRepository areas = mock(AreaRepository.class);
    private final AreaMatchRepository imports = mock(AreaMatchRepository.class);
    private final ClashRuleRepository rules = mock(ClashRuleRepository.class);
    private final PlaceResolver placeResolver = mock(PlaceResolver.class);
    private final AuditLog auditLog = mock(AuditLog.class);
    private final TransactionTemplate tx = mock(TransactionTemplate.class);
    private OsmImportService service;

    private static final List<OsmClient.OsmPlace> NIGERIA = List.of(
            new OsmClient.OsmPlace(1, "Nigeria", null, 1),
            new OsmClient.OsmPlace(10, "Bauchi", 1L, 2),
            new OsmClient.OsmPlace(11, "Plateau", 1L, 2),
            new OsmClient.OsmPlace(100, "Jama'Are", 10L, 3),
            new OsmClient.OsmPlace(101, "Bassa", 11L, 3),
            new OsmClient.OsmPlace(102, "", 11L, 3));

    @BeforeEach
    void setUp() {
        service = new OsmImportService(osm, areas, imports, rules, placeResolver, auditLog, tx);
        doAnswer(a -> {
            ((java.util.function.Consumer<org.springframework.transaction.TransactionStatus>) a.getArgument(0)).accept(null);
            return null;
        }).when(tx).executeWithoutResult(any());
        when(imports.findImportByCode(anyString(), anyString())).thenReturn(Optional.empty());
        when(osm.fetch(eq("NG"), anyList())).thenReturn(NIGERIA);
        when(rules.findSetting("nigeria")).thenReturn(new ClashSetting("default", "District", 14));
    }

    @SuppressWarnings("unchecked")
    @Test
    void nigeriaIsSavedAsCountryProvinceAndDistrict() {
        var r = service.fetch(AreaFetchRequest.builder().countryCode("ng").build());

        ArgumentCaptor<List<AreaRow>> saved = ArgumentCaptor.forClass(List.class);
        verify(areas).upsertAreas(saved.capture(), anyLong());
        assertThat(saved.getValue()).extracting(AreaRow::key)
                .containsExactly("nigeria", "nigeria/bauchi", "nigeria/plateau", "nigeria/bauchi/jama are", "nigeria/plateau/bassa");
        assertThat(saved.getValue()).extracting(AreaRow::levelName).containsExactly("Country", "Province", "Province", "District", "District");
        verify(areas).upsertAliases(eq("OSM"), eq(Map.of("r1", "nigeria", "r10", "nigeria/bauchi", "r11", "nigeria/plateau",
                "r100", "nigeria/bauchi/jama are", "r101", "nigeria/plateau/bassa")));
        assertThat(r.getPlaces()).isEqualTo(5);
        assertThat(r.getSkipped()).isEqualTo(1);
        assertThat(r.getCheckLevel()).isEqualTo("District");
        assertThat(r.getAttribution()).contains("OpenStreetMap contributors");
        verify(rules, never()).saveSetting(any()); // District is one of its levels
        verify(placeResolver).clearCaches();
        verify(auditLog).record(eq(AuditLog.AREA_LIST), eq("OSM:NG"), eq(AuditLog.FETCHED), any(), any(), any(), eq("nigeria"));
    }

    @Test
    void aCountryWithItsOwnLevelNamesGetsItsLowestLevelAsCheckLevel() {
        var r = service.fetch(AreaFetchRequest.builder().countryCode("NG").levels(List.of(
                new AreaFetchRequest.Level(4, "State"), new AreaFetchRequest.Level(6, "LGA"))).build());

        ArgumentCaptor<ClashSetting> setting = ArgumentCaptor.forClass(ClashSetting.class);
        verify(rules).saveSetting(setting.capture());
        assertThat(setting.getValue().tenantId()).isEqualTo("nigeria");
        assertThat(setting.getValue().checkBoundaryType()).isEqualTo("LGA");
        assertThat(r.getCheckLevel()).isEqualTo("LGA");
        assertThat(r.getLevels()).extracting(AreaFetchResult_name()).containsExactly("Country", "State", "LGA");
    }

    @SuppressWarnings("unchecked")
    @Test
    void anAreaListAlreadyLoadedKeepsItsLevelNames() {
        when(areas.countryExists("nigeria")).thenReturn(true);
        when(areas.levelNames("nigeria")).thenReturn(Map.of(1, "Country", 2, "Province", 3, "District", 4, "Administrative Post"));
        service.fetch(AreaFetchRequest.builder().countryCode("NG").levels(List.of(
                new AreaFetchRequest.Level(4, "State"), new AreaFetchRequest.Level(6, "LGA"))).build());

        ArgumentCaptor<List<AreaRow>> saved = ArgumentCaptor.forClass(List.class);
        verify(areas).upsertAreas(saved.capture(), anyLong());
        assertThat(saved.getValue()).extracting(AreaRow::levelName).contains("Province", "District").doesNotContain("State", "LGA");
    }

    @Test
    void onceOnlyUnlessRefreshAndTheRequestIsChecked() {
        when(imports.findImportByCode("NG", "OSM")).thenReturn(Optional.of(new AreaMatchRepository.AreaImport("nigeria", "OSM", "NG", "", 811, 1L)));
        assertThatThrownBy(() -> service.fetch(AreaFetchRequest.builder().countryCode("NG").build()))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getErrors()).containsKey(ErrorCodes.AREA_LIST_ALREADY_FETCHED));
        assertThat(service.fetch(AreaFetchRequest.builder().countryCode("NG").refresh(true).build()).getPlaces()).isEqualTo(5);

        assertThatThrownBy(() -> service.fetch(AreaFetchRequest.builder().countryCode("Nigeria").build()))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_COUNTRY_CODE));
        assertThatThrownBy(() -> service.fetch(AreaFetchRequest.builder().countryCode("NG").levels(List.of(
                new AreaFetchRequest.Level(6, "LGA"), new AreaFetchRequest.Level(4, "State"))).build()))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_AREA_LEVELS));
    }

    @Test
    void theOverpassQueryHasTheCountryAndEachLevel() {
        String q = OsmClient.query("ng", List.of(4, 6), 180);
        assertThat(q).contains("[\"ISO3166-1\"=\"NG\"]").contains("[\"admin_level\"=\"4\"]").contains("[\"admin_level\"=\"6\"]")
                .contains("parent=p0.u(id())").contains("parent=p1.u(id())").contains("[timeout:180]");
        var parsed = OsmClient.parse(new ObjectMapper().valueToTree(Map.of("elements", List.of(
                Map.of("type", "place", "id", 5, "tags", Map.of("name", "", "name_en", "Ogun State", "parent", "1", "depth", "2"))))));
        assertThat(parsed.get(0).name()).isEqualTo("Ogun State");
        assertThat(parsed.get(0).parentId()).isEqualTo(1L);
    }

    @Test
    void osmNamesAreTidiedAsPeopleWriteThem() {
        Map<Integer, String> levels = Map.of(1, "Country", 2, "Province", 3, "District");
        assertThat(OsmImportService.tidy(List.of("Sierra Leone", "Southern Province, Sierra Leone", "Bo District"), levels))
                .containsExactly("Sierra Leone", "Southern Province", "Bo");
        assertThat(OsmImportService.tidy(List.of("Sierra Leone", "Western Area", "Western Area Urban"), levels))
                .containsExactly("Sierra Leone", "Western Area", "Western Area Urban");
        // only at a level named District
        assertThat(OsmImportService.tidy(List.of("India", "Maharashtra", "Akola District"), Map.of(2, "State", 3, "LGA")))
                .containsExactly("India", "Maharashtra", "Akola District");
    }

    private static java.util.function.Function<org.egov.calendar.web.models.AreaFetchResult.LevelCount, String> AreaFetchResult_name() {
        return org.egov.calendar.web.models.AreaFetchResult.LevelCount::getName;
    }
}
