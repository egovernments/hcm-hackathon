package org.egov.fieldwatch.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * How our HTML emails look. Set in application.properties under fieldwatch.mail, or with an environment variable: fieldwatch.mail.banner.logo
 * is FIELDWATCH_MAIL_BANNER_LOGO. The layout is in templates/summary-mail.mustache. A part that is empty is left out.
 *
 * @param banner       the bar at the top
 * @param text         the headings and the words on the button
 * @param headingColor of the title, the headings and the links
 * @param buttonColor  of the button
 * @param support      address for help
 * @param signature    who signs
 * @param footer       the bar at the bottom, in the colour of the banner
 */
@ConfigurationProperties("fieldwatch.mail")
public record MailProperties(Banner banner, Text text, String headingColor, String buttonColor, String support, String signature, Footer footer) {

    /**
     * @param title also the first word of the subject
     * @param logo  public https address of a PNG or JPG, because mail apps show no SVG
     * @param alt   shown while the logo is not loaded
     */
    public record Banner(String title, String logo, String alt, String color) {}

    /**
     * @param first heading above what is late or due soon
     * @param note  what a flag means, below the numbers and in the emails about single flags
     */
    public record Text(String morning, String evening, String greeting, String summary, String first, String kinds, String button, String note) {}

    /** @param logo as in the banner, one that can be seen on its colour */
    public record Footer(String logo, String title, String note) {}
}
