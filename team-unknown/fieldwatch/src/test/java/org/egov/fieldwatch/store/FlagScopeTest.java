package org.egov.fieldwatch.store;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.util.List;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

class FlagScopeTest {
    private static Viewer viewer(String... areas) {
        return new Viewer("s1", List.of(areas).stream().map(a -> new Viewer.Area(a, 1)).toList());
    }

    private static FlagScope scope(JdbcClient db, String campaign) {
        FieldWatchProperties properties = mock(FieldWatchProperties.class);
        when(properties.tenant()).thenReturn("aa");
        when(properties.campaign()).thenReturn(campaign);
        return new FlagScope(db, properties);
    }

    @Test
    void aQueryWithoutTheAreaCheckIsRefused() {
        JdbcClient db = mock(JdbcClient.class);
        FlagScope scope = scope(db, "now");
        assertThatThrownBy(() -> scope.query("SELECT f.id FROM flag f", viewer("d1/"))).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(db);
    }

    @Test
    void aUserReadsThisCampaignInTheirOwnAreasOnly() throws Exception {
        try (EmbeddedPostgres pg = EmbeddedPostgres.start()) {
            JdbcClient db = JdbcClient.create(pg.getPostgresDatabase());
            db.sql("CREATE TABLE flag (id int, tenant text, campaign text, area_path text)").update();
            db.sql("""
                    INSERT INTO flag VALUES (1, 'aa', 'now', 'd1/b1/'), (2, NULL, 'now', 'd1/b1/a1/'), (3, 'aa', 'before', 'd1/b1/'),
                      (4, 'bb', 'now', 'd1/b1/'), (5, 'aa', 'now', 'd1/b10/'), (6, 'aa', 'now', 'd1/')""").update();
            String sql = "SELECT f.id FROM flag f WHERE " + FlagScope.VISIBLE + " ORDER BY f.id";
            assertThat(scope(db, "now").query(sql, viewer("d1/b1/")).query(Integer.class).list()).containsExactly(1, 2);
            assertThat(scope(db, "now").query(sql, viewer("d1/b1/", "d1/b10/")).query(Integer.class).list()).containsExactly(1, 2, 5);
            assertThat(scope(db, "").query(sql, viewer("d1/b1/")).query(Integer.class).list()).containsExactly(1, 2, 3);
            assertThat(scope(db, "now").query(sql, viewer()).query(Integer.class).list()).isEmpty();
        }
    }
}
