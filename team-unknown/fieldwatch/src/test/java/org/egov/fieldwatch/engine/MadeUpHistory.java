package org.egov.fieldwatch.engine;

import java.time.LocalDate;
import java.util.List;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

/**
 * Four earlier MADE-UP days for the local demo, one of them a rest day.
 * On the last one, many workers of block b1 worked very long. Not annotated, so only the demo that names it gets it.
 */
public class MadeUpHistory {
    @Bean
    @Primary
    CampaignHistory madeUpDays(FieldWatchProperties properties) {
        LocalDate day = properties.day();
        return new CampaignHistory(properties, null, null) {
            @Override
            public List<LocalDate> before(int days) {
                return List.of(day.minusDays(1), day.minusDays(2), day.minusDays(3), day.minusDays(4));
            }

            @Override
            public List<Delivery> load(LocalDate date) {
                return date.equals(day.minusDays(2)) ? List.of() : dayBefore(day, date);
            }
        };
    }

    /** The second campaign's first day has something to advise on. */
    public static List<Delivery> dayBefore(LocalDate day, LocalDate date) {
        return MadeUpCampaign.deliveries(date, date.toEpochDay(), date.equals(day.minusDays(1)) && day.getMonthValue() == 2 ? 18 : 0);
    }
}
