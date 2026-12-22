package org.egov.calendar.service.notify;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class EmailComposerTest {

    private static final EmailComposer.CampaignLine POLIO = new EmailComposer.CampaignLine("Polio NID", "WHO",
            LocalDate.of(2027, 2, 3), LocalDate.of(2027, 2, 8));
    private static final EmailComposer.CampaignLine VITA = new EmailComposer.CampaignLine("Vitamin A", "UNICEF",
            LocalDate.of(2027, 2, 4), LocalDate.of(2027, 2, 9));

    private static final List<EmailComposer.OwnCampaign> OWN = List.of(
            new EmailComposer.OwnCampaign(POLIO, "http://x/cal.ics", "http://x/stop"));

    private static EmailComposer.FlagLine flag(String headline, String contact, String mineName) {
        return new EmailComposer.FlagLine(VITA, headline,
                List.of(headline, "60% of your campaign's days overlap", "100% of your areas are shared",
                        "Your campaign type matches theirs"),
                List.of("These two campaigns are in the same area on the same days (5 days: 4 Feb to 8 Feb 2027)."),
                List.of("Kinondoni", "Ilala"), contact, mineName);
    }

    @Test
    void oneFlagNamesBothCampaignsAndTheOwnersOwnPercentages() {
        var t = EmailComposer.ownerFlags(EmailComposer.OwnerReason.STARTED, OWN, "Kinondoni",
                List.of(flag("Strong match (88%)", "vita@unicef.test", null)), 0);
        assertThat(t.subject()).isEqualTo("Strong match (88%): Polio NID and Vitamin A");
        assertThat(t.body()).contains("A campaign in Kinondoni may be worth a conversation.")
                .contains("1. Vitamin A: Strong match (88%)")
                .contains("\u2022 60% of your campaign's days overlap")
                .contains("\u2022 Your campaign type matches theirs")
                .contains("Shared areas: Kinondoni, Ilala")
                .contains("Contact for the other team: UNICEF, vita@unicef.test")
                .contains("Stop emails about Polio NID: http://x/stop");
    }

    @Test
    void severalFlagsAcrossTheOwnersCampaigns_inTheSheetsWords() {
        var own = List.of(new EmailComposer.OwnCampaign(POLIO, "l1", "s1"), new EmailComposer.OwnCampaign(VITA, "l2", "s2"));
        var t = EmailComposer.ownerFlags(EmailComposer.OwnerReason.STARTED, own, "Kinondoni",
                List.of(flag("Strong match (88%)", null, "Polio NID"), flag("Good match (79%)", null, "Vitamin A")), 2);
        assertThat(t.subject()).isEqualTo("4 campaigns in Kinondoni may be worth a conversation");
        assertThat(t.body()).contains("4 campaigns in Kinondoni may be worth a conversation.")
                .contains("1. Vitamin A (with your Polio NID): Strong match (88%)")
                .contains("2. Vitamin A (with your Vitamin A): Good match (79%)")
                .contains("And 2 more nearby. See them in the calendar.")
                .contains("no email given")
                .contains("Stop emails about Polio NID: s1").contains("Stop emails about Vitamin A: s2");
    }

    @Test
    void strongAndReminderSubjects() {
        assertThat(EmailComposer.ownerFlags(EmailComposer.OwnerReason.STRONG, OWN, "Moma", List.of(flag("Strong match (85%)", null, null)), 0)
                .subject()).isEqualTo("Now a strong match (85%): Polio NID and Vitamin A");
        assertThat(EmailComposer.ownerFlags(EmailComposer.OwnerReason.REMINDER, OWN, "Moma", List.of(flag("Good match (79%)", null, null)), 0)
                .subject()).isEqualTo("Reminder: Polio NID and Vitamin A overlap, and one starts soon");
    }

    @Test
    void areaEmailsSayWhyAndHowToStop() {
        var t = EmailComposer.areaFlags("Nigeria / Plateau / Jos North",
                List.of(new EmailComposer.AreaFlagLine("Good match (79%)", POLIO, VITA, List.of("Suggestion"), List.of("Jos North"))),
                0, "http://x/unsub");
        assertThat(t.subject()).isEqualTo("Campaigns overlap in Jos North: Polio NID and Vitamin A");
        assertThat(t.body()).contains("signed up for campaigns in Nigeria / Plateau / Jos North").contains("Unsubscribe: http://x/unsub");
        var n = EmailComposer.newCampaign("Nigeria / Plateau", POLIO, "Polio vaccination", "http://x/c.ics", "http://x/u");
        assertThat(n.subject()).isEqualTo("New campaign in Plateau: Polio NID, 3 Feb to 8 Feb 2027");
        assertThat(n.body()).contains("Campaign type: Polio vaccination");
    }

    @Test
    void confirmationSaysWhatToIgnore() {
        var t = EmailComposer.confirm("Nigeria / Plateau", "http://x/confirm?token=abc", 48);
        assertThat(t.subject()).isEqualTo("Confirm emails about campaigns in Plateau");
        assertThat(t.body()).contains("within 48 hours").contains("ignore this email");
    }

    @Test
    void subjectsHaveNoLineBreaks() {
        var odd = new EmailComposer.CampaignLine("Bad\r\nBcc: x@y.z", null, LocalDate.of(2027, 1, 1), LocalDate.of(2027, 1, 1));
        var t = EmailComposer.newCampaign("Place", odd, null, "l", "u");
        assertThat(t.subject()).doesNotContain("\n").doesNotContain("\r");
    }

    @Test
    void datesAcrossYearsAndSingleDays() {
        assertThat(EmailComposer.dates(LocalDate.of(2026, 12, 30), LocalDate.of(2027, 1, 2))).isEqualTo("30 Dec 2026 to 2 Jan 2027");
        assertThat(EmailComposer.dates(LocalDate.of(2027, 1, 2), LocalDate.of(2027, 1, 2))).isEqualTo("2 Jan 2027");
    }
}
