package org.egov.calendar.service.match;

import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.egov.calendar.service.area.AreaMatchService;
import org.egov.calendar.service.area.AreaService;
import org.egov.calendar.web.models.BoundaryRef;
import org.egov.calendar.web.models.CampaignDetails;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PlaceResolverTest {

    private static final String MOMA = "mozambique/nampula/moma";

    private final AreaRepository areas = mock(AreaRepository.class);
    private final PlaceResolver resolver =
            new PlaceResolver(areas, mock(AreaService.class), mock(AreaMatchService.class));

    @Test
    void aSavedCampaignWithoutAHierarchyGetsTheSamePlacesAsWhenItWasChecked() {
        AreaRow moma = new AreaRow(MOMA, "Moma", 3, "District", "mozambique/nampula", "mozambique",
                "Mozambique / Nampula / Moma");
        when(areas.findByCodes(any(), any())).thenReturn(Map.of());
        when(areas.findByCodes("MZ", List.of("MZ_NAMPULA_MOMA"))).thenReturn(Map.of("MZ_NAMPULA_MOMA", moma));
        when(areas.levelOfName("mozambique", "District")).thenReturn(3);

        PlaceResolver.Places checked = resolver.resolve(CampaignDetails.builder()
                .boundaries(List.of(BoundaryRef.builder().code("MZ_NAMPULA_MOMA").type("District").build()))
                .build(), "District");
        PlaceResolver.Places saved = resolver.fromStored(List.of(),
                List.<String[]>of(new String[]{"MZ_NAMPULA_MOMA", "District"}), null, "District");

        assertThat(checked.indexKeys()).containsExactly(MOMA);
        assertThat(saved.countryKey()).isEqualTo("mozambique");
        assertThat(saved.indexKeys()).isEqualTo(checked.indexKeys());
    }

    @Test
    void aSavedCampaignWithUnknownCodesIsStillComparedByCode() {
        when(areas.findByCodes(any(), any())).thenReturn(Map.of());

        PlaceResolver.Places saved = resolver.fromStored(List.of(),
                List.<String[]>of(new String[]{"XX_1", "District"}), null, "District");

        assertThat(saved.areaMode()).isFalse();
        assertThat(saved.indexKeys()).containsExactly("code:XX_1");
    }
}
