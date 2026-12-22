package org.egov.calendar.service;

import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.web.models.ClashSettings;
import org.egov.calendar.web.models.CombinablePair;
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
    private final SettingsService service = new SettingsService(repository, telemetry);

    @Test
    void showsWhetherTheTenantHasItsOwnValues() {
        when(repository.findSetting("nigeria")).thenReturn(new ClashSetting("default", "District", 14));
        when(repository.findOwnSetting("nigeria")).thenReturn(Optional.empty());
        when(repository.listPairs("nigeria")).thenReturn(List.<String[]>of(new String[]{"default", "SMC", "VITAMIN_A"}));

        var res = service.get(null, " Nigeria ");
        assertThat(res.getSettings().getCountry()).isEqualTo("nigeria");
        assertThat(res.getSettings().getFlagFromPct()).isEqualTo(60);
        assertThat(res.getSettings().getStrongFromPct()).isEqualTo(80);
        assertThat(res.getSettings().getAppliesFrom()).isEqualTo("DEFAULT");
        assertThat(res.getSettings().getWindowDays()).isEqualTo(14);
        assertThat(res.getCombinablePairs()).extracting(CombinablePair::getTypeA).containsExactly("SMC");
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
    void strongCannotBeBelowTheFlagCutOff() {
        when(repository.findSetting("nigeria")).thenReturn(new ClashSetting("default", "District", 14, 60, 80, 5));
        assertThatThrownBy(() -> service.update(null, ClashSettings.builder().country("Nigeria").flagFromPct(90).build()))
                .isInstanceOf(CustomException.class)
                .hasMessageContaining("strongFromPct");
        verify(repository, never()).saveSetting(any());
    }

    @Test
    void aPairNeedsTwoDifferentTypes() {
        assertThatThrownBy(() -> service.addPair(null, CombinablePair.builder().tenantId("mz").typeA("smc").typeB(" SMC ").build()))
                .hasMessageContaining("two different interventions");
    }

    @Test
    void removingADefaultPairFromATenantExplainsWhere() {
        when(repository.removePair(any(), any(), any())).thenReturn(false);
        when(repository.listPairs("mz")).thenReturn(List.<String[]>of(new String[]{"default", "SMC", "VITAMIN_A"}));
        assertThatThrownBy(() -> service.removePair(null, CombinablePair.builder().tenantId("mz").typeA("vitamin_a").typeB("smc").build()))
                .isInstanceOf(CustomException.class)
                .hasMessageContaining("country \"default\"");
    }
}
