package org.egov.hcm.report.adapter.configfile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.stream.Collectors;
import org.egov.hcm.report.core.config.BoundaryHierarchy;
import org.egov.hcm.report.core.config.Limits;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.core.config.TemplateCatalog;
import org.egov.hcm.report.core.config.TemplateCatalog.Column;
import org.egov.hcm.report.core.config.TemplateCatalog.Config;
import org.egov.hcm.report.core.config.TemplateCatalog.Dataset;
import org.egov.hcm.report.core.config.TemplateCatalog.Filter;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.config.TemplateCatalog.ValueOption;
import org.egov.hcm.report.core.config.TemplateResolver;
import org.egov.hcm.report.port.ConfigPort;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.core.exc.StreamReadException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JavaType;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.exc.PropertyBindingException;
import tools.jackson.databind.json.JsonMapper;

@Component
public class ConfigFileAdapter implements ConfigPort {

    private static final String TEMPLATES = "report.config.templates-file";
    private static final String ROLES = "report.config.role-mapping-file";
    private static final String LIMITS = "report.config.limits-file";
    private static final String HIERARCHY = "report.config.boundary-hierarchy-file";

    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES,
                    DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(MapperFeature.ACCEPT_CASE_INSENSITIVE_ENUMS)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .build();

    private final TemplateCatalog catalog;
    private final Map<String, Template> templates;
    private final Map<String, RoleAccess> roles = new LinkedHashMap<>();
    private final Limits limits;
    private final BoundaryHierarchy hierarchy;

    public ConfigFileAdapter(@Value("${report.config.templates-file}") String templatesFile,
            @Value("${report.config.role-mapping-file}") String roleMappingFile,
            @Value("${report.config.limits-file}") String limitsFile,
            @Value("${report.config.boundary-hierarchy-file}") String boundaryHierarchyFile) {
        catalog = read(templatesFile, TEMPLATES, JSON.constructType(TemplateCatalog.class));
        templates = TemplateResolver.resolve(catalog);
        hierarchy = single(read(boundaryHierarchyFile, HIERARCHY, listOf(BoundaryHierarchy.class)), HIERARCHY);
        failOn(HIERARCHY, hierarchy.problems());
        failOn(TEMPLATES, hierarchy.problems(templates.values()));
        limits = single(read(limitsFile, LIMITS, listOf(Limits.class)), LIMITS);
        failOn(LIMITS, limits.problems());
        List<RoleAccess> mapping = read(roleMappingFile, ROLES, listOf(RoleAccess.class));
        List<String> problems = new ArrayList<>();
        for (RoleAccess role : mapping) {
            problems.addAll(role.problems(hierarchy, templates.keySet()));
            if (roles.putIfAbsent(role.role(), role) != null) {
                problems.add("role " + role.role() + ": duplicate");
            }
        }
        failOn(ROLES, problems);
    }

    @Override
    public Optional<Template> template(String code) {
        return Optional.ofNullable(templates.get(code));
    }

    @Override
    public Collection<Template> templates() {
        return templates.values();
    }

    @Override
    public Optional<Dataset> dataset(String key) {
        return Optional.ofNullable(catalog.datasets().get(key));
    }

    @Override
    public Optional<Column> column(String key) {
        return Optional.ofNullable(catalog.columns().get(key));
    }

    @Override
    public Optional<Filter> filter(String key) {
        return Optional.ofNullable(catalog.filters().get(key));
    }

    @Override
    public Optional<List<ValueOption>> valueSet(String key) {
        return Optional.ofNullable(catalog.valueSets().get(key));
    }

    @Override
    public Config settings() {
        return catalog.config();
    }

    @Override
    public List<Template> templatesFor(String role) {
        RoleAccess access = roles.get(role);
        return access == null ? List.of() : access.allowed(templates.values());
    }

    @Override
    public Optional<RoleAccess> role(String role) {
        return Optional.ofNullable(roles.get(role));
    }

    @Override
    public List<RoleAccess> roles(Collection<String> codes) {
        List<RoleAccess> mapped = codes.stream().filter(code -> !RoleAccess.ANY.equals(code)).map(this::role)
                .flatMap(Optional::stream).toList();
        return mapped.isEmpty() && !codes.isEmpty() ? role(RoleAccess.ANY).stream().toList() : mapped;
    }

    @Override
    public Limits limits() {
        return limits;
    }

    @Override
    public String hierarchyType() {
        return hierarchy.hierarchyType();
    }

    @Override
    public List<String> boundaryTypes() {
        return hierarchy.boundaryTypes();
    }

    @Override
    public OptionalInt level(String boundaryType) {
        return hierarchy.level(boundaryType);
    }

    @Override
    public String campaignType(String projectType) {
        return catalog.campaignTypes().stream().filter(type -> type.projectTypes().contains(projectType)).findFirst()
                .map(TemplateCatalog.CampaignType::code).orElse(projectType);
    }

    @Override
    public boolean topLevel(String boundaryType) {
        return hierarchy.topLevel(boundaryType);
    }

    public static JavaType listOf(Class<?> type) {
        return JSON.getTypeFactory().constructCollectionType(List.class, type);
    }

    private static <T> T single(List<T> records, String property) {
        if (records.size() != 1) {
            throw new IllegalStateException(property + ": must hold exactly one record");
        }
        return records.getFirst();
    }

    private static void failOn(String property, List<String> problems) {
        if (!problems.isEmpty()) {
            throw new IllegalStateException(property + ": " + String.join("; ", problems));
        }
    }

    public static <T> T read(String location, String property, JavaType type) {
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
