package org.egov.fieldwatch.ai;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.AskedDays.Period;
import org.egov.fieldwatch.ai.Asker.Answer;
import org.egov.fieldwatch.ai.Asker.GroupRow;
import org.egov.fieldwatch.ai.Asker.Search;
import org.egov.fieldwatch.ai.QuestionModel.About;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.Severity;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.Sort;
import org.egov.fieldwatch.ai.QuestionModel.State;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.Limits;
import org.springframework.stereotype.Component;

/** Answers questions about the campaign itself: how many visits were recorded, where, when and by how many workers. The AI never sees a number. */
@Component
@RequiredArgsConstructor
class CampaignFigures {
    private static final Set<Show> LISTS = Set.of(Show.DAYS, Show.AREAS, Show.SUBAREAS, Show.WORKERS);
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);

    /** What a visit count does not say. A small model takes the count for these too, and that number would mislead. */
    private static final Pattern NOT_COUNTED = Pattern.compile("(?i)\\b(refus|absent|not at home|not home|famil|household|house\\b|houses\\b|sick|side effect|referr"
            + "|stock|tablet|dose|target|coverage|percent|population|missed|left out)|%");

    private final VisitCounts counts;

    boolean hasVisits(Viewer viewer) {
        return counts.campaign(false).flatMap(c -> counts.newestDay(c, viewer)).isPresent();
    }

    static boolean isNotCounted(String question) {
        return NOT_COUNTED.matcher(question).find();
    }

    static Answer notCounted(QuestionMask.Masked masked) {
        return said(masked, "I have no numbers for that. I only know how many visits were recorded where a child was given medicine.");
    }

    Answer answer(Choice c, QuestionMask.Masked masked, Viewer viewer) {
        int asked = c.limit();
        Optional<String> campaign = counts.campaign(c.lastCampaign());
        Optional<LocalDate> newest = campaign.flatMap(id -> counts.newestDay(id, viewer));
        String which = c.lastCampaign() ? "the last campaign" : "this campaign";
        if (newest.isEmpty()) return said(masked, "I have no visit records of " + which + " in your areas.");
        boolean total = c.show() == Show.TOTAL || c.show() == Show.FLAGS;
        if (!total && !LISTS.contains(c.show())) return said(masked, "I know the visits only by area, day and worker.");
        Show show = total ? Show.TOTAL : c.show();
        Limits.Ai limits = Limits.current().ai();
        int rows = asked < 1 ? limits.askRows() : Math.min(asked, limits.askMaxRows());
        Search search = new Search(show, List.of(), State.ANY, Severity.ANY, false, false, Asker.period(c, masked, newest.get()), rows,
                c.sort() == null ? Sort.USUAL : c.sort(), masked.workers(), List.of(), masked.areas());
        if (show == Show.WORKERS || !masked.workers().isEmpty()) return workers(c, search, masked, asked, viewer);
        VisitCounts.Totals all = counts.totals(search, campaign.get(), viewer);
        String when = when(all.from(), all.to()), last = c.lastCampaign() ? " in the last campaign" : "";
        if (all.visits() == 0) return said(masked, "No visits recorded" + last + when(search.period().from(), search.period().to()) + ".");
        String text = Asker.count(all.visits(), "visit") + " recorded" + last;
        if (show == Show.TOTAL) {
            String where = c.countOnly() ? "" : " in " + Asker.count(all.areas(), "area");
            return answer(masked, show, search, c, text + where + when + ".", 1, 0, List.of());
        }
        VisitCounts.Rows found = counts.groups(search, campaign.get(), viewer);
        return listed(masked, search, c, found, asked, last + when);
    }

    /** Only the loaded day is known by worker, so the answer always names that day. */
    private Answer workers(Choice c, Search search, QuestionMask.Masked masked, int asked, Viewer viewer) {
        LocalDate loaded = counts.loadedDay();
        Period period = search.period();
        boolean covered = loaded != null && !c.lastCampaign() && (period.from() == null || !loaded.isBefore(period.from()))
                && (period.to() == null || !loaded.isAfter(period.to()));
        if (!covered) {
            return said(masked, loaded == null ? "I do not have the visits of single workers now." : "I have the visits of single workers only for " + DATE.format(loaded) + ".");
        }
        VisitCounts.Rows found = counts.workers(search, viewer);
        String when = when(loaded, loaded);
        if (found.total() == 0) return said(masked, "No visits recorded" + when + ".");
        if (search.show() == Show.TOTAL) {
            long visits = found.rows().stream().mapToLong(GroupRow::flags).sum();
            return answer(masked, search.show(), search, c, Asker.count(visits, "visit") + " recorded" + when + ".", 1, 0, List.of());
        }
        return listed(masked, search, c, found, asked, when);
    }

    private static Answer listed(QuestionMask.Masked masked, Search search, Choice c, VisitCounts.Rows found, int asked, String when) {
        List<GroupRow> rows = found.rows();
        String what = Asker.count(found.total(), search.show().noun) + " with visits" + when + ".";
        if (c.countOnly()) return answer(masked, search.show(), search, c, what, found.total(), 0, List.of());
        if (asked == 1) {
            GroupRow first = rows.get(0);
            String name = search.show() == Show.DAYS ? DATE.format(LocalDate.parse(first.name())) : first.name();
            return answer(masked, search.show(), search, c, name + ", with " + Asker.count(first.flags(), "visit") + ".", found.total(), 0, List.of());
        }
        int first = asked > 1 || search.show() == Show.DAYS ? search.limit() : Limits.current().ai().askFirstRows();
        return answer(masked, search.show(), search, c, what, found.total(), first, rows);
    }

    private static Answer answer(QuestionMask.Masked masked, Show show, Search search, Choice c, String text, long total, int first, List<GroupRow> rows) {
        String which = c.lastCampaign() ? "Visits in the last campaign" : "Visits in this campaign";
        List<String> understood = new ArrayList<>(List.of(which, "One visit is one child who was given medicine"));
        if (show.by != null) understood.add(show.by);
        search.workers().forEach(w -> understood.add("Worker " + w));
        search.areas().forEach(a -> understood.add("Area " + a));
        return new Answer(masked.text(), masked.hidden(), show, About.VISITS, understood, text, total, first, List.of(), rows, List.of());
    }

    private static Answer said(QuestionMask.Masked masked, String text) {
        return new Answer(masked.text(), masked.hidden(), Show.TOTAL, About.VISITS, List.of(), text, 0, 0, List.of(), List.of(), List.of());
    }

    private static String when(LocalDate from, LocalDate to) {
        if (from == null || to == null || from.equals(LocalDate.EPOCH)) return "";
        return from.equals(to) ? " on " + DATE.format(to) : ", " + DATE.format(from) + " to " + DATE.format(to);
    }
}
