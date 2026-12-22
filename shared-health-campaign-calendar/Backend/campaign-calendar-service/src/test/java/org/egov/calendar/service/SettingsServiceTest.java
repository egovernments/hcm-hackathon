package org.egov.calendar.service;

import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.web.models.ClashSettings;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class SettingsServiceTest {

    private final ClashRuleRepository repository = mock(ClashRuleRepository.class);
    private final TelemetryService telemetry = mock(TelemetryService.class);
    private final org.egov.calendar.service.audit.AuditLog auditLog = mock(org.egov.calendar.service.audit.AuditLog.class);
    private final SettingsService service = new SettingsService(repository, telemetry, auditLog);

    @Test
    void showsWhetherTheTenantHasItsOwnValues() {
        when(repository.findSetting("nigeria")).thenReturn(new ClashSetting("default", "District", 14));
        when(repository.findOwnSetting("nigeria")).thenReturn(Optional.empty());

        var res = service.get(null, " Nigeria ");
        assertThat(res.getSettings().getCountry()).isEqualTo("nigeria");
        assertThat(res.getSettings().getFlagFromPct()).isEqualTo(60);
        assertThat(res.getSettings().getStrongFromPct()).isEqualTo(80);
        assertThat(res.getSettings().getAppliesFrom()).isEqualTo("DEFAULT");
        assertThat(res.getSettings().getWindowDays()).isEqualTo(14);
        assertThat(res.getSettings().getPlaceWeight()).isEqualTo(40);
        assertThat(res.getSettings().getTypeWeight()).isEqualTo(30);
    }

    @Test
    void updateChecksEveryValueAtOnce() {
        assertThatThrownBy(() -> service.update(null, ClashSettings.builder().windowDays(400).build()))
                .isInstanceOf(CustomException.class)
                .satisfies(e -> assertThat(((CustomException) e).getErrors()).containsKeys("INVALID_COUNTRY", "INVALID_SETTINGS"));
        verify(repository, never()).saveSetting(any());
    }

    @Test
    void valuesLeftOutKeepWhatAppliesNow() {
        when(repository.findSetting("nigeria")).thenReturn(new ClashSetting("default", "District", 14, 60, 80, 5));
        when(repository.findOwnSetting("nigeria")).thenReturn(Optional.empty());
        service.update(null, ClashSettings.builder().country("Nigeria").flagFromPct(70).build());
        verify(repository).saveSetting(new ClashSetting("nigeria", "District", 14, 70, 80, 5));
    }

    @Test
    void theAuditLogKeepsOnlyTheValuesThatChanged() {
        when(repository.findSetting("nigeria")).thenReturn(new ClashSetting("default", "District", 14, 60, 80, 5));
        when(repository.findOwnSetting("nigeria")).thenReturn(Optional.empty());
        service.update(null, ClashSettings.builder().country("Nigeria").flagFromPct(70).windowDays(14).build());
        verify(auditLog).record(org.mockito.ArgumentMatchers.eq("SETTING"), org.mockito.ArgumentMatchers.eq("nigeria"),
                org.mockito.ArgumentMatchers.eq("UPDATED"),
                org.mockito.ArgumentMatchers.eq(java.util.Map.of("flagFromPct", java.util.Map.of("from", 60, "to", 70))),
                any(), any(), org.mockito.ArgumentMatchers.eq("nigeria"));
    }

    @Test
    void strongCannotBeBelowTheFlagCutOff() {
        when(repository.findSetting("nigeria")).thenReturn(new ClashSetting("default", "District", 14, 60, 80, 5));
        assertThatThrownBy(() -> service.update(null, ClashSettings.builder().country("Nigeria").flagFromPct(90).build()))
                .isInstanceOf(CustomException.class)
                .hasMessageContaining("strongFromPct");
        verify(repository, never()).saveSetting(any());
    }

    @Test
    void weightsMustAddUpTo100() {
        when(repository.findSetting("nigeria")).thenReturn(new ClashSetting("default", "District", 14, 60, 80, 5));
        assertThatThrownBy(() -> service.update(null, ClashSettings.builder().country("Nigeria").placeWeight(50).build()))
                .isInstanceOf(CustomException.class)
                .hasMessageContaining("add up to 100");
        service.update(null, ClashSettings.builder().country("Nigeria").placeWeight(50).typeWeight(20).build());
        verify(repository).saveSetting(new ClashSetting("nigeria", "District", 14, 60, 80, 5, 50, 30, 20));
    }
}
