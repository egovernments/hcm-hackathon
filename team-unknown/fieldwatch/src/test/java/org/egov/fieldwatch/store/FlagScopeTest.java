package org.egov.fieldwatch.store;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.util.List;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

class FlagScopeTest {
    @Test
    void aQueryWithoutTheAreaCheckIsRefused() {
        JdbcClient db = mock(JdbcClient.class);
        FlagScope scope = new FlagScope(db, mock(FieldWatchProperties.class));
        assertThatThrownBy(() -> scope.query("SELECT f.id FROM flag f", new Viewer("s1", List.of()))).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(db);
    }
}
