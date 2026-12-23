package org.egov.fieldwatch.checks.signals;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.json.JsonMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import java.util.stream.Stream;
import org.egov.fieldwatch.checks.RuleRunner;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.engine.HcmDatabase;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.Resource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.yaml.snakeyaml.Yaml;

/** Makes a signal of every file in fieldwatch.signal-files. The engine does not start with a file that cannot run. */
@Configuration
public class SignalFiles {
    private static final ObjectMapper MAPPER = JsonMapper.builder().propertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();

    /** Signals written in Java and signals from files are the same to a rule. */
    @Bean
    RuleRunner ruleRunner(List<Signal> inJava, @Value("${fieldwatch.signal-files}") Resource[] files, HcmDatabase hcm, JdbcClient own) throws IOException {
        List<Signal> fromFiles = new ArrayList<>();
        for (Resource file : files) fromFiles.add(new ConfiguredSignal(read(file), hcm, own));
        return new RuleRunner(Stream.concat(inJava.stream(), fromFiles.stream()).toList());
    }

    public static SignalFile read(Resource resource) throws IOException {
        return read(resource, "Signal file ", SignalFile.class, SignalFile::problems);
    }

    /** Reads a YAML file of ours, and refuses one that is empty, has an unknown field or cannot run. */
    public static <T> T read(Resource resource, String kind, Class<T> type, Function<T, List<String>> check) throws IOException {
        T file;
        try (InputStream in = resource.getInputStream()) {
            file = MAPPER.convertValue(new Yaml().load(in), type);
        } catch (RuntimeException e) {
            throw new IllegalStateException(kind + resource.getFilename() + " cannot be read: " + e.getMessage(), e);
        }
        if (file == null) throw new IllegalStateException(kind + resource.getFilename() + " is empty");
        List<String> problems = check.apply(file);
        if (!problems.isEmpty()) throw new IllegalStateException(kind + resource.getFilename() + " cannot run: " + String.join(". ", problems));
        return file;
    }
}
