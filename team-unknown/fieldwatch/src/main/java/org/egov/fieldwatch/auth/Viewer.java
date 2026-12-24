package org.egov.fieldwatch.auth;

import java.util.List;

/**
 * The signed-in user of one request, and the areas they supervise.
 * An area covers every flag whose area path starts with it, so "d1/" covers "d1/b1/a1/".
 * A field supervisor (level 1) sees every flag there and works on it until its time is up. Then it is reported (its level goes above 1):
 * from then on the people above can read it too, and nobody can change it.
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

    public boolean isCampaignManager() {
        return assignments.stream().anyMatch(a -> a.level() >= 3);
    }

    /** Only the field supervisor of the area, and only until the flag is reported. */
    public boolean canAct(String flagAreaPath, int flagLevel) {
        return flagLevel == 1 && covers(flagAreaPath, true);
    }

    /** The field supervisor of the area always, and the people above them once the flag is reported. */
    public boolean canRead(String flagAreaPath, int flagLevel) {
        return covers(flagAreaPath, true) || flagLevel > 1 && isAbove(flagAreaPath);
    }

    /** Whether the user is a district supervisor or a campaign manager of this area. */
    public boolean isAbove(String flagAreaPath) {
        return covers(flagAreaPath, false);
    }

    private boolean covers(String flagAreaPath, boolean asFieldSupervisor) {
        return assignments.stream().anyMatch(a -> a.level() == 1 == asFieldSupervisor && flagAreaPath.startsWith(a.path()));
    }
}
