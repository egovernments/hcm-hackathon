package org.egov.fieldwatch.checks;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Predicate;
import org.egov.fieldwatch.config.Limits;

/** The other workers to compare one worker with: those nearby, so a hard area is not compared with an easy one. */
public final class Peers<T> {
    /** Fewer others than this say too little, and would say too much about each of them. */

    private final Map<String, List<T>> byArea = new HashMap<>();

    public Peers(Collection<T> all, Function<T, String> areaPath) {
        for (T item : all) {
            String path = areaPath.apply(item);
            if (path == null) continue;
            for (String area = path; !area.isEmpty(); area = parent(area)) byArea.computeIfAbsent(area, a -> new ArrayList<>()).add(item);
        }
    }

    /** The others in the smallest area around this one that has enough of them. Empty when even the widest has too few. */
    public List<T> around(String areaPath, Predicate<T> isOther) {
        if (areaPath == null) return List.of();
        for (String area = areaPath; !area.isEmpty(); area = parent(area)) {
            List<T> others = byArea.getOrDefault(area, List.of()).stream().filter(isOther).toList();
            if (others.size() >= Limits.current().checks().peersEnough()) return others;
        }
        return List.of();
    }

    /** The middle value. Of an even number of values, the lower of the two in the middle, so it is a number somebody really had. */
    public static <N extends Comparable<? super N>> N usual(Collection<N> values) {
        return values.stream().sorted().skip((values.size() - 1) / 2).findFirst().orElseThrow();
    }

    /** "d1/b1/a1/" to "d1/b1/", and "d1/" to "". */
    private static String parent(String area) {
        return area.substring(0, area.lastIndexOf('/', area.length() - 2) + 1);
    }
}
