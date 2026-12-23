package org.egov.hcm.report.adapter.projecttree;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import org.springframework.validation.annotation.Validated;

@Component
@EnableConfigurationProperties(ProjectTree.Tables.class)
public class ProjectTree {

    private static final String NAME = "[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)?";

    @Validated
    @ConfigurationProperties("report.tree")
    public record Tables(@NotNull @Pattern(regexp = NAME) String project, @NotNull @Pattern(regexp = NAME) String address,
            @NotNull @Pattern(regexp = NAME) String task) {
    }

    private final Tables tables;
    private final String projects;

    public ProjectTree(Tables tables) {
        this.tables = tables;
        String nodes = """
                SELECT p.id AS project_id, p.ids AS ids, a.code AS code, a.type AS type
                FROM (SELECT id, if(project_hierarchy = '', [id], splitByChar('.', project_hierarchy)) AS ids
                      FROM %s FINAL
                      WHERE tenant_id = {tenant_id:String} AND NOT is_deleted
                        AND (id = {context_id:String} OR startsWith(project_hierarchy, concat({context_id:String}, '.')))) AS p
                INNER JOIN (SELECT project_id, argMax(boundary, _ingested_at) AS code, argMax(boundary_type, _ingested_at) AS type
                      FROM %s FINAL
                      WHERE tenant_id = {tenant_id:String} AND boundary != ''
                      GROUP BY project_id) AS a ON a.project_id = p.id""".formatted(tables.project(), tables.address());
        this.projects = """
                (SELECT n.project_id AS project_id, arrayMap(x -> x.2, arraySort(x -> x.1, groupArray((n.pos, c.code)))) AS codes,
                       any(n.type) AS type
                FROM (SELECT project_id, type, pos, id FROM (%1$s) ARRAY JOIN ids AS id, arrayEnumerate(ids) AS pos) AS n
                INNER JOIN (%1$s) AS c ON c.project_id = n.id
                GROUP BY n.project_id)""".formatted(nodes);
    }

    public Tables tables() {
        return tables;
    }

    public String projects() {
        return projects;
    }
}
