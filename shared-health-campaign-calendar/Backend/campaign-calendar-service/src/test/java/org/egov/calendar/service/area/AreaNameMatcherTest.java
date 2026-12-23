package org.egov.calendar.service.area;

import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Names written differently are found under their parent: same name, close spelling, then AI; never made up. */
class AreaNameMatcherTest {

    private final AreaRepository areas = mock(AreaRepository.class);
    private final AreaNameAi ai = mock(AreaNameAi.class);
    private final AreaNameMatcher matcher = new AreaNameMatcher(areas, ai);

    private static AreaRow lga(String state, String name) {
        String parent = "nigeria/" + AreaNames.nameKey(state);
        return new AreaRow(parent + "/" + AreaNames.nameKey(name), name, 3, "District", parent, "nigeria",
                "Nigeria / " + state + " / " + name);
    }

    private static final AreaRow BAUCHI = new AreaRow("nigeria/bauchi", "Bauchi", 2, "Province", "nigeria", "nigeria", "Nigeria / Bauchi");

    private Optional<AreaNameMatcher.Match> under(String state, List<String> lgas, String given) {
        AreaRow parent = new AreaRow("nigeria/" + AreaNames.nameKey(state), state, 2, "Province", "nigeria", "nigeria", "Nigeria / " + state);
        when(areas.children(parent.key())).thenReturn(lgas.stream().map(n -> lga(state, n)).toList());
        return matcher.find("nigeria", parent, null, given, true);
    }

    @Test
    void theSevenNigerianSpellingsFromHcmAreFound() {
        assertThat(under("Bauchi", List.of("Jama'Are", "Damban", "Toro", "Gamawa"), "Jamaare").get().area().name()).isEqualTo("Jama'Are");
        assertThat(under("Bauchi", List.of("Jama'Are", "Damban", "Toro", "Gamawa"), "Dambam").get().area().name()).isEqualTo("Damban");
        assertThat(under("Kebbi", List.of("Arewa Dandi", "Wasagu-Danko", "Argungu"), "Arewa").get().area().name()).isEqualTo("Arewa Dandi");
        assertThat(under("Kebbi", List.of("Arewa Dandi", "Wasagu-Danko", "Argungu"), "Danko/Wasagu").get().area().name()).isEqualTo("Wasagu-Danko");
        assertThat(under("Nasarawa", List.of("Nasarawa", "Nasarawa Egon", "Lafia"), "Nasarawa Eggon").get().area().name()).isEqualTo("Nasarawa Egon");
        assertThat(under("Plateau", List.of("Qua'An Pan", "Bassa", "Jos North"), "Quaan Pan").get().area().name()).isEqualTo("Qua'An Pan");
        assertThat(under("Zamfara", List.of("Birnin Magaji-Kiyaw", "Gusau"), "Birnin Magaji").get().area().name()).isEqualTo("Birnin Magaji-Kiyaw");
        verify(ai, never()).choose(anyString(), anyString(), anyList());
    }

    @Test
    void theSameNameIsExactAndACloseOneIsMarkedSo() {
        var exact = under("Plateau", List.of("Bassa", "Jos North"), "BASSA");
        assertThat(exact.get().method()).isEqualTo(AreaNameMatcher.Method.EXACT);
        var close = under("Bauchi", List.of("Jama'Are", "Toro"), "Jamaare");
        assertThat(close.get().method()).isEqualTo(AreaNameMatcher.Method.CLOSE);
    }

    @Test
    void whenSpellingDoesNotSettleItAiPicksFromTheListOnly() {
        when(ai.choose(eq("Old Toro Town"), anyString(), anyList())).thenReturn(Optional.of("Toro"));
        var m = under("Bauchi", List.of("Jama'Are", "Toro", "Gamawa"), "Old Toro Town");
        // "toro" is inside "old toro town": the words rule finds it before AI
        assertThat(m.get().area().name()).isEqualTo("Toro");

        when(ai.choose(eq("Katagum Emirate HQ"), anyString(), anyList())).thenReturn(Optional.of("Gamawa"));
        var byAi = under("Bauchi", List.of("Jama'Are", "Toro", "Gamawa"), "Katagum Emirate HQ");
        assertThat(byAi.get().method()).isEqualTo(AreaNameMatcher.Method.AI);
        assertThat(byAi.get().area().name()).isEqualTo("Gamawa");

        when(ai.choose(eq("Nowhere"), anyString(), anyList())).thenReturn(Optional.of("Atlantis"));
        assertThat(under("Bauchi", List.of("Jama'Are", "Toro"), "Nowhere")).isEmpty(); // not in the list: refused
    }

    @Test
    void twoEquallyCloseAnswersAreNotGuessed() {
        when(ai.choose(anyString(), anyString(), anyList())).thenReturn(Optional.empty());
        assertThat(under("Kwara", List.of("Ilorin East", "Ilorin West", "Ilorin South"), "Ilorin")).isEmpty();
    }

    @Test
    void withoutAParentTheWholeCountryAtThatLevelIsSearched() {
        when(areas.allOfCountry("nigeria")).thenReturn(List.of(BAUCHI, lga("Bauchi", "Toro"), lga("Plateau", "Bassa"),
                lga("Kogi", "Bassa")));
        assertThat(matcher.find("nigeria", null, 3, "Toro", false).get().area().key()).isEqualTo("nigeria/bauchi/toro");
        assertThat(matcher.find("nigeria", null, 3, "Bassa", false)).isEmpty(); // in two states: needs its parent
        verify(ai, never()).choose(anyString(), anyString(), any());
    }

    @Test
    void alikeCountsEdits() {
        assertThat(AreaNameMatcher.alike("dambam", "damban")).isGreaterThan(0.8);
        assertThat(AreaNameMatcher.alike("nasarawaeggon", "nasarawa")).isLessThan(0.8);
        assertThat(AreaNameMatcher.alike("abc", "abc")).isEqualTo(1.0);
    }
}
