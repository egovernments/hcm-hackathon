package org.egov.hcm.report.core.config;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.OptionalInt;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;

public record BoundaryHierarchy(
        @JsonProperty(required = true) String hierarchyType,
        @JsonProperty(required = true) List<String> boundaryTypes,
        @JsonProperty(required = true) List<String> topLevelNames) {

    public BoundaryHierarchy {
        boundaryTypes = TemplateCatalog.list(boundaryTypes);
        topLevelNames = TemplateCatalog.list(topLevelNames);
    }

    public OptionalInt level(String boundaryType) {
        int index = boundaryType == null ? -1 : boundaryTypes.indexOf(boundaryType);
        return index < 0 ? OptionalInt.empty() : OptionalInt.of(index + 1);
    }

    public boolean topLevel(String boundaryType) {
        return topLevelNames.stream().anyMatch(name -> name.equalsIgnoreCase(boundaryType));
    }

    public List<String> problems() {
        List<String> problems = new ArrayList<>();
        if (hierarchyType == null || boundaryTypes == null || topLevelNames == null) {
            problems.add("hierarchyType, boundaryTypes and topLevelNames must not be null");
            return problems;
        }
        if (boundaryTypes.isEmpty()) {
            problems.add("boundaryTypes is empty");
        }
        if (new HashSet<>(boundaryTypes).size() != boundaryTypes.size()) {
            problems.add("boundaryTypes has a duplicate");
        }
        if (boundaryTypes.stream().anyMatch(String::isBlank)) {
            problems.add("boundaryTypes has a blank entry");
        }
        if (topLevelNames.isEmpty() || topLevelNames.stream().anyMatch(String::isBlank)) {
            problems.add("topLevelNames is empty or has a blank entry");
        }
        return problems;
    }

    public List<String> problems(Collection<Template> templates) {
        return templates.stream()
                .filter(t -> t.access().minBoundaryLevel() != null && t.access().minBoundaryLevel() > boundaryTypes.size())
                .map(t -> "template " + t.code() + ": access.minBoundaryLevel is deeper than the boundary hierarchy")
                .toList();
    }
}
