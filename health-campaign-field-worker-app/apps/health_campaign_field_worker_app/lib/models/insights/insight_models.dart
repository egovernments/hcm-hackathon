// Models for the supervisor insights brief (use case 03, Supervisor Next
// Best Action). One InsightRecommendation is one stored row of the daily
// run: keyed by campaign, boundary code, campaign day and rule.
//
// The text fields (issue, evidence, action) arrive already written by the
// rules engine, so they are data, not localization keys.

enum InsightSeverity { critical, high, medium, low }

/// withdrawn is written when the supervisor taps Undo: the log stays
/// append-only and the latest row for a recommendation counts.
enum InsightDecisionStatus { accepted, rejected, withdrawn }

class InsightEvidence {
  /// One line for the list, written by the rule, e.g. "18 refusals today".
  final String summary;

  /// The measured value, shown large in the detail, e.g. "18".
  final String actual;

  /// What the value measures, e.g. "refusals today".
  final String unit;

  /// The rule threshold as written, e.g. "Threshold 10".
  final String threshold;

  /// Extra context from the rule, e.g. "54 since day 1".
  final String? context;

  const InsightEvidence({
    required this.summary,
    required this.actual,
    required this.unit,
    required this.threshold,
    this.context,
  });
}

class InsightRecommendation {
  final String id;
  final String ruleId;
  final String rulesetVersion;
  final InsightSeverity severity;

  /// Level 5 boundary (carré) the records fall in. This is the key, not the
  /// team login.
  final String boundaryCode;
  final String locality;

  /// The team login is an attribute of the row only.
  final String team;
  final String issue;
  final InsightEvidence evidence;
  final String action;

  /// Consecutive campaign days this rule has fired for this boundary,
  /// including today. 1 means new today.
  final int daysFlagged;

  const InsightRecommendation({
    required this.id,
    required this.ruleId,
    required this.rulesetVersion,
    required this.severity,
    required this.boundaryCode,
    required this.locality,
    required this.team,
    required this.issue,
    required this.evidence,
    required this.action,
    this.daysFlagged = 1,
  });

  bool get isRecurring => daysFlagged > 1;
}

/// One row of the append-only decision log. If a supervisor changes their
/// mind, a new row is added and the latest one counts.
class InsightDecision {
  final String recommendationId;
  final String rulesetVersion;
  final InsightDecisionStatus status;
  final DateTime decidedAt;

  /// Reject only: what the supervisor will do instead.
  final String? alternative;

  /// Reject only: why they changed it.
  final String? reason;

  const InsightDecision({
    required this.recommendationId,
    required this.rulesetVersion,
    required this.status,
    required this.decidedAt,
    this.alternative,
    this.reason,
  });
}

class InsightsBrief {
  final String campaign;
  final int campaignDay;

  /// Level 4 boundary (CS) the brief rolls up to.
  final String healthFacility;
  final DateTime generatedAt;
  final DateTime meetingAt;
  final List<InsightRecommendation> recommendations;

  /// True while the brief comes from bundled sample data, not the API.
  final bool isSample;

  const InsightsBrief({
    required this.campaign,
    required this.campaignDay,
    required this.healthFacility,
    required this.generatedAt,
    required this.meetingAt,
    required this.recommendations,
    this.isSample = false,
  });
}
