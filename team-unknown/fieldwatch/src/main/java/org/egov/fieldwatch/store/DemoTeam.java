package org.egov.fieldwatch.store;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.checks.Finding;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** The distributors of a demo team, set up by db/demo-team.sql. Without a team, every worker counts. */
@Repository
@RequiredArgsConstructor
public class DemoTeam {
    private record Member(String workerRef, String areaPath) {
        /** A finding about an area has no worker, and belongs to the team when it is about one of its health facilities. */
        boolean has(Finding f) {
            return f.areaPath().startsWith(areaPath) && (f.workerRef() == null || f.workerRef().equals(workerRef));
        }
    }

    private final JdbcClient db;

    /** The findings about the team and its health facilities. All of them when there is no team. */
    public List<Finding> only(List<Finding> findings) {
        List<Member> team = db.sql("SELECT worker_ref, area_path FROM team_worker")
                .query((rs, n) -> new Member(rs.getString(1), rs.getString(2))).list();
        return team.isEmpty() ? findings : findings.stream().filter(f -> team.stream().anyMatch(m -> m.has(f))).toList();
    }

    /** The name of each distributor, such as distributor_05, by pseudonym. Empty when there is no team. */
    public Map<String, String> names() {
        return db.sql("SELECT worker_ref, user_id FROM team_worker").query((rs, n) -> Map.entry(rs.getString(1), rs.getString(2))).list().stream()
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
    }
}
