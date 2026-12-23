package org.egov.fieldwatch.auth;

import java.util.List;

/**
 * The signed-in user of one request, and the areas they supervise.
 * An area covers every flag whose area path starts with it, so "d1/" covers "d1/b1/a1/".
 * A user may see every flag in their areas, but act on one only once it has reached their level:
 * a district supervisor (level 2) waits until a flag is escalated to level 2.
 * A user with no areas sees no flags.
 */
public record Viewer(String userId, List<Area> assignments) {
    /** Name of the request attribute that holds the viewer. */
    public static final String ATTRIBUTE = "fieldwatch.viewer";

    /** One row of the assignment table: 1 field supervisor, 2 district supervisor, 3 campaign manager. */
    public record Area(String path, int level) {}

    public Viewer {
        assignments = List.copyOf(assignments);
    }

    public List<String> areas() {
        return assignments.stream().map(Area::path).distinct().toList();
    }

    public String[] areaArray() {
        return areas().toArray(String[]::new);
    }

    /** Whether there can be supervisors below this user. A field supervisor has none. */
    public boolean hasSupervisorsBelow() {
        return assignments.stream().anyMatch(a -> a.level() > 1);
    }

    /** True when one of the user's areas covers the flag at a level the flag has reached. */
    public boolean canAct(String flagAreaPath, int flagLevel) {
        return assignments.stream().anyMatch(a -> flagAreaPath.startsWith(a.path()) && a.level() <= flagLevel);
    }
}
