package org.egov.calendar.repository;

import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** How free text and the multi-value filters of a campaign search are read. */
class CampaignSearchTextTest {

    @Test
    void textIsSplitIntoWordsAtMostTen() {
        assertThat(CampaignRepository.searchWords("  polio   Kano ")).containsExactly("polio", "Kano");
        assertThat(CampaignRepository.searchWords("aa bb cc dd ee ff gg hh ii jj kk")).hasSize(CampaignRepository.MAX_SEARCH_WORDS);
        assertThat(CampaignRepository.searchWords("vitamin a")).containsExactly("vitamin");
        assertThat(CampaignRepository.searchWords("a b 7")).isEmpty();
        assertThat(CampaignRepository.searchWords("MR NG")).containsExactly("MR", "NG");
        assertThat(CampaignRepository.searchWords("polio polio")).containsExactly("polio");
        assertThat(CampaignRepository.searchWords(null)).isEmpty();
        assertThat(CampaignRepository.searchWords("   ")).isEmpty();
    }

    @Test
    void likeCharactersAreMatchedAsTyped() {
        assertThat(CampaignRepository.escapeLike("100%")).isEqualTo("100\\%");
        assertThat(CampaignRepository.escapeLike("MR_DN")).isEqualTo("MR\\_DN");
        assertThat(CampaignRepository.escapeLike("a\\b")).isEqualTo("a\\\\b");
        assertThat(CampaignRepository.escapeLike("Kano")).isEqualTo("Kano");
    }

    @Test
    void aWordWithAccentsAlsoMatchesWithout() {
        assertThat(CampaignRepository.textPatterns("Quelimáne")).containsExactly("%Quelimáne%", "%Quelimane%");
        assertThat(CampaignRepository.textPatterns("Kano")).containsExactly("%Kano%");
        assertThat(CampaignRepository.textPatterns("MR_DN")).containsExactly("%MR\\_DN%");
    }

    @Test
    void thePlacesAboveADistrictAreItsStateAndCountry() {
        assertThat(CampaignRepository.placesAbove("nigeria/kano/dala")).containsExactly("nigeria/kano", "nigeria");
        assertThat(CampaignRepository.placesAbove("nigeria")).isEmpty();
    }

    @Test
    void countryAndCountriesAreOneFilterInStoredForm() {
        CampaignSearchCriteria c = CampaignSearchCriteria.builder()
                .country(" Nigeria ").countries(List.of("Burkina-Faso", "nigeria", " ", "Côte d'Ivoire")).build();

        assertThat(CampaignRepository.countryKeys(c)).containsExactly("nigeria", "burkina faso", "cote d ivoire");
        assertThat(CampaignRepository.countryKeys(new CampaignSearchCriteria())).isEmpty();
    }
}
