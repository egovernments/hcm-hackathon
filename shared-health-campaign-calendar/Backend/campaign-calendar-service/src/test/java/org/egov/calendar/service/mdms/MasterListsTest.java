package org.egov.calendar.service.mdms;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.repository.MasterListRepository;
import org.egov.calendar.service.area.ShownCountries;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** The master lists come from the calendar's own database; the service's own settings when they cannot. */
class MasterListsTest {

    private final MasterListRepository repository = mock(MasterListRepository.class);

    private CalendarProperties properties(String countries) {
        CalendarProperties p = new CalendarProperties();
        p.setCountries(List.of(countries.split(",")));
        return p;
    }

    private MasterLists lists(CalendarProperties p) {
        return new MasterLists(repository, p, new ObjectMapper());
    }

    @Test
    void readsOneListOfTheCalendarModuleOnTheCalendarTenant() {
        when(repository.records("kb", "campaign-calendar.Languages"))
                .thenReturn(List.of("{\"code\":\"en\",\"name\":\"English\",\"active\":true}"));

        assertThat(lists(properties("india")).list("Languages"))
                .singleElement().satisfies(r -> assertThat(r).containsEntry("code", "en").containsEntry("active", true));
    }

    @Test
    void aDatabaseErrorIsAnEmptyList() {
        when(repository.records(anyString(), anyString())).thenThrow(new DataAccessResourceFailureException("down"));

        assertThat(lists(properties("india")).list("Languages")).isEmpty();
    }

    @Test
    void blankNamesAskNothing() {
        assertThat(lists(properties("india")).list("kb", "", "Languages")).isEmpty();
        assertThat(lists(properties("india")).list(" ", "campaign-calendar", "Languages")).isEmpty();
    }

    @Test
    void theShownCountriesComeFromTheDatabaseList_inactiveOnesLeftOut() {
        when(repository.records("kb", "campaign-calendar.ShownCountries")).thenReturn(List.of(
                "{\"code\":\"IN\",\"name\":\"India\",\"active\":true}",
                "{\"code\":\"NG\",\"name\":\"Nigeria\",\"active\":true}",
                "{\"code\":\"SL\",\"name\":\"Sierra Leone\",\"active\":false}"));
        CalendarProperties p = properties("kenya");

        ShownCountries shown = new ShownCountries(p, lists(p));

        assertThat(shown.keys()).containsExactly("india", "nigeria");
        assertThat(shown.source()).contains("calendar database");
    }

    @Test
    void noRecordsFallsBackToTheSetting() {
        when(repository.records(anyString(), anyString())).thenReturn(List.of());
        CalendarProperties p = properties("india,nigeria,sierra leone");

        ShownCountries shown = new ShownCountries(p, lists(p));

        assertThat(shown.keys()).containsExactly("india", "nigeria", "sierra leone");
        assertThat(shown.source()).contains("calendar.countries");
    }

    @Test
    void anUnreadableListFallsBackToTheSetting() {
        when(repository.records(anyString(), anyString())).thenThrow(new DataAccessResourceFailureException("down"));
        CalendarProperties p = properties("nigeria");

        assertThat(new ShownCountries(p, lists(p)).keys()).containsExactly("nigeria");
    }
}
