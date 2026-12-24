package org.egov.hcm.report.core.config;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.model.Feature;

public record RoleAccess(
        @JsonProperty(required = true) String role,
        @JsonProperty(required = true) String scopeLevel,
        @JsonProperty(required = true) List<String> templates,
        @JsonProperty(required = true) Boolean personalData,
        @JsonProperty(required = true) HistoryVisibility historyVisibility,
        @JsonProperty(required = true) List<Feature> features,
        Long aiDailyTokens) {

    public static final String ANY = "*";

    public enum HistoryVisibility { OWN, SCOPE }

    public RoleAccess {
        templates = TemplateCatalog.list(templates);
        features = TemplateCatalog.list(features);
    }

    public RoleAccess withoutPersonalData() {
        return new RoleAccess(role, scopeLevel, templates, false, historyVisibility, features, aiDailyTokens);
    }

    public List<Template> allowed(Collection<Template> all) {
        return all.stream()
                .filter(Template::enabled)
                .filter(this::permits)
                .toList();
    }

    public boolean permits(Template t) {
        return (templates.contains(ANY) || templates.contains(t.code()))
                && (t.access().roles().contains(ANY) || t.access().roles().contains(role));
    }

    public List<String> problems(BoundaryHierarchy hierarchy, Set<String> templateCodes) {
        List<String> problems = new ArrayList<>();
        String where = "role " + role;
        if (role == null || role.isBlank()) {
            problems.add("a role has no code");
        }
        List<String> missing = new ArrayList<>();
        if (scopeLevel == null) missing.add("scopeLevel");
        if (templates == null) missing.add("templates");
        if (personalData == null) missing.add("personalData");
        if (historyVisibility == null) missing.add("historyVisibility");
        if (features == null) missing.add("features");
        if (!missing.isEmpty()) {
            problems.add(where + ": " + String.join(", ", missing) + " must not be null");
            return problems;
        }
        if (aiDailyTokens != null && aiDailyTokens < 0) {
            problems.add(where + ": aiDailyTokens must not be negative");
        }
        if (hierarchy.level(scopeLevel).isEmpty()) {
            problems.add(where + ": scopeLevel " + scopeLevel + " is not in the boundary hierarchy");
        }
        if (templates.contains(ANY) && templates.size() > 1) {
            problems.add(where + ": " + ANY + " must be the only template entry");
        }
        templates.stream().filter(code -> !ANY.equals(code) && !templateCodes.contains(code))
                .forEach(code -> problems.add(where + ": unknown template " + code));
        return problems;
    }
}
