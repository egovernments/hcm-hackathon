package org.egov.calendar.domain;

import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.web.models.ClashType;
import org.springframework.http.HttpStatus;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Which decision is allowed when, and what the clash becomes after it.
 *
 * <pre>
 *  OPEN ----------- MARK_CLASH ------------> CONFIRMED_CLASH
 *  OPEN or CONFIRMED_CLASH -- PROPOSE_COMBINE --> COMBINE_PROPOSED   (combinable pairs only, not SAME_INTERVENTION)
 *  COMBINE_PROPOSED -- ACCEPT_COMBINE (other owner) --> COMBINED
 *  COMBINE_PROPOSED -- DECLINE_COMBINE (either owner) --> OPEN
 *  COMBINED -------- MARK_CLASH ------------> CONFIRMED_CLASH   (an owner backs out)
 *  RESOLVED: no decisions; the system closed it because the campaigns no longer meet.
 * </pre>
 */
public final class ClashDecisionRules {

    private ClashDecisionRules() {
    }

    /** The clash after a decision. */
    public record Outcome(ClashStatus status, UUID proposedByCampaignId) {
    }

    public static Outcome apply(ClashType type, ClashStatus status, UUID proposedBy,
                                ClashDecision decision, UUID actingCampaignId) {
        if (status == ClashStatus.RESOLVED) {
            throw conflict(ErrorCodes.CLASH_RESOLVED,
                    "This clash is closed because the two campaigns no longer meet. Nothing to decide.");
        }
        return switch (decision) {
            case MARK_CLASH -> {
                if (status == ClashStatus.CONFIRMED_CLASH) {
                    throw conflict(ErrorCodes.DECISION_NOT_ALLOWED, "This clash is already marked as a clash.");
                }
                if (status == ClashStatus.COMBINE_PROPOSED) {
                    throw conflict(ErrorCodes.DECISION_NOT_ALLOWED,
                            "A combine suggestion is waiting. Accept or decline it first.");
                }
                yield new Outcome(ClashStatus.CONFIRMED_CLASH, null);
            }
            case PROPOSE_COMBINE -> {
                if (!combinable(type)) {
                    throw conflict(ErrorCodes.NOT_COMBINABLE, type == ClashType.SAME_INTERVENTION
                            ? "Both campaigns deliver the same intervention, so they are not combined. You may like to "
                              + "agree with the other team how to work together, or move the dates."
                            : "These two campaign types are not on the list of types that can be run together.");
                }
                if (status == ClashStatus.COMBINE_PROPOSED) {
                    throw conflict(ErrorCodes.DECISION_NOT_ALLOWED, "A combine suggestion is already waiting.");
                }
                if (status == ClashStatus.COMBINED) {
                    throw conflict(ErrorCodes.DECISION_NOT_ALLOWED, "These two campaigns are already combined.");
                }
                yield new Outcome(ClashStatus.COMBINE_PROPOSED, actingCampaignId);
            }
            case ACCEPT_COMBINE -> {
                requireProposed(status);
                if (actingCampaignId.equals(proposedBy)) {
                    throw conflict(ErrorCodes.DECISION_NOT_ALLOWED,
                            "The owner of the other campaign has to accept the combine suggestion.");
                }
                yield new Outcome(ClashStatus.COMBINED, proposedBy);
            }
            case DECLINE_COMBINE -> {
                requireProposed(status);
                yield new Outcome(ClashStatus.OPEN, null);
            }
        };
    }

    /** Decisions that make sense now, so the screen can show only those buttons. */
    public static List<ClashDecision> allowed(ClashType type, ClashStatus status) {
        List<ClashDecision> out = new ArrayList<>();
        switch (status) {
            case OPEN -> {
                out.add(ClashDecision.MARK_CLASH);
                if (combinable(type)) {
                    out.add(ClashDecision.PROPOSE_COMBINE);
                }
            }
            case CONFIRMED_CLASH -> {
                if (combinable(type)) {
                    out.add(ClashDecision.PROPOSE_COMBINE);
                }
            }
            case COMBINE_PROPOSED -> {
                out.add(ClashDecision.ACCEPT_COMBINE);
                out.add(ClashDecision.DECLINE_COMBINE);
            }
            case COMBINED -> out.add(ClashDecision.MARK_CLASH);
            case RESOLVED -> {
                // nothing
            }
        }
        return out;
    }

    /** Only a combinable pair can be combined; the same intervention twice is not. */
    public static boolean combinable(ClashType type) {
        return type == ClashType.COMBINE || type == ClashType.COMBINE_WITHIN_WINDOW;
    }

    private static void requireProposed(ClashStatus status) {
        if (status != ClashStatus.COMBINE_PROPOSED) {
            throw conflict(ErrorCodes.DECISION_NOT_ALLOWED, "There is no combine suggestion waiting on this clash.");
        }
    }

    private static CustomException conflict(String code, String message) {
        return new CustomException(code, message, HttpStatus.CONFLICT);
    }
}
