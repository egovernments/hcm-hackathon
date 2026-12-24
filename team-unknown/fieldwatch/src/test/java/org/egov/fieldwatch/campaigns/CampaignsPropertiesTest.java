package org.egov.fieldwatch.campaigns;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.egov.fieldwatch.campaigns.CampaignsProperties.Campaign;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class CampaignsPropertiesTest {
    private static CampaignsProperties of(String... more) {
        return new CampaignsProperties(List.of(more), "fieldwatch", 3);
    }

    @Test
    void readsEachCampaign() {
        assertThat(of("bb:CMP-2:2026-01-15:Africa/Lagos", " aa:CMP-3:2026-01-16", "").all()).containsExactly(
                new Campaign("bb", "CMP-2", LocalDate.of(2026, 1, 15), ZoneId.of("Africa/Lagos")),
                new Campaign("aa", "CMP-3", LocalDate.of(2026, 1, 16), null));
    }

    @ParameterizedTest
    @ValueSource(strings = {"bb", "bb:CMP-2", ":CMP-2:2026-01-15", "bb:CMP-2:15.01.2026", "bb:CMP-2:2026-01-15:Nowhere", "bb:CMP-2:2026-01-15:UTC:x"})
    void saysWhichEntryIsWrong(String entry) {
        CampaignsProperties settings = of(entry);
        assertThatThrownBy(settings::all).isInstanceOf(IllegalStateException.class).hasMessageContaining("'" + entry + "'");
    }

    @Test
    void eachCampaignHasASchemaOfItsOwn() {
        CampaignsProperties settings = of("bb.city:CMP-2026-02:2026-01-15");
        assertThat(settings.schemaOf(settings.all().get(0))).isEqualTo("fieldwatch_bb_city_cmp_2026_02");
        assertThatThrownBy(() -> settings.schemaOf(new Campaign("bb", "x".repeat(60), LocalDate.EPOCH, null))).hasMessageContaining("too long");
    }

    @ParameterizedTest
    @CsvSource({
        "jdbc:postgresql://db/x, jdbc:postgresql://db/x?currentSchema=s",
        "jdbc:postgresql://db/x?currentSchema=fieldwatch, jdbc:postgresql://db/x?currentSchema=s",
        "jdbc:postgresql://db/x?currentSchema=fieldwatch&sslmode=require, jdbc:postgresql://db/x?sslmode=require&currentSchema=s",
        "jdbc:postgresql://db/x?sslmode=require&currentSchema=fieldwatch, jdbc:postgresql://db/x?sslmode=require&currentSchema=s"})
    void theAddressOfOurDatabaseGetsThatSchema(String url, String expected) {
        assertThat(CampaignEngine.inSchema(url, "s")).isEqualTo(expected);
    }
}
