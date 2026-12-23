package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.Set;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.store.FindingStore;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * MADE-UP campaign days for tests and the local demo. Nothing here comes from a real campaign. 100 workers, of whom
 * 1 to 9 enter records in a burst (R-RATE-01), 11 and 12 have records at perfectly even intervals, and 21 to 23 a very long day.
 */
public final class MadeUpCampaign {
    public static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final Set<String> FROM_DELIVERIES = Set.of("worker_deliveries", "worker_day");

    private MadeUpCampaign() {}

    public static List<Delivery> deliveries(LocalDate day, long seed) {
        return deliveries(day, seed, 0);
    }

    /** Also gives this many workers of block b1 a very long day, for something to advise on. */
    public static List<Delivery> deliveries(LocalDate day, long seed, int moreLongDays) {
        Random random = new Random(seed);
        List<Delivery> all = new ArrayList<>();
        Instant eight = day.atTime(8, 0).atZone(ZONE).toInstant();
        for (int w = 1; w <= 100; w++) {
            String area = "d1/b" + (1 + w % 2) + "/a" + (1 + w % 4) + "/";
            if (w == 11 || w == 12) {
                for (int i = 0; i < 48; i++) add(all, w, area, eight.plusSeconds(600L * i));
                continue;
            }
            boolean longDay = w >= 21 && w <= 23 || w % 2 == 0 && w > 30 && w <= 30 + 2 * moreLongDays;
            long at = longDay ? -9_000 : random.nextInt(1_800); // a long day starts at 05:30
            int visits = 38 + random.nextInt(15);
            for (int i = 0; i < visits; i++) {
                add(all, w, area, eight.plusSeconds(at));
                at += longDay ? 1_000 + random.nextInt(130) : 420 + random.nextInt(360);
            }
            if (w <= 9) {
                int burst = w <= 6 ? 20 + w : 40 + w; // 21 to 26, and 47 to 49
                for (int i = 0; i < burst; i++) add(all, w, area, eight.plusSeconds(30_000 + i * 11L + random.nextInt(5)));
            }
        }
        return all;
    }

    private static void add(List<Delivery> all, int worker, String area, Instant at) {
        all.add(new Delivery("W-made-up-" + worker, area, at, at.plusSeconds(60)));
    }

    /** Loads the day and raises flags with the rules that need nothing but deliveries. Returns them. */
    public static List<Finding> run(ApplicationContext app, LocalDate date, String campaign, long seed) {
        return run(app, date, campaign, deliveries(date, seed));
    }

    public static List<Finding> run(ApplicationContext app, LocalDate date, String campaign, List<Delivery> deliveries) {
        CampaignDay day = app.getBean(CampaignDay.class);
        RuleBook book = app.getBean(RuleBook.class);
        day.load(deliveries, null);
        List<Finding> found = new ArrayList<>();
        for (Rule rule : book.enabled()) {
            if (FROM_DELIVERIES.contains(rule.signal())) found.addAll(book.run(rule, new RunContext(day.arrivedBy(day.now()), campaign, day.now(), date, ZONE)));
        }
        found.forEach(f -> app.getBean(FindingStore.class).save(f, day.now()));
        return found;
    }

    /** Supervisors found the small bursts to be false alarms and confirmed the big ones. */
    public static void decide(JdbcClient db, String campaign) {
        db.sql("""
                INSERT INTO flag_event (flag_id, actor, action, from_status, to_status, reason_code, at)
                SELECT id, 's1', 'DISMISS', 'IN_REVIEW', 'DISMISSED', 'BULK_ENTRY', detected_at FROM flag
                WHERE campaign = ? AND rule_id = 'R-RATE-01' AND measured < 40""").param(campaign).update();
        db.sql("UPDATE flag SET status = CASE WHEN measured < 40 THEN 'DISMISSED' ELSE 'CLOSED' END WHERE campaign = ? AND rule_id = 'R-RATE-01'")
                .param(campaign).update();
    }
}
