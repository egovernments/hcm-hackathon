import '../../models/insights/insight_models.dart';
import 'insights_repository.dart';

/// Used while INSIGHTS_API_URL is not set. All rows are invented: none comes
/// from the sandbox or a real campaign. Answers live until the page closes.
class SampleInsightsRepository implements InsightsRepository {
  final Map<String, InsightDecision> _decisions = {};

  @override
  Future<InsightsBrief> fetchBrief() async {
    final now = DateTime.now();
    var brief = InsightsBrief(
      campaignDay: 3,
      generatedAt: DateTime(now.year, now.month, now.day, 17, 40),
      isSample: true,
      cards: _cards,
    );
    _decisions.forEach((id, decision) => brief = brief.answered(id, decision));
    return brief;
  }

  @override
  Future<void> decide(
    String insightId,
    InsightDecision decision, {
    InsightRejectReason? reasonCode,
    String? reason,
  }) async =>
      _decisions[insightId] = decision;

  @override
  Future<void> suggest({
    required String id,
    required String insightId,
    required String suggestion,
  }) async {}
}

const _cards = [
  InsightCard(
    id: 'sample-01',
    severity: InsightSeverity.critical,
    locality: 'Carré 31',
    team: 'team_11',
    issue: 'No vaccinations recorded',
    rules: [
      InsightRule(
        insightId: 'sample-01',
        ruleId: 'NO_DELIVERIES',
        ruleVersion: 1,
        evidence: 'No vaccinations recorded today (limit: at least 1)',
        action: 'Call the team tonight; confirm vaccine and an on-time start',
      ),
    ],
  ),
  InsightCard(
    id: 'sample-02',
    severity: InsightSeverity.high,
    locality: 'Carré 28',
    team: 'team_07',
    issue: 'Many refusals today',
    daysFlagged: 2,
    rules: [
      InsightRule(
        insightId: 'sample-02',
        ruleId: 'REFUSALS_TODAY',
        ruleVersion: 1,
        evidence: '18 refusals today (limit: from 10)',
        action: 'Send the social mobiliser tomorrow morning',
      ),
      InsightRule(
        insightId: 'sample-03',
        ruleId: 'REFUSALS_TO_DATE',
        ruleVersion: 2,
        evidence: '54 refusals since day 1 (limit: from 15)',
        action: 'Visit the refusing families with a religious leader',
        decision: InsightDecision.rejected,
      ),
    ],
  ),
  InsightCard(
    id: 'sample-04',
    severity: InsightSeverity.medium,
    locality: 'Carré 22',
    team: '',
    issue: 'Missed children outstanding',
    daysFlagged: 3,
    rules: [
      InsightRule(
        insightId: 'sample-04',
        ruleId: 'MISSED_CHILDREN',
        ruleVersion: 1,
        evidence: '41 missed children not yet revisited (limit: from 30)',
        action: 'Start with revisits before new streets',
      ),
    ],
  ),
  InsightCard(
    id: 'sample-05',
    severity: InsightSeverity.low,
    locality: 'Carré 25',
    team: 'team_04',
    issue: 'Late start',
    rules: [
      InsightRule(
        insightId: 'sample-05',
        ruleId: 'LATE_FIRST_DELIVERY',
        ruleVersion: 1,
        evidence: 'First vaccination at 09:47 (limit: after 09:00)',
        action: 'Check the team reached the start point on time',
      ),
    ],
  ),
];
