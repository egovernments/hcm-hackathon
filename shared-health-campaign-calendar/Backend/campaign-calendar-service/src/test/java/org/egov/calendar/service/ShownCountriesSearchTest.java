package org.egov.calendar.service;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.audit.AuditLog;
import org.egov.calendar.service.notify.NotificationService;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

/** Campaign search shows only the countries in calendar.countries; a partner's own list shows all of theirs. */
class ShownCountriesSearchTest {

    private final CampaignRepository repository = mock(CampaignRepository.class);

    private CampaignService service(String... countries) {
        CalendarProperties p = new CalendarProperties();
        p.setCountries(List.of(countries));
        return new CampaignService(mock(CampaignValidator.class), mock(CampaignMapper.class), repository, mock(ClashService.class),
                mock(SavedClashService.class), mock(TelemetryService.class), mock(CampaignLookup.class), p,
                mock(NotificationService.class), mock(AuditLog.class));
    }

    private CampaignSearchCriteria searched() {
        ArgumentCaptor<CampaignSearchCriteria> c = ArgumentCaptor.forClass(CampaignSearchCriteria.class);
        verify(repository).search(c.capture(), anyInt(), anyInt());
        return c.getValue();
    }

    @Test
    void onlyTheListedCountries() {
        service("india", "NG").search(null, new CampaignSearchCriteria(), null);
        assertThat(searched().getShownCountries()).containsExactly("india", "nigeria");
    }

    @Test
    void noSettingShowsAll() {
        service().search(null, new CampaignSearchCriteria(), null);
        assertThat(searched().getShownCountries()).isNull();
    }

    @Test
    void aPartnersOwnListIsNotLimitedAndTheRequestCannotSetIt() {
        CampaignSearchCriteria mine = new CampaignSearchCriteria();
        mine.setMine(true);
        mine.setShownCountries(List.of("mozambique"));
        service("india", "nigeria").search(null, mine, new User(UUID.randomUUID(), "s", "a@example.org", "A", "Org", 1L, 1L));
        assertThat(searched().getShownCountries()).isNull();
    }
}
