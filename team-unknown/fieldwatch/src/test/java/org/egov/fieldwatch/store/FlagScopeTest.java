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
    void onlyTheFieldSupervisorDecidesAndTheOthersReadWhatIsReported() throws Exception {
        Viewer viewer = new Viewer("d", List.of(new Viewer.Area("d1/", 2), new Viewer.Area("d2/b1/", 1)));
        try (EmbeddedPostgres pg = EmbeddedPostgres.start()) {
            JdbcClient db = JdbcClient.create(pg.getPostgresDatabase());
            db.sql("CREATE TABLE flag (tenant text, campaign text, area_path text, level int)").update();
            db.sql("""
                    INSERT INTO flag SELECT 'aa', 'now', path, level FROM unnest(ARRAY['d1/', 'd1/b1/', 'd10/b1/', 'd2/b1/a1/', 'd2/b2/']) AS path,
                      generate_series(1, 3) AS level""").update();
            record Flag(String area, int level, boolean mine, boolean readable) {}
            List<Flag> flags = scope(db, "now").query("SELECT f.area_path, f.level, " + FlagScope.MINE + " AS mine, (" + FlagScope.READABLE
                    + ") AS readable FROM flag f WHERE " + FlagScope.VISIBLE, viewer)
                    .query((rs, n) -> new Flag(rs.getString(1), rs.getInt(2), rs.getBoolean(3), rs.getBoolean(4))).list();
            assertThat(flags).hasSize(9).allSatisfy(f -> {
                assertThat(f.mine()).isEqualTo(viewer.canAct(f.area(), f.level())).isEqualTo(f.area().equals("d2/b1/a1/") && f.level() == 1);
                assertThat(f.readable()).isEqualTo(viewer.canRead(f.area(), f.level())).isEqualTo(f.area().equals("d2/b1/a1/") || f.level() > 1);
            });
        }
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
