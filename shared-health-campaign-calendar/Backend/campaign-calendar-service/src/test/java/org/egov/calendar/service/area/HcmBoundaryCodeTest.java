package org.egov.calendar.service.area;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** HCM boundary codes read as a name and a place in the hierarchy. */
class HcmBoundaryCodeTest {

    @Test
    void theNameIsWhatComesAfterTheNumbers() {
        HcmBoundaryCode c = HcmBoundaryCode.parse("NIGERIA_NI_02_01_03_02_03_ZHIBU_AGUMA_WOMWUA");
        assertThat(c.name()).isEqualTo("Zhibu Aguma Womwua");
        assertThat(c.numbers()).containsExactly("02", "01", "03", "02", "03");
        assertThat(c.level()).isEqualTo(6);
        assertThat(c.numberPath()).isEqualTo("02_01_03_02_03");
        assertThat(c.parentNumberPath()).isEqualTo("02_01_03_02");
        assertThat(c.firstWord()).isEqualTo("NIGERIA");
    }

    @Test
    void statesLgasAndNamesWithNumbersOrPunctuation() {
        assertThat(HcmBoundaryCode.parse("NIGERIA_NI_02_KOGI").name()).isEqualTo("Kogi");
        assertThat(HcmBoundaryCode.parse("NIGERIA_NI_02_KOGI").parentNumberPath()).isEmpty();
        assertThat(HcmBoundaryCode.parse("NIGERIA_NI_02_01_BASSA").level()).isEqualTo(3);
        assertThat(HcmBoundaryCode.parse("NIGERIA_NI_02_01_02_AKUBA_1").name()).isEqualTo("Akuba 1");
        assertThat(HcmBoundaryCode.parse("NIGERIA_NI_02_02_01_UNALE__IBAJI_").name()).isEqualTo("Unale Ibaji");
    }

    @Test
    void aCodeWithoutNumbersIsTheCountryAndOneWithoutANameHasNone() {
        HcmBoundaryCode country = HcmBoundaryCode.parse("NIGERIA_NI");
        assertThat(country.isCountry()).isTrue();
        assertThat(country.level()).isEqualTo(1);
        assertThat(country.name()).isNull();
        assertThat(HcmBoundaryCode.parse("NIGERIA_NI_02_01").name()).isNull(); // HCM may leave names out of codes
    }
}
