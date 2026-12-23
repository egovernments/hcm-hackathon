package org.egov.fieldwatch.checks;

/** Area paths, such as "d1/b1/v1/". */
public final class Areas {
    private Areas() {}

    /** "d1/b1/v1/" belongs to block "d1/b1/". A path with one level is its own block. */
    public static String block(String areaPath) {
        String trimmed = areaPath.endsWith("/") ? areaPath.substring(0, areaPath.length() - 1) : areaPath;
        int cut = trimmed.lastIndexOf('/');
        return cut < 0 ? areaPath : trimmed.substring(0, cut + 1);
    }
}
