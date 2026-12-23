package org.egov.fieldwatch.checks;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;

/** The campaign day a rule runs on. arrived holds only what the server had received by now. */
public record RunContext(List<Delivery> arrived, String campaign, Instant now, LocalDate day, ZoneId zone) {}
