package org.egov.hcm.report.adapter.configfile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import org.egov.hcm.report.core.config.TemplateCatalog;
import org.egov.hcm.report.core.config.TemplateCatalog.Column;
import org.egov.hcm.report.core.config.TemplateCatalog.Dataset;
import org.egov.hcm.report.core.config.TemplateCatalog.Filter;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.config.TemplateCatalog.ValueOption;
import org.egov.hcm.report.core.config.TemplateResolver;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.core.exc.StreamReadException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.exc.PropertyBindingException;
import tools.jackson.databind.json.JsonMapper;

@Component
public class ConfigFileAdapter {

    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES,
                    DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(MapperFeature.ACCEPT_CASE_INSENSITIVE_ENUMS)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .build();

    private final TemplateCatalog catalog;
    private final Map<String, Template> templates;

    public ConfigFileAdapter(@Value("${report.config.templates-file}") String templatesFile) {
        catalog = read(templatesFile, "report.config.templates-file", TemplateCatalog.class);
        templates = TemplateResolver.resolve(catalog);
    }

    public Optional<Template> template(String code) {
        return Optional.ofNullable(templates.get(code));
    }

    public Collection<Template> templates() {
        return templates.values();
    }

    public Optional<Dataset> dataset(String key) {
        return Optional.ofNullable(catalog.datasets().get(key));
    }

    public Optional<Column> column(String key) {
        return Optional.ofNullable(catalog.columns().get(key));
    }

    public Optional<Filter> filter(String key) {
        return Optional.ofNullable(catalog.filters().get(key));
    }

    public Optional<List<ValueOption>> valueSet(String key) {
        return Optional.ofNullable(catalog.valueSets().get(key));
    }

    public TemplateCatalog.Config settings() {
        return catalog.config();
    }

    static <T> T read(String location, String property, Class<T> type) {
        if (location == null || location.isBlank()) {
            throw new IllegalStateException(property + " is not set");
        }
        Path file = Path.of(location);
        byte[] content;
        try {
            content = Files.readAllBytes(file);
        } catch (IOException e) {
            throw new IllegalStateException(property + ": cannot read " + file.toAbsolutePath().normalize());
        }
        try {
            return JSON.readValue(content, type);
        } catch (JacksonException e) {
            throw new IllegalStateException(property + ": " + file.getFileName() + " is not valid at "
                    + where(e) + ": " + problem(e));
        }
    }

    private static String where(JacksonException e) {
        String path = e.getPath().stream()
                .map(ref -> ref.getPropertyName() != null ? "." + ref.getPropertyName() : "[" + ref.getIndex() + "]")
                .collect(Collectors.joining());
        return path.isEmpty() ? "the top level" : path.substring(path.startsWith(".") ? 1 : 0);
    }

    // Jackson messages can quote the offending value, so only the field name and the kind of problem are kept.
    private static String problem(JacksonException e) {
        if (e instanceof PropertyBindingException unknown) {
            return "unknown field " + unknown.getPropertyName();
        }
        String message = e.getOriginalMessage();
        if (message != null && message.startsWith("Missing required creator property")) {
            return message.lines().findFirst().orElse(message);
        }
        if (e instanceof StreamReadException) {
            return "not valid JSON";
        }
        return "wrong type or value";
    }
}
