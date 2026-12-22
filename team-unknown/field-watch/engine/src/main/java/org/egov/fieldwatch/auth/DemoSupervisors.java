package org.egov.fieldwatch.auth;

import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * The campaign data has no field or district supervisors, so for the demo we make our own from the areas in the day:
 * <ul>
 *   <li>fs-001, fs-002, ...: level 1, one per block (an area path without its last part)</li>
 *   <li>ds-01, ds-02, ...: level 2, one per district (the first part)</li>
 *   <li>cm: level 3, every district</li>
 *   <li>tester: level 1 on the block with the most deliveries, the test login for judges and the feedback bot</li>
 * </ul>
 * User ids are numbered, so no real area code ever reaches Git or a log. Runs only when the assignment table is empty.
 */
@Component
public class DemoSupervisors {
    static final String TESTER = "tester";
    private static final Logger log = LoggerFactory.getLogger(DemoSupervisors.class);

    private final DemoProperties properties;
    private final JdbcClient db;

    DemoSupervisors(DemoProperties properties, JdbcClient db) {
        this.properties = properties;
        this.db = db;
    }

    /** @param deliveryAreas the area path of every delivery in the day, repeats included */
    @Transactional
    public void seed(List<String> deliveryAreas) {
        if (!properties.enabled() || deliveryAreas.isEmpty()) return;
        if (db.sql("SELECT count(*) FROM assignment").query(Long.class).single() > 0) return;

        Map<String, Long> deliveriesPerBlock = deliveryAreas.stream()
                .collect(Collectors.groupingBy(DemoSupervisors::block, TreeMap::new, Collectors.counting()));
        TreeSet<String> districts = deliveriesPerBlock.keySet().stream().map(DemoSupervisors::district)
                .collect(Collectors.toCollection(TreeSet::new));

        int n = 0;
        for (String block : deliveriesPerBlock.keySet()) add("fs-%03d".formatted(++n), block, 1);
        n = 0;
        for (String district : districts) add("ds-%02d".formatted(++n), district, 2);
        for (String district : districts) add("cm", district, 3);
        String busiest = deliveriesPerBlock.entrySet().stream()
                .max(Map.Entry.<String, Long>comparingByValue().thenComparing(Map.Entry.comparingByKey(Comparator.reverseOrder())))
                .map(Map.Entry::getKey).orElseThrow();
        add(TESTER, busiest, 1);
        log.info("Demo supervisors added: {} field, {} district, 1 campaign manager, 1 tester",
                deliveriesPerBlock.size(), districts.size());
    }

    private void add(String userId, String areaPath, int level) {
        String email = properties.mailTo().isBlank() ? userId + "@example.invalid" : properties.mailTo();
        db.sql("INSERT INTO assignment (user_id, area_path, level, email) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
                .params(userId, areaPath, level, email).update();
    }

    /** "d1/b1/a1/" gives "d1/b1/". A path with one part is its own block. */
    static String block(String areaPath) {
        return parent(areaPath, s -> s.length - 1);
    }

    /** "d1/b1/a1/" gives "d1/". */
    static String district(String areaPath) {
        return parent(areaPath, s -> 1);
    }

    private static String parent(String areaPath, Function<String[], Integer> keep) {
        String[] parts = areaPath.split("/");
        int k = Math.max(1, Math.min(parts.length, keep.apply(parts)));
        return String.join("/", List.of(parts).subList(0, k)) + "/";
    }
}
