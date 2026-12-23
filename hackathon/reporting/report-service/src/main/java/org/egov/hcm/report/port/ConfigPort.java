package org.egov.hcm.report.port;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;
import org.egov.hcm.report.core.config.Limits;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.core.config.TemplateCatalog.Column;
import org.egov.hcm.report.core.config.TemplateCatalog.Config;
import org.egov.hcm.report.core.config.TemplateCatalog.Dataset;
import org.egov.hcm.report.core.config.TemplateCatalog.Filter;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.config.TemplateCatalog.ValueOption;

public interface ConfigPort {

    Optional<Template> template(String code);

    Collection<Template> templates();

    List<Template> templatesFor(String role);

    Optional<Dataset> dataset(String key);

    Optional<Column> column(String key);

    Optional<Filter> filter(String key);

    Optional<List<ValueOption>> valueSet(String key);

    Config settings();

    Optional<RoleAccess> role(String role);

    List<RoleAccess> roles(Collection<String> roles);

    Limits limits();

    String hierarchyType();

    List<String> boundaryTypes();

    OptionalInt level(String boundaryType);

    boolean topLevel(String boundaryType);

    String campaignType(String projectType);
}
