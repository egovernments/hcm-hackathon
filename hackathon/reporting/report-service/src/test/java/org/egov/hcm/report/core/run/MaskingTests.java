package org.egov.hcm.report.core.run;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnType;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.PersonalData;
import org.egov.hcm.report.core.query.OutputColumn;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.junit.jupiter.api.Test;

class MaskingTests {

    static final OutputColumn NAME = column("_c1", "holder_name", new PersonalData(false, "holder_type", "STAFF"), false);
    static final OutputColumn SHOWN_TYPE = column("_c2", "holder_type", null, false);
    static final OutputColumn HIDDEN_TYPE = column("_c2", "holder_type", null, true);

    static OutputColumn column(String alias, String code, PersonalData rule, boolean hidden) {
        return new OutputColumn(alias, code, code, ColumnType.STRING, null, null, rule, hidden);
    }

    static Masking masking(boolean personalData, Layout layout, List<String> groupBy, OutputColumn... columns) {
        RoleAccess role = new RoleAccess("ROLE", "COUNTRY", List.of("*"), personalData, HistoryVisibility.OWN, List.of(), null);
        return new Masking(TestScopes.of("tenant.a", "CTX-A", role, null, 1, "BND_A"),
                new ResolvedSheet("data", null, layout, List.of(), groupBy, null, null, List.of(), Map.of(), 1, null, null), List.of(columns));
    }

    static boolean hides(Masking masking, String type) {
        return masking.hides(NAME, type == null ? Map.of() : Map.of("_c1", "Synthetic", "_c2", type));
    }

    @Test
    void aConditionalColumnIsShownOnlyWhenItsConditionIsKnownAndDiffers() {
        for (OutputColumn type : List.of(SHOWN_TYPE, HIDDEN_TYPE)) {
            Masking masking = masking(false, Layout.LIST, List.of(), NAME, type);
            assertThat(hides(masking, "WAREHOUSE")).isFalse();
            assertThat(hides(masking, "STAFF")).isTrue();
            assertThat(hides(masking, "")).isTrue();
            assertThat(hides(masking, null)).isTrue();
        }
        assertThat(hides(masking(false, Layout.LIST, List.of(), NAME), "WAREHOUSE")).isTrue();
    }

    @Test
    void aTotalledConditionIsNotTrusted() {
        assertThat(hides(masking(false, Layout.AGGREGATE, List.of(), NAME, SHOWN_TYPE), "WAREHOUSE")).isTrue();
        assertThat(hides(masking(false, Layout.AGGREGATE, List.of("holder_type"), NAME, SHOWN_TYPE), "WAREHOUSE")).isFalse();
    }

    @Test
    void aRoleWithPersonalDataSeesEverything() {
        assertThat(hides(masking(true, Layout.LIST, List.of(), NAME, SHOWN_TYPE), "STAFF")).isFalse();
    }
}
