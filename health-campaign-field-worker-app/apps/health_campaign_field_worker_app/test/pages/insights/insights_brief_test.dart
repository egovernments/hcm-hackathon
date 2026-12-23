import 'package:auto_route/auto_route.dart';
import 'package:digit_data_model/data/local_store/sql_store/sql_store.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/blocs/localization/app_localization.dart';
import 'package:health_campaign_field_worker_app/data/insights/insights_repository.dart';
import 'package:health_campaign_field_worker_app/models/insights/insight_models.dart';
import 'package:health_campaign_field_worker_app/pages/insights/insights_brief.dart';
import 'package:health_campaign_field_worker_app/widgets/insights/insight_widgets.dart';
import 'package:mocktail/mocktail.dart';

class _Sql extends Mock implements LocalSqlDataStore {}

/// The page's header asks the router whether it can go back.
class _Router extends Mock implements StackRouter {}

/// No labels are loaded, so the page shows its English fallbacks.
class _Delegate extends LocalizationsDelegate<AppLocalizations> {
  @override
  bool isSupported(Locale locale) => true;

  @override
  Future<AppLocalizations> load(Locale locale) async =>
      AppLocalizations(locale, _Sql());

  @override
  bool shouldReload(_) => false;
}

/// Two made-up problems, stored least severe first.
class _Repository implements InsightsRepository {
  final List<InsightDecision> saved = [];

  InsightRecommendation _row(String id, InsightSeverity severity, int days) =>
      InsightRecommendation(
        id: id,
        ruleId: 'R-$id',
        rulesetVersion: 'v1',
        severity: severity,
        boundaryCode: 'SAMPLE_$id',
        locality: 'Carré $id',
        team: 'Team $id',
        issue: 'Issue $id',
        evidence: InsightEvidence(
          summary: 'Evidence $id',
          actual: '1',
          unit: 'unit',
          threshold: 'Threshold 1',
        ),
        action: 'Action $id',
        daysFlagged: days,
      );

  @override
  Future<InsightsBrief> fetchBrief() async => InsightsBrief(
        campaign: 'Sample',
        campaignDay: 2,
        healthFacility: 'CS Sample',
        generatedAt: DateTime(2026, 12, 22, 17, 40),
        meetingAt: DateTime(2026, 12, 22, 18),
        recommendations: [
          _row('low', InsightSeverity.low, 1),
          _row('critical', InsightSeverity.critical, 2),
        ],
      );

  @override
  Future<void> saveDecision(InsightDecision decision) async =>
      saved.add(decision);
}

void main() {
  late _Repository repository;

  Future<void> open(WidgetTester tester) async {
    repository = _Repository();
    final router = _Router();
    when(() => router.canPop()).thenReturn(false);
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.5;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      theme: DigitExtendedTheme.instance.getLightTheme(),
      localizationsDelegates: [
        _Delegate(),
        DefaultMaterialLocalizations.delegate,
        DefaultWidgetsLocalizations.delegate,
      ],
      home: StackRouterScope(
        controller: router,
        stateHash: 0,
        child: InsightsBriefPage(repository: repository),
      ),
    ));
    await tester.pumpAndSettle();
  }

  InsightRow row(WidgetTester tester, String id) => tester
      .widgetList<InsightRow>(find.byType(InsightRow))
      .firstWhere((r) => r.recommendation.id == id);

  testWidgets('lists the most severe problem first, with its evidence',
      (tester) async {
    await open(tester);
    expect(
      tester.getTopLeft(find.text('Action critical')).dy,
      lessThan(tester.getTopLeft(find.text('Action low')).dy),
    );
    expect(find.text('Evidence critical'), findsOneWidget);
    expect(find.textContaining('2 days running'), findsOneWidget);
    expect(find.textContaining('Meeting 18:00'), findsOneWidget);
  });

  testWidgets('accept saves the decision and moves the row out of To review',
      (tester) async {
    await open(tester);
    row(tester, 'critical').onAccept();
    await tester.pumpAndSettle();
    expect(repository.saved.single.recommendationId, 'critical');
    expect(repository.saved.single.status, InsightDecisionStatus.accepted);
    expect(find.text('Action critical'), findsNothing);
    expect(find.text('Action low'), findsOneWidget);
    await tester.pump(const Duration(seconds: 10));
    await tester.pumpAndSettle();
  });

  test('every sample row says that it is sample data', () async {
    final brief = await SampleInsightsRepository().fetchBrief();
    expect(brief.isSample, isTrue);
    expect(
      brief.recommendations.every((r) => r.boundaryCode.startsWith('SAMPLE_')),
      isTrue,
    );
  });
}
