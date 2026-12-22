package org.egov.calendar.service.area;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class AreaNamesTest {

    @Test
    void namesMatchHoweverTheyAreWritten() {
        assertThat(AreaNames.nameKey("Jos-North")).isEqualTo("jos north");
        assertThat(AreaNames.nameKey("  jos   north ")).isEqualTo("jos north");
        assertThat(AreaNames.nameKey("JOS.NORTH")).isEqualTo("jos north");
        assertThat(AreaNames.nameKey("Nampula Cidade")).isEqualTo("nampula cidade");
    }

    @Test
    void accentsAreDropped() {
        assertThat(AreaNames.nameKey("Mogovolas Sédé")).isEqualTo("mogovolas sede");
        assertThat(AreaNames.nameKey("Ilha de Moçambique")).isEqualTo("ilha de mocambique");
    }

    @Test
    void aMissingNameIsEmpty() {
        assertThat(AreaNames.nameKey(null)).isEmpty();
        assertThat(AreaNames.nameKey(" - ")).isEmpty();
    }

    @Test
    void pathsJoinTheKeysTopLevelFirst() {
        assertThat(AreaNames.pathKey(List.of("Nigeria", "Plateau", "Jos-North")))
                .isEqualTo("nigeria/plateau/jos north");
        assertThat(AreaNames.displayPath(List.of(" Nigeria", "Plateau ", "Jos North")))
                .isEqualTo("Nigeria / Plateau / Jos North");
    }

    @Test
    void levelsAndAncestors() {
        String ward = "nigeria/plateau/jos north/garba daho";

        assertThat(AreaNames.level(ward)).isEqualTo(4);
        assertThat(AreaNames.level("")).isZero();
        assertThat(AreaNames.ancestorAt(ward, 1)).isEqualTo("nigeria");
        assertThat(AreaNames.ancestorAt(ward, 3)).isEqualTo("nigeria/plateau/jos north");
        assertThat(AreaNames.ancestorAt("nigeria/plateau", 3)).isEqualTo("nigeria/plateau");
    }

    @Test
    void parentAndCountry() {
        assertThat(AreaNames.parentKey("nigeria/plateau/bassa")).isEqualTo("nigeria/plateau");
        assertThat(AreaNames.parentKey("nigeria")).isNull();
        assertThat(AreaNames.countryKey("nigeria/plateau/bassa")).isEqualTo("nigeria");
        assertThat(AreaNames.countryKey("mozambique")).isEqualTo("mozambique");
    }
}
