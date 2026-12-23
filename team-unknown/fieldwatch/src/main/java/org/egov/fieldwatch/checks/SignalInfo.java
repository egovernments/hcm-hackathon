package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.annotation.JsonAlias;
import java.util.List;
import lombok.Builder;
import lombok.Singular;

/** What a signal offers to a rule. The ranges keep a mistyped limit out, and the dashboard can build its form from them. */
@Builder
public record SignalInfo(String code, String description, Subject subject, @Singular List<Param> params, @Singular List<Metric> metrics) {
    /** A setting of the measurement. A Boolean default means yes or no, and then min and max say nothing. */
    public record Param(String name, String description, int min, int max, @JsonAlias("default") Object defaultValue) {
        public static Param flag(String name, String description, boolean defaultValue) {
            return new Param(name, description, 0, 1, defaultValue);
        }

        public boolean isFlag() {
            return defaultValue instanceof Boolean;
        }
    }

    public record Metric(String name, String unit, int min, int max) {}
}
