package org.egov.fieldwatch.auth;

import java.util.List;

/**
 * The signed-in user of one request, and the areas they may see.
 * An area covers every flag whose area path starts with it, so "d1/" covers "d1/b1/a1/".
 * A user with no areas sees no flags.
 */
public record Viewer(String userId, List<String> areas) {
    /** Name of the request attribute that holds the viewer. */
    public static final String ATTRIBUTE = "fieldwatch.viewer";

    public Viewer {
        areas = List.copyOf(areas);
    }

    public String[] areaArray() {
        return areas.toArray(String[]::new);
    }
}
