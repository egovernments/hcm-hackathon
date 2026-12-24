package org.egov.calendar.service.notify;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;

/**
 * The words of every email, in plain text. No I/O, so each text can be tested on its own. Emails never show
 * anyone's address except the other team's contact in a flag email (overlap rules, step 10), and the sender's in a
 * message they agreed to send with it.
 */
public final class EmailComposer {

    private static final DateTimeFormatter DAY_MONTH = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH);
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);
    static final String SIGNATURE = "Shared Health Campaign Calendar";

    private EmailComposer() {
    }

    /** A subject and body. */
    public record Text(String subject, String body) {
    }

    /** One campaign as an email shows it. */
    public record CampaignLine(String name, String organisation, LocalDate first, LocalDate last) {

        public String describe() {
            return name + (organisation == null ? "" : " (" + organisation + ")") + ", " + dates(first, last);
        }
    }

    /**
     * One flag as its owner sees it.
     *
     * @param myMessage    the owner's own lines: "Strong match (91%)", "83% of your campaign's days overlap", ...
     * @param otherContact the other team's email, or null when they gave none
     * @param mineName     which of the owner's campaigns it is about, when the owner has several in the email
     */
    public record FlagLine(CampaignLine other, String headline, List<String> myMessage, List<String> suggestion,
                           List<String> sharedAreas, String otherContact, String mineName) {
    }

    /** One of the owner's own campaigns in the email: with its calendar link and its "stop emails" link. */
    public record OwnCampaign(CampaignLine campaign, String calendarLink, String stopLink) {
    }

    /** One flag as someone signed up for an area sees it. */
    public record AreaFlagLine(String headline, CampaignLine a, CampaignLine b, List<String> suggestion,
                               List<String> sharedAreas) {
    }

    public enum OwnerReason { STARTED, STRONG, REMINDER }

    /**
     * The one email to an owner about their flags, across all their campaigns: up to 3, strongest first (sheet,
     * Score parts 7: "2 campaigns in Kinondoni may be worth a conversation.").
     *
     * @param area the first flag's shared area, for the opening line
     * @param more flags not listed because of the limit
     */
    public static Text ownerFlags(OwnerReason reason, List<OwnCampaign> own, String area, List<FlagLine> flags, int more) {
        FlagLine first = flags.get(0);
        int total = flags.size() + more;
        CampaignLine mine = own.get(0).campaign();
        String mineName = first.mineName() != null ? first.mineName() : mine.name();
        String subject = switch (reason) {
            case STARTED -> total == 1
                    ? first.headline() + ": " + mineName + " and " + first.other().name()
                    : total + " campaigns in " + area + " may be worth a conversation";
            case STRONG -> "Now a " + lower(first.headline()) + ": " + mineName + " and " + first.other().name();
            case REMINDER -> total == 1
                    ? "Reminder: " + mineName + " and " + first.other().name() + " overlap, and one starts soon"
                    : "Reminder: " + total + " campaigns in " + area + " still overlap with yours";
        };
        StringBuilder b = new StringBuilder("Hello,\n\n");
        switch (reason) {
            case STARTED -> b.append(total == 1 ? "A campaign in " + area + " may be worth a conversation."
                    : total + " campaigns in " + area + " may be worth a conversation.").append('\n');
            case STRONG -> b.append("The overlap with ").append(first.other().name()).append(" is now a strong match.\n");
            case REMINDER -> b.append("A reminder: ").append(total == 1 ? "a campaign in " + area + " still overlaps"
                    : total + " campaigns in " + area + " still overlap").append(" with yours, and the earlier one starts soon.\n");
        }
        int n = 1;
        for (FlagLine f : flags) {
            b.append('\n').append(n++).append(". ").append(f.other().name());
            if (f.mineName() != null) {
                b.append(" (with your ").append(f.mineName()).append(')');
            }
            b.append(": ").append(f.headline()).append('\n');
            f.myMessage().stream().skip(1).forEach(l -> b.append("   \u2022 ").append(l).append('\n'));
            b.append("   ").append(f.other().describe()).append('\n');
            if (!f.sharedAreas().isEmpty()) {
                b.append("   Shared areas: ").append(String.join(", ", f.sharedAreas())).append('\n');
            }
            if (!f.suggestion().isEmpty()) {
                b.append("   Suggestion:\n");
                f.suggestion().forEach(l -> b.append("   ").append(l).append('\n'));
            }
            b.append("   Contact for the other team: ").append(f.otherContact() != null
                    ? (f.other().organisation() != null ? f.other().organisation() + ", " : "") + f.otherContact()
                    : (f.other().organisation() != null ? f.other().organisation() : "the other team")
                      + " (no email given; see the campaign in the calendar)").append('\n');
        }
        if (more > 0) {
            b.append("\nAnd ").append(more).append(" more nearby. See them in the calendar.\n");
        }
        b.append("\nThe calendar file with these campaigns is attached.\n");
        for (OwnCampaign o : own) {
            b.append(o.campaign().name()).append(" in your calendar app: ").append(o.calendarLink()).append('\n');
        }
        b.append("\n--\n").append(SIGNATURE).append(". You get this email because this address is the owner contact for ")
                .append(String.join(", ", own.stream().map(o -> o.campaign().name()).toList())).append(".\n");
        for (OwnCampaign o : own) {
            b.append("Stop emails about ").append(o.campaign().name()).append(": ").append(o.stopLink()).append('\n');
        }
        return new Text(clip(subject), b.toString());
    }

    /** Flags in a place someone signed up for. */
    public static Text areaFlags(String placeName, List<AreaFlagLine> flags, int more, String unsubscribeLink) {
        int total = flags.size() + more;
        AreaFlagLine first = flags.get(0);
        String subject = total == 1
                ? "Campaigns overlap in " + lastPart(placeName) + ": " + first.a().name() + " and " + first.b().name()
                : total + " campaign overlaps in " + lastPart(placeName);
        StringBuilder b = new StringBuilder("Hello,\n\n");
        b.append(total == 1 ? "Two campaigns overlap" : total + " pairs of campaigns overlap").append(" in ")
                .append(placeName).append(".\n");
        int n = 1;
        for (AreaFlagLine f : flags) {
            b.append('\n');
            if (flags.size() > 1) {
                b.append(n++).append(". ");
            }
            b.append(f.headline()).append('\n');
            b.append("   ").append(f.a().describe()).append('\n');
            b.append("   ").append(f.b().describe()).append('\n');
            if (!f.sharedAreas().isEmpty()) {
                b.append("   Shared areas: ").append(String.join(", ", f.sharedAreas())).append('\n');
            }
            if (!f.suggestion().isEmpty()) {
                b.append("   Suggestion to the owners:\n");
                f.suggestion().forEach(l -> b.append("   ").append(l).append('\n'));
            }
        }
        if (more > 0) {
            b.append("\nAnd ").append(more).append(" more. See them all in the calendar.\n");
        }
        b.append("\nThe calendar file with these campaigns is attached.\n");
        b.append(footer(placeName, unsubscribeLink));
        return new Text(clip(subject), b.toString());
    }

    /** A campaign coming to a place someone signed up for. */
    public static Text newCampaign(String placeName, CampaignLine c, String campaignType, String calendarLink,
                                   String unsubscribeLink) {
        String subject = "New campaign in " + lastPart(placeName) + ": " + c.name() + ", " + dates(c.first(), c.last());
        StringBuilder b = new StringBuilder("Hello,\n\nA campaign is coming to ").append(placeName).append(":\n\n");
        b.append("   ").append(c.describe()).append('\n');
        if (campaignType != null && !campaignType.isBlank()) {
            b.append("   Campaign type: ").append(campaignType).append('\n');
        }
        b.append("\nThe calendar file is attached. Add it to your calendar app: ").append(calendarLink).append('\n');
        b.append(footer(placeName, unsubscribeLink));
        return new Text(clip(subject), b.toString());
    }

    /** Who wrote a message; they agreed to share all of it. */
    public record Sender(String name, String organisation, String email) {
    }

    /**
     * A partner's message to the owner of a campaign that overlaps with theirs.
     *
     * @param matchLines the owner's own lines: "Strong match (91%)", "83% of your campaign's days overlap", ...
     * @param note       the partner's own words, or empty
     */
    public static Text partnerMessage(Sender from, CampaignLine theirs, String theirType, CampaignLine mine, List<String> matchLines,
                                      List<String> sharedAreas, String note, String stopLink) {
        boolean hasOrganisation = from.organisation() != null && !from.organisation().isBlank();
        boolean hasName = from.name() != null && !from.name().isBlank();
        String who = hasOrganisation ? from.organisation() : hasName ? from.name() : from.email();
        String person = (hasName ? from.name() : from.email()) + (hasOrganisation ? " from " + from.organisation() : "");
        StringBuilder b = new StringBuilder("Hello,\n\n").append(person)
                .append(" is planning a campaign that overlaps with yours, ").append(mine.name())
                .append(" (").append(dates(mine.first(), mine.last())).append("), and sent you this message.\n");
        if (!note.isEmpty()) {
            b.append("\nTheir message:\n");
            note.lines().forEach(l -> b.append("> ").append(l).append('\n'));
        }
        b.append("\nTheir campaign:\n   ").append(theirs.describe()).append('\n');
        if (theirType != null && !theirType.isBlank()) {
            b.append("   Campaign type: ").append(theirType).append('\n');
        }
        if (!sharedAreas.isEmpty()) {
            b.append("   Shared areas: ").append(String.join(", ", sharedAreas)).append('\n');
        }
        if (!matchLines.isEmpty()) {
            b.append('\n').append(matchLines.get(0)).append('\n');
            matchLines.stream().skip(1).forEach(l -> b.append("   \u2022 ").append(l).append('\n'));
        }
        b.append("\nTo answer, reply to this email or write to ").append(from.email())
                .append(". They cannot see your email address unless you answer.\n");
        b.append("\n--\n").append(SIGNATURE).append(". You get this email because this address is the owner contact for ")
                .append(mine.name()).append(".\nStop emails about ").append(mine.name()).append(": ").append(stopLink).append('\n');
        return new Text(clip("Message from " + who + " about " + mine.name()), b.toString());
    }

    /** The link to confirm a sign-up. */
    public static Text confirm(String placeName, String confirmLink, int hours) {
        String subject = "Confirm emails about campaigns in " + lastPart(placeName);
        String body = "Hello,\n\nSomeone (we hope you) asked for emails about health campaigns in " + placeName
                + ": new campaigns there, and campaigns that overlap.\n\nTo confirm, open this link within " + hours
                + " hours:\n" + confirmLink + "\n\nIf you did not ask for this, ignore this email: nothing will be sent.\n"
                + "\n--\n" + SIGNATURE + "\n";
        return new Text(clip(subject), body);
    }

    private static String footer(String placeName, String unsubscribeLink) {
        return "\n--\n" + SIGNATURE + ". You get this email because you signed up for campaigns in " + placeName
                + ".\nUnsubscribe: " + unsubscribeLink + "\n";
    }

    /** "3 Feb to 8 Feb 2027", or "3 Feb 2027" for one day. */
    public static String dates(LocalDate first, LocalDate last) {
        if (first.equals(last)) {
            return DATE.format(first);
        }
        return (first.getYear() == last.getYear() ? DAY_MONTH.format(first) : DATE.format(first)) + " to " + DATE.format(last);
    }

    /** "Nigeria / Plateau / Jos North" becomes "Jos North". */
    public static String lastPart(String placeName) {
        int i = placeName.lastIndexOf(" / ");
        return i < 0 ? placeName : placeName.substring(i + 3);
    }

    private static String lower(String headline) {
        return headline.isEmpty() ? headline : Character.toLowerCase(headline.charAt(0)) + headline.substring(1);
    }

    private static String clip(String subject) {
        String s = subject.replaceAll("[\\r\\n]+", " ");
        return s.length() > 200 ? s.substring(0, 197) + "..." : s;
    }
}
