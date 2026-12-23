package org.egov.calendar.service.area;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.egov.calendar.web.models.AreaFetchRequest;
import org.egov.calendar.web.models.AreaFetchResult;
import org.egov.calendar.web.models.AreaInfo;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** calendar.countries: which countries are shown, and loading them from OpenStreetMap at start when they are missing. */
class CountryAreaLoaderTest {

    private final AreaRepository areas = mock(AreaRepository.class);
    private final OsmImportService osm = mock(OsmImportService.class);

    private static CalendarProperties props(String... countries) {
        CalendarProperties p = new CalendarProperties();
        p.setCountries(List.of(countries));
        p.getOsm().setLevels(Map.of("IN", "4:State,5:LGA"));
        return p;
    }

    @Test
    void countriesAreNamesOrCodes() {
        assertThat(ShownCountries.resolve("india")).isEqualTo(new ShownCountries.Country("india", "IN", "india"));
        assertThat(ShownCountries.resolve(" Nigeria ").code()).isEqualTo("NG");
        assertThat(ShownCountries.resolve("NG").key()).isEqualTo("nigeria");
        assertThat(ShownCountries.resolve("Sierra Leone").code()).isEqualTo("SL");
        assertThat(ShownCountries.resolve("Atlantis").code()).isNull();
    }

    @Test
    void onlyTheCountriesSetAreListedAndNoneSetListsAll() {
        AreaRow india = new AreaRow("india", "India", 1, "Country", null, "india", "India");
        AreaRow nigeria = new AreaRow("nigeria", "Nigeria", 1, "Country", null, "nigeria", "Nigeria");
        AreaRow sierra = new AreaRow("sierra leone", "Sierra Leone", 1, "Country", null, "sierra leone", "Sierra Leone");
        when(areas.countries()).thenReturn(List.of(india, nigeria, sierra));

        AreaService shown = new AreaService(areas, null, new ShownCountries(props("india", "NG")));
        assertThat(shown.children(null)).extracting(AreaInfo::getName).containsExactly("India", "Nigeria");

        AreaService all = new AreaService(areas, null, new ShownCountries(props()));
        assertThat(all.children(null)).extracting(AreaInfo::getName).containsExactly("India", "Nigeria", "Sierra Leone");
    }

    /** Many states hold a district of the same name: Nigeria / Bauchi is the state, its district needs the state above it. */
    @Test
    void theFullPathOfAStateWinsOverADistrictOfTheSameName() {
        AreaRow state = new AreaRow("nigeria/bauchi", "Bauchi", 2, "State", "nigeria", "nigeria", "Nigeria / Bauchi");
        AreaRow district = new AreaRow("nigeria/bauchi/bauchi", "Bauchi", 3, "District", "nigeria/bauchi", "nigeria",
                "Nigeria / Bauchi / Bauchi");
        when(areas.countryExists("nigeria")).thenReturn(true);
        when(areas.findByName("nigeria", "bauchi")).thenReturn(List.of(district, state));
        AreaService service = new AreaService(areas, null, new ShownCountries(props()));

        assertThat(service.resolvePath(List.of("Nigeria", "Bauchi"))).isEqualTo(state);
        assertThat(service.resolvePath(List.of("Nigeria", "Bauchi", "Bauchi"))).isEqualTo(district);
    }

    @Test
    void aCountryAlreadyLoadedIsLeftAsItIs() {
        when(areas.countryExists("india")).thenReturn(true);
        when(areas.hasChildren("india")).thenReturn(true);
        CountryAreaLoader loader = new CountryAreaLoader(new ShownCountries(props("india")), areas, osm, props("india"));

        assertThat(loader.load(ShownCountries.resolve("india"))).isEqualTo(CountryAreaLoader.Outcome.ALREADY_LOADED);
        verify(osm, never()).fetch(any());
    }

    @Test
    void aMissingCountryIsFetchedWithItsLevels() {
        when(osm.fetch(any())).thenReturn(AreaFetchResult.builder().country("India").places(793).build());
        CountryAreaLoader loader = new CountryAreaLoader(new ShownCountries(props("india")), areas, osm, props("india"));

        assertThat(loader.load(ShownCountries.resolve("india"))).isEqualTo(CountryAreaLoader.Outcome.LOADED);
        ArgumentCaptor<AreaFetchRequest> sent = ArgumentCaptor.forClass(AreaFetchRequest.class);
        verify(osm).fetch(sent.capture());
        assertThat(sent.getValue().getCountryCode()).isEqualTo("IN");
        assertThat(sent.getValue().getLevels()).containsExactly(new AreaFetchRequest.Level(4, "State"), new AreaFetchRequest.Level(5, "LGA"));
        assertThat(loader.levels("KE")).containsExactly(new AreaFetchRequest.Level(4, "Province"), new AreaFetchRequest.Level(6, "District"));
    }

    @Test
    void openStreetMapDownOrAnUnknownCountryNeverStopsTheService() {
        when(osm.fetch(any())).thenThrow(new CustomException(ErrorCodes.OSM_UNREACHABLE, "busy", HttpStatus.BAD_GATEWAY));
        CountryAreaLoader loader = new CountryAreaLoader(new ShownCountries(props("nigeria", "atlantis")), areas, osm,
                props("nigeria", "atlantis"));

        assertThat(loader.load(ShownCountries.resolve("nigeria"))).isEqualTo(CountryAreaLoader.Outcome.FAILED);
        assertThat(loader.load(ShownCountries.resolve("atlantis"))).isEqualTo(CountryAreaLoader.Outcome.UNKNOWN_COUNTRY);
        loader.loadAll(); // no exception
    }

    @Test
    void openStreetMapNamesInAnotherScriptAreReadInEnglish() {
        var places = OsmClient.parse(new ObjectMapper().valueToTree(Map.of("elements", List.of(
                Map.of("type", "place", "id", 1, "tags", Map.of("name", "बिहार", "name_en", "Bihar", "parent", "", "depth", "1")),
                Map.of("type", "place", "id", 2, "tags", Map.of("name", "Medchal–Malkajgiri", "name_en", "", "parent", "", "depth", "1")),
                Map.of("type", "place", "id", 3, "tags", Map.of("name", "Ogun", "name_en", "Ogun State", "parent", "", "depth", "1"))))));
        assertThat(places).extracting(OsmClient.OsmPlace::name).containsExactly("Bihar", "Medchal–Malkajgiri", "Ogun");
    }
}
