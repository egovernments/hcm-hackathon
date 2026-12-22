package org.egov.fieldwatch.auth;

import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.HcmDatabase;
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
 * User ids are numbered, so no real area code ever reaches Git or a log. Runs at every start and adds what is missing, so
 * numbers given earlier stay the same. A table with any other user belongs to a real campaign and is left alone.
 * FIELDWATCH_DEMO_LEVELS can name the boundary levels instead, for a state whose hierarchy is different.
 */
@Component
public class DemoSupervisors {
    static final String TESTER = "tester";
    private static final Pattern DEMO_USER = Pattern.compile("fs-\\d+|ds-\\d+|cm|" + TESTER);
    private static final Logger log = LoggerFactory.getLogger(DemoSupervisors.class);

    private final DemoProperties properties;
    private final JdbcClient db;
    // How many parts of an area path make a block and a district. 0 means the default: parent of the last part, first part.
    private final int blockParts;
    private final int districtParts;

    DemoSupervisors(DemoProperties properties, FieldWatchProperties fieldwatch, JdbcClient db) {
        this.properties = properties;
        this.db = db;
        List<String> levels = properties.levels().stream().map(String::trim).filter(l -> !l.isEmpty()).toList();
        if (levels.isEmpty()) {
            blockParts = 0;
            districtParts = 0;
            return;
        }
        List<String> area = fieldwatch.areaLevels();
        if (levels.size() != 2 || !area.containsAll(levels) || area.indexOf(levels.get(1)) >= area.indexOf(levels.get(0))) {
            throw new IllegalStateException("FIELDWATCH_DEMO_LEVELS must name two of FIELDWATCH_AREA_LEVELS, the field level first "
                    + "and a wider district level second, such as four,three.");
        }
        blockParts = area.indexOf(levels.get(0)) + 1;
        districtParts = area.indexOf(levels.get(1)) + 1;
    }

    /**
     * @param deliveryAreas the area path of every delivery in the day, repeats included
     * @param campaignAreas every area of the campaign. A coverage flag is about an area nobody visited, so it is not in the first list
     */
    @Transactional
    public void seed(List<String> deliveryAreas, Collection<String> campaignAreas) {
        if (!properties.enabled() || deliveryAreas.isEmpty()) return;
        List<Row> rows = db.sql("SELECT user_id, area_path FROM assignment")
                .query((rs, n) -> new Row(rs.getString(1), rs.getString(2))).list();
        if (rows.stream().anyMatch(r -> !DEMO_USER.matcher(r.userId()).matches())) return;

        Map<String, Long> deliveriesPerBlock = deliveryAreas.stream()
                .collect(Collectors.groupingBy(this::block, TreeMap::new, Collectors.counting()));
        TreeSet<String> blocks = new TreeSet<>(deliveriesPerBlock.keySet());
        campaignAreas.stream().filter(HcmDatabase::isWholePath).map(this::block).forEach(blocks::add);
        TreeSet<String> districts = blocks.stream().map(this::district).collect(Collectors.toCollection(TreeSet::new));

        int field = addMissing("fs-%03d", blocks, 1, rows);
        int district = addMissing("ds-%02d", districts, 2, rows);
        for (String area : districts) add("cm", area, 3);
        if (rows.stream().noneMatch(r -> r.userId().equals(TESTER))) {
            String busiest = deliveriesPerBlock.entrySet().stream()
                    .max(Map.Entry.<String, Long>comparingByValue().thenComparing(Map.Entry.comparingByKey(Comparator.reverseOrder())))
                    .map(Map.Entry::getKey).orElseThrow();
            add(TESTER, busiest, 1);
        }
        if (field + district > 0) log.info("Demo supervisors added: {} field, {} district", field, district);
    }

    private record Row(String userId, String areaPath) {}

    /** Gives the areas nobody has yet the next free numbers. */
    private int addMissing(String format, Set<String> areas, int level, List<Row> rows) {
        List<Row> same = rows.stream().filter(r -> r.userId().startsWith(format.substring(0, 3))).toList();
        Set<String> taken = same.stream().map(Row::areaPath).collect(Collectors.toSet());
        int last = same.stream().mapToInt(r -> Integer.parseInt(r.userId().substring(3))).max().orElse(0), added = 0;
        for (String area : areas) {
            if (!taken.contains(area)) add(format.formatted(last + ++added), area, level);
        }
        return added;
    }

    private void add(String userId, String areaPath, int level) {
        String email = properties.mailTo().isBlank() ? userId + "@example.invalid" : properties.mailTo();
        db.sql("INSERT INTO assignment (user_id, area_path, level, email) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
                .params(userId, areaPath, level, email).update();
    }

    /** "d1/b1/a1/" gives "d1/b1/" by default. A path with one part is its own block. */
    String block(String areaPath) {
        return parent(areaPath, s -> blockParts > 0 ? blockParts : s.length - 1);
    }

    /** "d1/b1/a1/" gives "d1/" by default. */
    String district(String areaPath) {
        return parent(areaPath, s -> districtParts > 0 ? districtParts : 1);
    }

    private static String parent(String areaPath, Function<String[], Integer> keep) {
        // Keeps empty parts, so a missing level does not give a supervisor a wider area.
        String[] parts = areaPath.substring(0, areaPath.length() - 1).split("/", -1);
        int k = Math.max(1, Math.min(parts.length, keep.apply(parts)));
        return String.join("/", List.of(parts).subList(0, k)) + "/";
    }
}
