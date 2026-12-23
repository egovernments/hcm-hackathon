package org.egov.fieldwatch.ai;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.Limits;
import org.springframework.stereotype.Component;

/** Simple insights made with plain counting. Used when Claude is off or cannot be reached, and always shown as STANDARD. */
@Component
class StandardAnalysis {

    Reply analyse(Facts facts) {
        List<Reply.Item> items = new ArrayList<>();
        Map<String, String> titles = facts.rules().stream().collect(Collectors.toMap(Facts.RuleFact::rule, Facts.RuleFact::title));
        Map<String, String> innocent = facts.rules().stream().collect(Collectors.toMap(Facts.RuleFact::rule, Facts.RuleFact::innocentReason));

        groups(facts, f -> !finished(f), f -> f.rule() + "|" + f.area()).forEach(g -> items.add(item(Reply.Type.FREQUENT, g,
                "Same flag keeps coming up in one area",
                g.size() + " open flags in this area have the same reason: " + titles.get(g.get(0).rule()) + ".",
                innocent.get(g.get(0).rule()), "Call the team in this area today and ask how the work is recorded.",
                "Let us look together at how the records are entered. A small change now saves time later.", null)));

        groups(facts, f -> !finished(f) && f.worker() != null, Facts.FlagFact::worker).stream()
                .filter(g -> g.stream().map(Facts.FlagFact::rule).distinct().count() > 1)
                .forEach(g -> items.add(item(Reply.Type.COMPLEX_CASE, g, "Several kinds of flags about one worker",
                "These " + g.size() + " open flags come from different checks but are about the same worker. One talk may settle them all.",
                "One event, such as entering records together after the visits, can raise more than one flag.",
                "Review these flags together, not one by one.", "Is there anything that makes recording harder than it should be?", null)));

        groups(facts, f -> f.status().equals("CLOSED") && (f.contactMade() == null || f.contactMade().equals("NONE")), Facts.FlagFact::area)
                .forEach(g -> items.add(item(Reply.Type.WEAK_CLOSURE, g, "Flags closed without contact",
                g.size() + " flags in this area were closed with no call or visit noted. It is worth checking that the cause is solved.",
                "The contact may have happened without being noted.", "Pick one of these flags and confirm the result with the team.",
                "A short note about the call helps the next person.", null)));

        groups(facts, f -> f.supervisor() != null && (f.reviewStartedLate() || f.finishedLate()), Facts.FlagFact::supervisor)
                .forEach(g -> items.add(item(Reply.Type.SUPPORT_NEEDED, g, "A supervisor may need help",
                g.size() + " flags of this supervisor were handled later than planned.",
                "The supervisor may have too many areas, or a poor network.", "Call the supervisor and ask what would help.",
                "What is taking the most time, and what can we take off your list?", g.get(0).supervisor())));

        groups(facts, f -> f.status().equals("DISMISSED") && f.dismissalReason() != null, f -> f.rule() + "|" + f.dismissalReason())
                .forEach(g -> items.add(item(Reply.Type.FALSE_ALARM_PATTERN, g, "Often dismissed for the same reason",
                g.size() + " flags were dismissed for the same reason: " + titles.get(g.get(0).rule()) + ".",
                innocent.get(g.get(0).rule()), "Tell the campaign manager, so the limit can be looked at.",
                "Thank you for checking these. Your reasons help to improve the checks.", null)));
        return new Reply(items);
    }

    /** Groups of at least fieldwatch.limits.ai.standard-min-flags flags, the largest first. */
    private static List<List<Facts.FlagFact>> groups(Facts facts, Predicate<Facts.FlagFact> which, Function<Facts.FlagFact, String> by) {
        return facts.flags().stream().filter(which).collect(Collectors.groupingBy(by, TreeMap::new, Collectors.toList())).values().stream()
                .filter(g -> g.size() >= Limits.current().ai().standardMinFlags()).sorted((a, b) -> b.size() - a.size()).limit(Limits.current().ai().standardMaxPerKind()).toList();
    }

    private static boolean finished(Facts.FlagFact f) {
        return f.status().equals("CLOSED") || f.status().equals("DISMISSED");
    }

    private static Reply.Item item(Reply.Type type, List<Facts.FlagFact> flags, String title, String summary, String cause, String action,
                                   String coaching, String supervisor) {
        return new Reply.Item(type, title, summary, cause, action, coaching, Reply.Confidence.LOW,
                flags.stream().map(Facts.FlagFact::ref).toList(), Optional.ofNullable(supervisor));
    }
}
