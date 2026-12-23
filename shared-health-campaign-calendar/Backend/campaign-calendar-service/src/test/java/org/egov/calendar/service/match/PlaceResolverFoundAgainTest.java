package org.egov.calendar.service.match;

import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.egov.calendar.service.area.AreaMatchService;
import org.egov.calendar.service.area.AreaService;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** A re-check after a new area list: saved places that moved are found again by their names, never dropped. */
class PlaceResolverFoundAgainTest {

    private final AreaRepository areas = mock(AreaRepository.class);
    private final AreaService areaService = mock(AreaService.class);
    private final PlaceResolver resolver = new PlaceResolver(areas, areaService, mock(AreaMatchService.class));

    private static AreaRow row(String key, int level) {
        return new AreaRow(key, key.substring(key.lastIndexOf('/') + 1), level, "x", null, key.split("/")[0], key);
    }

    @Test
    void placesStillInTheListAreKeptAsTheyAre() {
        List<PlaceResolver.Listed> saved = List.of(new PlaceResolver.Listed("nigeria/kaduna/zaria", 3));
        when(areas.findByKeys(List.of("nigeria/kaduna/zaria"))).thenReturn(List.of(row("nigeria/kaduna/zaria", 3)));

        assertThat(resolver.withMissingFoundAgain(saved)).isSameAs(saved);
        verify(areaService, never()).resolvePath(any());
    }

    @Test
    void aPlaceThatMovedIsFoundAgainByItsNames() {
        List<PlaceResolver.Listed> saved = List.of(new PlaceResolver.Listed("sierra leone", 1),
                new PlaceResolver.Listed("sierra leone/bo", 2));
        when(areas.findByKeys(List.of("sierra leone", "sierra leone/bo"))).thenReturn(List.of(row("sierra leone", 1)));
        when(areaService.resolvePath(List.of("sierra leone", "bo")))
                .thenReturn(row("sierra leone/southern province/bo", 3));

        assertThat(resolver.withMissingFoundAgain(saved)).containsExactly(new PlaceResolver.Listed("sierra leone", 1),
                new PlaceResolver.Listed("sierra leone/southern province/bo", 3));
    }

    @Test
    void whenAMissingPlaceCannotBeFoundAgainNothingIsChanged() {
        List<PlaceResolver.Listed> saved = List.of(new PlaceResolver.Listed("sierra leone", 1),
                new PlaceResolver.Listed("sierra leone/bo", 2), new PlaceResolver.Listed("sierra leone/old place", 2));
        when(areas.findByKeys(any())).thenReturn(List.of(row("sierra leone", 1)));
        when(areaService.resolvePath(List.of("sierra leone", "bo"))).thenReturn(row("sierra leone/southern province/bo", 3));
        when(areaService.resolvePath(List.of("sierra leone", "old place")))
                .thenThrow(new CustomException(ErrorCodes.AREA_NOT_FOUND, "No area"));

        assertThat(resolver.withMissingFoundAgain(saved)).isNull();
    }

    @Test
    void codesInCodeModeAreLeftAlone() {
        List<PlaceResolver.Listed> saved = List.of(new PlaceResolver.Listed("code:NG_KD_ZARIA", 0));

        assertThat(resolver.withMissingFoundAgain(saved)).isSameAs(saved);
        verify(areas, never()).findByKeys(any());
    }
}
