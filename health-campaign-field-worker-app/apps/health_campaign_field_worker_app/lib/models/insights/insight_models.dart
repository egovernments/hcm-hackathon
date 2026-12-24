// The supervisor's list, in the shape of the insights API
// (health-campaign-services/insights-engine/docs/APP_API_CONTRACT.md).
//
// The texts (issue, evidence, action) arrive already written by the rules
// engine, so they are data, not localization keys.

enum InsightSeverity { critical, high, medium, low }

enum InsightDecision { accepted, rejected }

/// Reasons the API knows. The penalty of an action counts only these codes,
/// so the app always sends one with a rejection. [other] needs words too.
enum InsightRejectReason {
  unsuitableAction('UNSUITABLE_ACTION'),
  noResources('NO_RESOURCES'),
  wrongTime('WRONG_TIME'),
  inaccurateEvidence('INACCURATE_EVIDENCE'),
  alreadyDone('ALREADY_DONE'),
  duplicate('DUPLICATE'),
  outsideResponsibility('OUTSIDE_RESPONSIBILITY'),
  otherPriority('OTHER_PRIORITY'),
  other('OTHER');

  final String code;

  const InsightRejectReason(this.code);
}

/// An answer that is chosen on the phone and not sent yet.
class InsightDraft {
  final InsightDecision decision;

  /// Only for a rejection, which always has one.
  final InsightRejectReason? reasonCode;
  final String reason;

  const InsightDraft(this.decision, {this.reasonCode, this.reason = ''});
}

/// One rule behind a card. The supervisor answers each rule on its own, once
/// per version of the rule.
class InsightRule {
  final String insightId;
  final String ruleId;
  final int ruleVersion;
  final String evidence;
  final String action;

  /// This supervisor's own answer; null when not answered yet.
  final InsightDecision? decision;

  const InsightRule({
    required this.insightId,
    required this.ruleId,
    required this.ruleVersion,
    required this.evidence,
    required this.action,
    this.decision,
  });

  factory InsightRule.fromJson(
    Map<String, dynamic> json, {
    required String cardEvidence,
    required String cardAction,
  }) {
    final decision = json['decision'] as String?;
    return InsightRule(
      insightId: json['insightId'] as String,
      ruleId: json['ruleId'] as String,
      ruleVersion: json['ruleVersion'] as int,
      evidence: json['evidence'] as String? ?? cardEvidence,
      action: json['action'] as String? ?? cardAction,
      decision: decision == null
          ? null
          : InsightDecision.values.byName(decision.toLowerCase()),
    );
  }

  /// The same on every card that asks the same thing. The API saves one answer
  /// per version of a rule, so such cards are answered together.
  String get question => '$ruleId v$ruleVersion $action';

  InsightRule answered(InsightDecision decision) => InsightRule(
        insightId: insightId,
        ruleId: ruleId,
        ruleVersion: ruleVersion,
        evidence: evidence,
        action: action,
        decision: decision,
      );
}

/// One problem in one place, with one or more rules that found it.
class InsightCard {
  final String id;
  final InsightSeverity severity;
  final String locality;

  /// The team's login is only a label; empty when the problem is about a place.
  final String team;
  final String issue;

  /// Days in a row this problem was found, including today. 1 is new today.
  final int daysFlagged;
  final List<InsightRule> rules;

  const InsightCard({
    required this.id,
    required this.severity,
    required this.locality,
    required this.team,
    required this.issue,
    required this.rules,
    this.daysFlagged = 1,
  });

  factory InsightCard.fromJson(Map<String, dynamic> json) => InsightCard(
        id: json['id'] as String,
        severity: InsightSeverity.values
            .byName((json['severity'] as String).toLowerCase()),
        locality: json['locality'] as String,
        team: json['team'] as String? ?? '',
        issue: json['issue'] as String,
        daysFlagged: json['daysFlagged'] as int? ?? 1,
        rules: [
          for (final rule in json['rules'] as List)
            InsightRule.fromJson(
              rule as Map<String, dynamic>,
              cardEvidence: json['evidence'] as String,
              cardAction: json['action'] as String,
            ),
        ],
      );
}

class InsightsBrief {
  /// Null while today's list is not made yet. With a day and no [cards],
  /// there is no problem today.
  final int? campaignDay;
  final DateTime? generatedAt;

  /// In the order of the API: the most urgent first.
  final List<InsightCard> cards;

  /// True for the bundled sample data, not from the API.
  final bool isSample;

  const InsightsBrief({
    required this.campaignDay,
    required this.generatedAt,
    required this.cards,
    this.isSample = false,
  });

  factory InsightsBrief.fromJson(Map<String, dynamic> json) {
    final generatedAt = json['generatedAt'] as int?;
    return InsightsBrief(
      campaignDay: json['campaignDay'] as int?,
      generatedAt: generatedAt == null
          ? null
          : DateTime.fromMillisecondsSinceEpoch(generatedAt),
      cards: [
        for (final card in json['insights'] as List)
          InsightCard.fromJson(card as Map<String, dynamic>),
      ],
    );
  }

  bool get isReady => campaignDay != null;

  int get unanswered => cards
      .expand((card) => card.rules)
      .where((rule) => rule.decision == null)
      .length;

  Iterable<InsightRule> get rules => cards.expand((card) => card.rules);

  InsightsBrief answered(String insightId, InsightDecision decision) =>
      InsightsBrief(
        campaignDay: campaignDay,
        generatedAt: generatedAt,
        isSample: isSample,
        cards: [
          for (final card in cards)
            InsightCard(
              id: card.id,
              severity: card.severity,
              locality: card.locality,
              team: card.team,
              issue: card.issue,
              daysFlagged: card.daysFlagged,
              rules: [
                for (final rule in card.rules)
                  rule.insightId == insightId ? rule.answered(decision) : rule,
              ],
            ),
        ],
      );
}
