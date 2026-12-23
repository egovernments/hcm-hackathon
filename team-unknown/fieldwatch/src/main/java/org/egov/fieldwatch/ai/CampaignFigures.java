package org.egov.fieldwatch.ai;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.AskedDays.Period;
import org.egov.fieldwatch.ai.Asker.Answer;
import org.egov.fieldwatch.ai.Asker.GroupRow;
import org.egov.fieldwatch.ai.Asker.Search;
import org.egov.fieldwatch.ai.FigureFile.Figure;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.Severity;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.Sort;
import org.egov.fieldwatch.ai.QuestionModel.State;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.Limits;
import org.springframework.stereotype.Component;

/** Answers questions about the campaign itself, such as how many visits were recorded or refused, where and when. The AI never sees a number. */
@Component
@RequiredArgsConstructor
class CampaignFigures {
    private static final Set<Show> LISTS = Set.of(Show.DAYS, Show.AREAS, Show.SUBAREAS, Show.WORKERS);
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);

    private final Figures figures;
    private final FigureCounts counts;

    /** Whether there is a number to show, so that a ready-made question about it can be offered. */
    boolean has(String code, Viewer viewer) {
        Optional<String> campaign = counts.campaign(false);
        return campaign.isPresent() && counts.newestDay(campaign.get(), viewer).isPresent()
                && figures.find(code).flatMap(f -> counts.read(f, campaign.get(), Period.ALWAYS)).isPresent();
    }

    static Answer notCounted(QuestionMask.Masked masked) {
        return said(masked, "I have no numbers for that.");
    }

    /** @param c with the code of a figure */
    Answer answer(Choice c, QuestionMask.Masked masked, Viewer viewer) {
        Optional<Figure> figure = figures.find(c.figure());
        if (figure.isEmpty()) return notCounted(masked);
        Optional<String> campaign = counts.campaign(c.lastCampaign());
        Optional<LocalDate> newest = campaign.flatMap(id -> counts.newestDay(id, viewer));
        if (newest.isEmpty()) return said(masked, "I have no numbers of " + (c.lastCampaign() ? "the last" : "this") + " campaign in your areas.");
        boolean total = c.show() == Show.TOTAL || c.show() == Show.FLAGS;
        boolean byWorker = c.show() == Show.WORKERS || !masked.workers().isEmpty();
        if (!total && !LISTS.contains(c.show()) || byWorker && figure.get().byWorker() == null) return said(masked, "I know that number only by area and day.");
        Limits.Ai limits = Limits.current().ai();
        int rows = c.limit() < 1 ? limits.askRows() : Math.min(c.limit(), limits.askMaxRows());
        Search search = new Search(total ? Show.TOTAL : c.show(), List.of(), State.ANY, Severity.ANY, false, false, Asker.period(c, masked, newest.get()), rows,
                c.sort() == null ? Sort.USUAL : c.sort(), masked.workers(), List.of(), masked.areas());
        return byWorker ? workers(figures.find(figure.get().byWorker()).orElseThrow(), search, c, masked, viewer)
                : areasAndDays(figure.get(), search, c, masked, campaign.get(), viewer);
    }

    private Answer areasAndDays(Figure figure, Search search, Choice c, QuestionMask.Masked masked, String campaign, Viewer viewer) {
        Optional<Period> read = counts.read(figure, campaign, search.period());
        if (read.isEmpty()) return said(masked, "I have no numbers for that" + when(search.period()) + ".");
        String when = (c.lastCampaign() ? " in the last campaign" : "") + when(read.get());
        long all = counts.total(figure, search, campaign, viewer);
        if (all == 0) return said(masked, "No " + figure.many() + when + ".");
        if (search.show() != Show.TOTAL) return listed(figure, masked, search, c, counts.groups(figure, search, campaign, viewer), when);
        String including = figure.including().entrySet().stream().map(i -> ", " + number(i.getKey(), search, campaign, viewer) + " " + i.getValue()).collect(Collectors.joining());
        return answer(figure, masked, search, c, figure.count(all) + when + including + ".", 1, 0, List.of());
    }

    private String number(String code, Search search, String campaign, Viewer viewer) {
        return String.format(Locale.ENGLISH, "%,d", counts.total(figures.find(code).orElseThrow(), search, campaign, viewer));
    }

    /** Only the loaded day is known by worker, so the answer always names that day. */
    private Answer workers(Figure figure, Search search, Choice c, QuestionMask.Masked masked, Viewer viewer) {
        LocalDate loaded = counts.loadedDay();
        Period period = search.period();
        boolean covered = loaded != null && !c.lastCampaign() && (period.from() == null || !loaded.isBefore(period.from()))
                && (period.to() == null || !loaded.isAfter(period.to()));
        if (!covered) {
            return said(masked, loaded == null ? "I do not have the numbers of single workers now." : "I have the numbers of single workers only for " + DATE.format(loaded) + ".");
        }
        FigureCounts.Rows found = counts.workers(search, viewer);
        String when = when(new Period(loaded, loaded));
        if (found.total() == 0) return said(masked, "No " + figure.many() + when + ".");
        if (search.show() != Show.TOTAL) return listed(figure, masked, search, c, found, when);
        return answer(figure, masked, search, c, figure.count(found.rows().stream().mapToLong(GroupRow::flags).sum()) + when + ".", 1, 0, List.of());
    }

    private static Answer listed(Figure figure, QuestionMask.Masked masked, Search search, Choice c, FigureCounts.Rows found, String when) {
        List<GroupRow> rows = found.rows();
        String what = Asker.count(found.total(), search.show().noun) + " with " + figure.many() + when + ".";
        if (c.countOnly()) return answer(figure, masked, search, c, what, found.total(), 0, List.of());
        if (c.limit() == 1) {
            GroupRow first = rows.get(0);
            String name = search.show() == Show.DAYS ? DATE.format(LocalDate.parse(first.name())) : first.name();
            return answer(figure, masked, search, c, name + ", with " + figure.count(first.flags()) + ".", found.total(), 0, List.of());
        }
        int first = c.limit() > 1 || search.show() == Show.DAYS ? search.limit() : Limits.current().ai().askFirstRows();
        return answer(figure, masked, search, c, what, found.total(), first, rows);
    }

    private static Answer answer(Figure figure, QuestionMask.Masked masked, Search search, Choice c, String text, long total, int first, List<GroupRow> rows) {
        List<String> understood = new ArrayList<>(List.of(figure.heading() + (c.lastCampaign() ? ", last campaign" : ", this campaign"), figure.meaning()));
        if (search.show().by != null) understood.add(search.show().by);
        search.workers().forEach(w -> understood.add("Worker " + w));
        search.areas().forEach(a -> understood.add("Area " + a));
        return new Answer(masked.text(), masked.hidden(), search.show(), figure.heading(), understood, text, total, first, List.of(), rows, List.of());
    }

    private static Answer said(QuestionMask.Masked masked, String text) {
        return new Answer(masked.text(), masked.hidden(), Show.TOTAL, null, List.of(), text, 0, 0, List.of(), List.of(), List.of());
    }

    private static String when(Period p) {
        if (p.from() == null || p.to() == null || p.from().equals(LocalDate.EPOCH)) return "";
        return p.from().equals(p.to()) ? " on " + DATE.format(p.to()) : " from " + DATE.format(p.from()) + " to " + DATE.format(p.to());
    }
}
