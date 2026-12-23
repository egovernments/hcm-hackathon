package org.egov.calendar.service.area;

import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Name paths to places, when a place has the same name as the place above it (India / Chandigarh). */
class AreaServiceResolvePathTest {

    private final AreaRepository repository = mock(AreaRepository.class);
    private AreaService service;

    @BeforeEach
    void setUp() {
        service = new AreaService(repository, null, null);
        when(repository.countryExists(anyString())).thenReturn(true);
    }

    private static AreaRow row(String key, int level) {
        String[] parts = key.split("/");
        return new AreaRow(key, parts[parts.length - 1], level, level == 2 ? "State" : "District",
                level == 1 ? null : key.substring(0, key.lastIndexOf('/')), parts[0], key);
    }

    /** The state and the district of the same name under it, as the area lists have them. */
    private void stateAndDistrict(String country, String name) {
        when(repository.findByName(eq(country), eq(name))).thenReturn(new ArrayList<>(List.of(
                row(country + "/" + name, 2), row(country + "/" + name + "/" + name, 3))));
    }

    @ParameterizedTest
    @CsvSource({
            "India, Chandigarh", "India, Lakshadweep", "India, Puducherry",
            "Nigeria, Bauchi", "Nigeria, Ebonyi", "Nigeria, Gombe", "Nigeria, Kogi", "Nigeria, Nasarawa"})
    void aStateNamedLikeItsDistrictIsTheState_andTheDistrictNeedsBothNames(String country, String place) {
        String c = AreaNames.nameKey(country);
        String p = AreaNames.nameKey(place);
        stateAndDistrict(c, p);

        assertThat(service.resolvePath(List.of(country, place)).key()).isEqualTo(c + "/" + p);
        assertThat(service.resolvePath(List.of(country, place, place)).key()).isEqualTo(c + "/" + p + "/" + p);
    }

    @Test
    void aSkippedLevelStillWorksWhenTheNameIsUnique() {
        when(repository.findByName("sierra leone", "bo")).thenReturn(List.of(row("sierra leone/southern province/bo", 3)));

        assertThat(service.resolvePath(List.of("Sierra Leone", "Bo")).key()).isEqualTo("sierra leone/southern province/bo");
    }

    @Test
    void twoPlacesOfOneNameAtTheSameLevelAreStillAmbiguous() {
        when(repository.findByName("nigeria", "obi")).thenReturn(List.of(
                row("nigeria/benue/obi", 3), row("nigeria/nasarawa/obi", 3)));

        assertThatThrownBy(() -> service.resolvePath(List.of("Nigeria", "Obi")))
                .isInstanceOf(CustomException.class)
                .satisfies(e -> assertThat(((CustomException) e).getErrors()).containsKey(ErrorCodes.AREA_AMBIGUOUS));
        assertThat(service.resolvePath(List.of("Nigeria", "Benue", "Obi")).key()).isEqualTo("nigeria/benue/obi");
    }
}
