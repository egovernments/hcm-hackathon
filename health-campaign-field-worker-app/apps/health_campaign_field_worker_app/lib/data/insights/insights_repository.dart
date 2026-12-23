import '../../models/insights/insight_models.dart';

/// Source of the supervisor's insights brief and sink for their decisions.
///
/// The page only talks to this interface, so the sample implementation can
/// be swapped for the API client (recommendations for my CS and day; post a
/// decision) without touching the UI.
abstract class InsightsRepository {
  Future<InsightsBrief> fetchBrief();

  Future<void> saveDecision(InsightDecision decision);
}

/// Invented data for building the UI. It mirrors the mock's starting rule
/// set; no row comes from the sandbox or any real campaign.
class SampleInsightsRepository implements InsightsRepository {
  final List<InsightDecision> _decisionLog = [];

  List<InsightDecision> get decisionLog => List.unmodifiable(_decisionLog);

  @override
  Future<InsightsBrief> fetchBrief() async {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);

    return InsightsBrief(
      campaign: 'nOPV2 R1',
      campaignDay: 3,
      healthFacility: 'CS Démo',
      generatedAt: today.add(const Duration(hours: 17, minutes: 40)),
      meetingAt: today.add(const Duration(hours: 18)),
      isSample: true,
      recommendations: const [
        InsightRecommendation(
          id: 'sample-01',
          ruleId: 'R01',
          rulesetVersion: 'v1',
          severity: InsightSeverity.critical,
          boundaryCode: 'SAMPLE_CS_DEMO_CARRE_31',
          locality: 'Carré 31',
          team: 'Team 11',
          issue: 'No vaccinations recorded',
          evidence: InsightEvidence(
            summary: "No vaccinations recorded today",
            actual: '0',
            unit: 'vaccinations today',
            threshold: 'Expected at least 1',
          ),
          action: 'Call the team tonight; confirm vaccine and an on-time start',
        ),
        InsightRecommendation(
          id: 'sample-02',
          ruleId: 'R02',
          rulesetVersion: 'v1',
          severity: InsightSeverity.critical,
          boundaryCode: 'SAMPLE_CS_DEMO_CARRE_24',
          locality: 'Carré 24',
          team: 'Team 05',
          issue: 'Whole planned zone with no visits',
          evidence: InsightEvidence(
            summary: "0 of 42 households visited in zone B",
            actual: '0 / 42',
            unit: 'households visited in zone B',
            threshold: 'Expected at least 1 visit',
          ),
          action: 'Send the team to zone B first',
          daysFlagged: 2,
        ),
        InsightRecommendation(
          id: 'sample-03',
          ruleId: 'R03',
          rulesetVersion: 'v1',
          severity: InsightSeverity.high,
          boundaryCode: 'SAMPLE_CS_DEMO_CARRE_28',
          locality: 'Carré 28',
          team: 'Team 07',
          issue: '10 or more refusals today',
          evidence: InsightEvidence(
            summary: "18 refusals today, 54 since day 1",
            actual: '18',
            unit: 'refusals today',
            threshold: 'Threshold 10',
            context: '54 since day 1',
          ),
          action:
              'Send the social mobiliser with the chef de carré or a religious leader tomorrow morning',
          daysFlagged: 2,
        ),
        InsightRecommendation(
          id: 'sample-04',
          ruleId: 'R05',
          rulesetVersion: 'v1',
          severity: InsightSeverity.high,
          boundaryCode: 'SAMPLE_CS_DEMO_CARRE_29',
          locality: 'Carré 29',
          team: 'Team 08',
          issue: 'Coverage more than 15 points behind plan',
          evidence: InsightEvidence(
            summary: "Coverage 48% against 69% planned",
            actual: '21 pts',
            unit: 'behind plan (48% vs 69%)',
            threshold: 'Threshold 15 pts',
          ),
          action: 'Move a second team in, or extend hours',
        ),
        InsightRecommendation(
          id: 'sample-05',
          ruleId: 'R06',
          rulesetVersion: 'v1',
          severity: InsightSeverity.high,
          boundaryCode: 'SAMPLE_CS_DEMO_CARRE_26',
          locality: 'Carré 26',
          team: 'Team 03',
          issue: 'Implied vial wastage above 25%',
          evidence: InsightEvidence(
            summary: "31% implied vial wastage",
            actual: '31%',
            unit: 'implied vial wastage',
            threshold: 'Threshold 25%',
          ),
          action: 'Check opened-vial handling and end-of-day returns',
        ),
        InsightRecommendation(
          id: 'sample-06',
          ruleId: 'R11',
          rulesetVersion: 'v1',
          severity: InsightSeverity.medium,
          boundaryCode: 'SAMPLE_CS_DEMO_CARRE_29',
          locality: 'Carré 29',
          team: 'Team 07',
          issue: "Records inside another team's carré",
          evidence: InsightEvidence(
            summary: "36 records by Team 07 in Team 08's carré",
            actual: '36',
            unit: "records by Team 07 in Team 08's carré",
            threshold: 'Threshold 1',
          ),
          action: 'Check for double coverage with the host team',
        ),
        InsightRecommendation(
          id: 'sample-07',
          ruleId: 'R08',
          rulesetVersion: 'v1',
          severity: InsightSeverity.medium,
          boundaryCode: 'SAMPLE_CS_DEMO_CARRE_22',
          locality: 'Carré 22',
          team: 'Team 02',
          issue: '30 or more missed children outstanding',
          evidence: InsightEvidence(
            summary: "41 missed children not yet revisited",
            actual: '41',
            unit: 'missed children outstanding',
            threshold: 'Threshold 30',
          ),
          action: 'Start with revisits before new streets',
          daysFlagged: 3,
        ),
        InsightRecommendation(
          id: 'sample-08',
          ruleId: 'R09',
          rulesetVersion: 'v1',
          severity: InsightSeverity.medium,
          boundaryCode: 'SAMPLE_CS_DEMO_CARRE_27',
          locality: 'Carré 27',
          team: 'Team 06',
          issue: 'All records synced after 17:00',
          evidence: InsightEvidence(
            summary: "First sync at 17:26, after the 17:00 cut-off",
            actual: '17:26',
            unit: 'first sync of the day',
            threshold: 'Threshold 17:00',
          ),
          action: 'Ask the team to sync at midday',
        ),
        InsightRecommendation(
          id: 'sample-09',
          ruleId: 'R12',
          rulesetVersion: 'v1',
          severity: InsightSeverity.low,
          boundaryCode: 'SAMPLE_CS_DEMO_CARRE_25',
          locality: 'Carré 25',
          team: 'Team 04',
          issue: 'First vaccination after 09:00',
          evidence: InsightEvidence(
            summary: "First vaccination at 09:47",
            actual: '09:47',
            unit: 'first vaccination',
            threshold: 'Threshold 09:00',
          ),
          action: 'Check the team reached the take-off point on time',
        ),
      ],
    );
  }

  @override
  Future<void> saveDecision(InsightDecision decision) async {
    // Append-only, as the real decision log will be.
    _decisionLog.add(decision);
  }
}
