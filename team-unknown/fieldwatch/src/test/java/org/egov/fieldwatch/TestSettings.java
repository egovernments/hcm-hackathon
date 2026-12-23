package org.egov.fieldwatch;

import java.io.IOException;
import java.io.UncheckedIOException;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.core.env.PropertiesPropertySource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.PropertiesLoaderUtils;

/** The settings of application.properties, for tests that build classes without Spring. Nothing is repeated here. */
public final class TestSettings {
    private static final Binder BINDER = binder();
    public static final TuningProperties TUNING = BINDER.bind("fieldwatch.tuning", TuningProperties.class).get();

    private TestSettings() {}

    /** One value of application.properties, such as get("fieldwatch.live.look-back", Integer.class). */
    public static <T> T get(String name, Class<T> type) {
        return BINDER.bind(name, type).get();
    }

    /** The same rule with another severity. */
    public static Rule withSeverity(Rule r, String severity) {
        return new Rule(r.id(), r.version(), r.check(), r.title(), severity, r.params(), r.explanation(), r.innocentReason(), r.enabled());
    }

    private static Binder binder() {
        try {
            var file = PropertiesLoaderUtils.loadProperties(new ClassPathResource("application.properties"));
            return new Binder(ConfigurationPropertySources.from(new PropertiesPropertySource("application.properties", file)));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
