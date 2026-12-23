import 'package:auto_route/auto_route.dart';
import 'package:digit_data_model/data/local_store/sql_store/sql_store.dart';
import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/blocs/localization/app_localization.dart';
import 'package:health_campaign_field_worker_app/data/insights/insights_repository.dart';
import 'package:health_campaign_field_worker_app/data/insights/sample_insights_repository.dart';
import 'package:health_campaign_field_worker_app/models/insights/insight_models.dart';
import 'package:health_campaign_field_worker_app/pages/insights/insights_brief.dart';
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

InsightRule _rule(String id,
        {String ruleId = 'R', InsightDecision? decision}) =>
    InsightRule(
      insightId: id,
      ruleId: ruleId,
      ruleVersion: 2,
      evidence: 'Evidence $id',
      action: 'Action $id',
      decision: decision,
    );

/// Made-up problems. Keeps what is sent, and fails when [failure] is set.
class _Repository implements InsightsRepository {
  InsightsException? failure;

  /// Only answers are refused; the list can still be read.
  InsightsException? refusal;
  InsightsBrief brief = InsightsBrief(
    campaignDay: 2,
    generatedAt: DateTime(2026, 12, 22, 17, 40),
    cards: [
      InsightCard(
        id: 'low',
        severity: InsightSeverity.low,
        locality: 'Carré 1',
        team: '',
        issue: 'Issue low',
        rules: [_rule('low')],
      ),
      InsightCard(
        id: 'one',
        severity: InsightSeverity.critical,
        locality: 'Carré 2',
        team: 'team_2',
        issue: 'Issue critical',
        daysFlagged: 2,
        rules: [_rule('one'), _rule('two', decision: InsightDecision.accepted)],
      ),
    ],
  );
  final List<List<Object?>> sent = [];

  void _send(List<Object?> values) {
    sent.add(values);
    final error = refusal ?? failure;
    if (error != null) throw error;
  }

  @override
  Future<InsightsBrief> fetchBrief() async {
    if (failure != null) throw failure!;
    return brief;
  }

  @override
  Future<void> decide(
    String insightId,
    InsightDecision decision, {
    InsightRejectReason? reasonCode,
    String? reason,
  }) async {
    _send([insightId, decision, reasonCode, reason]);
    brief = brief.answered(insightId, decision);
  }

  @override
  Future<void> suggest({
    required String id,
    required String insightId,
    required String suggestion,
  }) async =>
      _send([id, insightId, suggestion]);
}

void main() {
  late _Repository repository;

  setUp(() => repository = _Repository());

  Future<void> open(WidgetTester tester) async {
    final router = _Router();
    when(() => router.canPop()).thenReturn(false);
    tester.view.physicalSize = const Size(1080, 3600);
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
        child: InsightsBriefPage(repository: repository, place: 'CS Sample'),
      ),
    ));
    await tester.pumpAndSettle();
  }

  Finder button(String label) => find.widgetWithText(DigitButton, label);

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  /// Lets the message at the bottom finish, so no timer is left.
  Future<void> endToast(WidgetTester tester) async {
    await tester.pump(const Duration(seconds: 10));
    await tester.pumpAndSettle();
  }

  testWidgets('shows the most severe first, and each rule with its action',
      (tester) async {
    await open(tester);
    expect(
      tester.getTopLeft(find.text('Action one')).dy,
      lessThan(tester.getTopLeft(find.text('Action low')).dy),
    );
    for (final text in ['Action two', 'Evidence one', 'Carré 2 · team_2']) {
      expect(find.text(text), findsOneWidget);
    }
    expect(find.text('2 days running'), findsOneWidget);
    expect(find.text('2 to answer'), findsOneWidget);
    expect(
        find.text('CS Sample · Day 2 · List of 22 Dec, 17:40'), findsOneWidget);
    // Two rules are open, one is answered: only that one can get a suggestion.
    expect(button('Accept'), findsNWidgets(2));
    expect(button('Suggest'), findsOneWidget);
    expect(find.text('Sample data'), findsNothing);
  });

  testWidgets('accept is saved, and the card stays with its action',
      (tester) async {
    await open(tester);
    await tap(tester, button('Accept').first);
    expect(repository.sent, [
      ['one', InsightDecision.accepted, null, null],
    ]);
    expect(find.text('Action one'), findsOneWidget);
    expect(button('Suggest'), findsNWidgets(2));
    expect(find.text('1 to answer'), findsOneWidget);
    await endToast(tester);
  });

  testWidgets('reject needs a reason, and words only for "other"',
      (tester) async {
    await open(tester);
    await tap(tester, button('Reject').first);
    bool off() => tester.widget<DigitButton>(button('Submit')).isDisabled;
    expect(off(), isTrue);
    await tap(tester, find.text('Other'));
    expect(off(), isTrue);
    await tester.enterText(find.byType(EditableText), ' Road closed ');
    await tester.pumpAndSettle();
    expect(off(), isFalse);
    await tap(tester, find.text('This action does not fit here'));
    await tap(tester, button('Submit'));
    expect(repository.sent, [
      [
        'one',
        InsightDecision.rejected,
        InsightRejectReason.unsuitableAction,
        'Road closed',
      ],
    ]);
    expect(find.text('Reject this action'), findsNothing);
    expect(find.text('Rejected'), findsOneWidget);
    await endToast(tester);
  });

  testWidgets('a suggestion that failed keeps its words and its id',
      (tester) async {
    await open(tester);
    await tap(tester, button('Suggest'));
    await tester.enterText(find.byType(EditableText), 'Go early');
    await tester.pumpAndSettle();
    repository.failure = const InsightsException(InsightsException.network);
    await tap(tester, button('Submit'));
    expect(find.textContaining('Not saved'), findsOneWidget);
    expect(find.text('Go early'), findsOneWidget);
    repository.failure = null;
    await tap(tester, button('Submit'));
    expect(repository.sent, hasLength(2));
    expect(repository.sent.first, repository.sent.last);
    expect(repository.sent.last.sublist(1), ['two', 'Go early']);
    expect(find.text('Suggest something better'), findsNothing);
    await endToast(tester);
  });

  testWidgets('a rule answered on another phone shows that answer',
      (tester) async {
    await open(tester);
    repository
      ..brief = repository.brief.answered('one', InsightDecision.rejected)
      ..refusal = const InsightsException(InsightsException.alreadyDecided);
    await tap(tester, button('Accept').first);
    expect(find.text('Rejected'), findsOneWidget);
    expect(find.text('You already answered this rule'), findsOneWidget);
    await endToast(tester);
  });

  testWidgets('says why there is no list, and tries again', (tester) async {
    final list = repository.brief;
    repository.brief =
        const InsightsBrief(campaignDay: null, generatedAt: null, cards: []);
    await open(tester);
    expect(find.text("Today's list is not ready yet"), findsOneWidget);

    repository.failure = const InsightsException(InsightsException.forbidden);
    await tap(tester, find.byType(DigitButton));
    expect(find.textContaining('You have no access'), findsOneWidget);

    repository
      ..failure = null
      ..brief = InsightsBrief(
        campaignDay: 2,
        generatedAt: list.generatedAt,
        cards: const [],
      );
    await tap(tester, find.byType(DigitButton));
    expect(find.text('Nothing to review tonight'), findsOneWidget);
  });

  test('sample data says that it is sample data, and keeps answers', () async {
    final sample = SampleInsightsRepository();
    final before = await sample.fetchBrief();
    expect(before.isSample, isTrue);
    await sample.decide('sample-01', InsightDecision.accepted);
    expect((await sample.fetchBrief()).unanswered, before.unanswered - 1);
  });
}
