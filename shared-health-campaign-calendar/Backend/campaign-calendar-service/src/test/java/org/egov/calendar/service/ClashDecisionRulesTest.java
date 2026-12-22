package org.egov.calendar.service;

import org.egov.calendar.domain.ClashDecision;
import org.egov.calendar.domain.ClashDecisionRules;
import org.egov.calendar.domain.ClashDecisionRules.Outcome;
import org.egov.calendar.domain.ClashStatus;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.web.models.ClashType;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.egov.calendar.domain.ClashDecision.*;
import static org.egov.calendar.domain.ClashStatus.*;

class ClashDecisionRulesTest {

    private static final UUID A = UUID.randomUUID();
    private static final UUID B = UUID.randomUUID();

    private static Outcome apply(ClashType type, ClashStatus status, UUID proposedBy, ClashDecision d, UUID acting) {
        return ClashDecisionRules.apply(type, status, proposedBy, d, acting);
    }

    private static void rejected(ClashType type, ClashStatus status, UUID proposedBy, ClashDecision d, UUID acting,
                                 String code) {
        assertThatThrownBy(() -> apply(type, status, proposedBy, d, acting))
                .isInstanceOf(CustomException.class)
                .satisfies(e -> {
                    assertThat(((CustomException) e).getErrors()).containsKey(code);
                    assertThat(((CustomException) e).getStatus()).isEqualTo(HttpStatus.CONFLICT);
                });
    }

    @Test
    void fullCombineJourney() {
        Outcome proposed = apply(ClashType.OVERLAP, OPEN, null, PROPOSE_COMBINE, A);
        assertThat(proposed).isEqualTo(new Outcome(COMBINE_PROPOSED, A));

        Outcome accepted = apply(ClashType.OVERLAP, COMBINE_PROPOSED, A, ACCEPT_COMBINE, B);
        assertThat(accepted).isEqualTo(new Outcome(COMBINED, A));

        // later one owner backs out
        assertThat(apply(ClashType.OVERLAP, COMBINED, A, MARK_CLASH, B)).isEqualTo(new Outcome(CONFIRMED_CLASH, null));
    }

    @Test
    void theProposerCannotAcceptTheirOwnSuggestion() {
        rejected(ClashType.OVERLAP, COMBINE_PROPOSED, A, ACCEPT_COMBINE, A, "DECISION_NOT_ALLOWED");
    }

    @Test
    void eitherOwnerCanDeclineAndItGoesBackToOpen() {
        assertThat(apply(ClashType.OVERLAP, COMBINE_PROPOSED, A, DECLINE_COMBINE, B))
                .isEqualTo(new Outcome(OPEN, null));
        assertThat(apply(ClashType.OVERLAP, COMBINE_PROPOSED, A, DECLINE_COMBINE, A))
                .isEqualTo(new Outcome(OPEN, null));
    }

    @Test
    void anyOverlapCanBeCombinedWhenBothOwnersAgree() {
        // the sheet keeps no list of types that go together: owners decide (problem statement deliverable 5)
        assertThat(apply(ClashType.OVERLAP, OPEN, null, PROPOSE_COMBINE, A)).isEqualTo(new Outcome(COMBINE_PROPOSED, A));
    }

    @Test
    void markingAClash() {
        assertThat(apply(ClashType.OVERLAP, OPEN, null, MARK_CLASH, A)).isEqualTo(new Outcome(CONFIRMED_CLASH, null));
        rejected(ClashType.OVERLAP, CONFIRMED_CLASH, null, MARK_CLASH, B, "DECISION_NOT_ALLOWED");
        rejected(ClashType.OVERLAP, COMBINE_PROPOSED, A, MARK_CLASH, B, "DECISION_NOT_ALLOWED");
    }

    @Test
    void aConfirmedClashCanStillBeCombinedWhenTheTypesAllowIt() {
        assertThat(apply(ClashType.OVERLAP, CONFIRMED_CLASH, null, PROPOSE_COMBINE, B))
                .isEqualTo(new Outcome(COMBINE_PROPOSED, B));
    }

    @Test
    void acceptOrDeclineNeedAWaitingSuggestion() {
        rejected(ClashType.OVERLAP, OPEN, null, ACCEPT_COMBINE, A, "DECISION_NOT_ALLOWED");
        rejected(ClashType.OVERLAP, OPEN, null, DECLINE_COMBINE, A, "DECISION_NOT_ALLOWED");
        rejected(ClashType.OVERLAP, COMBINE_PROPOSED, A, PROPOSE_COMBINE, B, "DECISION_NOT_ALLOWED");
        rejected(ClashType.OVERLAP, COMBINED, A, PROPOSE_COMBINE, B, "DECISION_NOT_ALLOWED");
    }

    @Test
    void nothingCanBeDecidedOnAClosedClash() {
        for (ClashDecision d : ClashDecision.values()) {
            rejected(ClashType.OVERLAP, RESOLVED, null, d, A, "CLASH_RESOLVED");
            rejected(ClashType.OVERLAP, ClashStatus.ENDED, null, d, A, "CLASH_RESOLVED");
        }
    }

    @Test
    void allowedDecisionsMatchTheRules() {
        assertThat(ClashDecisionRules.allowed(ClashType.OVERLAP, OPEN)).containsExactly(MARK_CLASH, PROPOSE_COMBINE);
        assertThat(ClashDecisionRules.allowed(ClashType.OVERLAP, CONFIRMED_CLASH)).containsExactly(PROPOSE_COMBINE);
        assertThat(ClashDecisionRules.allowed(ClashType.OVERLAP, COMBINE_PROPOSED)).containsExactly(ACCEPT_COMBINE, DECLINE_COMBINE);
        assertThat(ClashDecisionRules.allowed(ClashType.OVERLAP, COMBINED)).containsExactly(MARK_CLASH);
        assertThat(ClashDecisionRules.allowed(ClashType.OVERLAP, RESOLVED)).isEmpty();
        assertThat(ClashDecisionRules.allowed(ClashType.OVERLAP, ClashStatus.ENDED)).isEmpty();

        // every allowed decision really is accepted by apply()
        for (ClashType type : ClashType.values()) {
            for (ClashStatus status : ClashStatus.values()) {
                for (ClashDecision d : ClashDecisionRules.allowed(type, status)) {
                    UUID proposer = status == COMBINE_PROPOSED ? A : null;
                    apply(type, status, proposer, d, B);
                }
            }
        }
    }
}
