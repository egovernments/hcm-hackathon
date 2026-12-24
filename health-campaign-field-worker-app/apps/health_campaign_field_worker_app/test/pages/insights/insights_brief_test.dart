import 'package:auto_route/auto_route.dart';
import 'package:digit_data_model/data/local_store/sql_store/sql_store.dart';
import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:digit_ui_components/widgets/atoms/pop_up_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/blocs/localization/app_localization.dart';
import 'package:health_campaign_field_worker_app/data/insights/insights_repository.dart';
import 'package:health_campaign_field_worker_app/data/insights/sample_insights_repository.dart';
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
      home: const Text('Home'),
    ));
    await tester.pumpAndSettle();
    tester.state<NavigatorState>(find.byType(Navigator)).push(
          MaterialPageRoute<void>(
            builder: (_) => StackRouterScope(
              controller: router,
              stateHash: 0,
              child:
                  InsightsBriefPage(repository: repository, place: 'CS Sample'),
            ),
          ),
        );
    await tester.pumpAndSettle();
  }

  Finder button(String label) => find.widgetWithText(DigitButton, label);

  /// The buttons on the cards.
  final accept = find.text('Accept');
  final reject = find.text('Reject');
  bool off(WidgetTester tester, String label) =>
      tester.widget<DigitButton>(button(label)).isDisabled;

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  /// The message after a Submit that worked, then the page without a footer.
  Future<void> closeSubmitted(WidgetTester tester) async {
    expect(find.text('Review submitted', findRichText: true), findsOneWidget);
    await tap(
      tester,
      find.descendant(
        of: find.byType(Popup),
        matching: find.byType(DigitButton),
      ),
    );
    expect(find.byType(Popup), findsNothing);
    expect(find.byType(InsightSubmitBar), findsNothing);
  }

  /// Lets the message at the bottom finish, so no timer is left.
  Future<void> endToast(WidgetTester tester) async {
    await tester.pump(const Duration(seconds: 10));
    await tester.pumpAndSettle();
  }

  testWidgets('shows the most severe first, with evidence and no rule',
      (tester) async {
    await open(tester);
    expect(
      tester.getTopLeft(find.text('Action one')).dy,
      lessThan(tester.getTopLeft(find.text('Action low')).dy),
    );
    for (final text in [
      'Issue critical',
      'team_2',
      'Carré 2',
      'Repeated · 2 days in a row',
      'Critical',
      'Evidence one',
      'Evidence two',
      '2 decisions to make',
      '1 of 2 answered',
      'CS Sample · Day 2 · List of 22 Dec, 17:40',
    ]) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    // Only a repeated problem says so.
    expect(find.textContaining('Repeated'), findsOneWidget);
    expect(find.textContaining('version'), findsNothing);
    // One of the three actions is answered already, and that is final.
    expect(accept, findsNWidgets(2));
    expect(find.text('Accepted'), findsOneWidget);
    expect(find.text('Sample data'), findsNothing);
  });

  testWidgets('a filter shows one severity', (tester) async {
    await open(tester);
    expect(find.text('High 0'), findsNothing);
    await tap(tester, find.text('Low 1'));
    expect(find.text('Action low'), findsOneWidget);
    expect(find.text('Action one'), findsNothing);
    await tap(tester, find.text('All 2'));
    expect(find.text('Action one'), findsOneWidget);
  });

  testWidgets('answers can change until Submit sends them all', (tester) async {
    await open(tester);
    expect(off(tester, 'Answer 2 more to submit'), isTrue);

    await tap(tester, accept.first);
    expect(find.text('1 decision to make'), findsOneWidget);
    // A second tap takes it back.
    await tap(tester, accept.first);
    expect(find.text('2 decisions to make'), findsOneWidget);

    await tap(tester, accept.first);
    await tap(tester, accept.last);
    expect(repository.sent, isEmpty);
    await tap(tester, button('Submit review'));
    expect(repository.sent, [
      // In the order of the API, which here starts with the low one.
      ['low', InsightDecision.accepted, null, ''],
      ['one', InsightDecision.accepted, null, ''],
    ]);
    await closeSubmitted(tester);
    expect(find.text('All answered'), findsOneWidget);
    expect(find.text('Accepted'), findsNWidgets(3));
    expect(accept, findsNothing);
  });

  testWidgets('reject needs a reason, and words only for "other"',
      (tester) async {
    repository.brief =
        repository.brief.answered('low', InsightDecision.accepted);
    await open(tester);
    await tap(tester, reject);
    expect(off(tester, 'Reject'), isTrue);
    await tap(tester, find.text('Other'));
    expect(off(tester, 'Reject'), isTrue);
    await tester.enterText(find.byType(EditableText), ' Road closed ');
    await tester.pumpAndSettle();
    expect(off(tester, 'Reject'), isFalse);
    await tap(tester, find.text('This action does not fit here'));
    await tap(tester, button('Reject'));
    expect(find.text('Reject this action'), findsNothing);
    expect(
      find.text('This action does not fit here · Road closed'),
      findsOneWidget,
    );
    expect(repository.sent, isEmpty);

    await tap(tester, button('Submit review'));
    expect(repository.sent, [
      [
        'one',
        InsightDecision.rejected,
        InsightRejectReason.unsuitableAction,
        'Road closed',
      ],
    ]);
    await closeSubmitted(tester);
    expect(find.text('Rejected'), findsOneWidget);
  });

  testWidgets('the same action on two cards is one decision', (tester) async {
    InsightCard card(String id) => InsightCard(
          id: id,
          severity: InsightSeverity.high,
          locality: 'Carré $id',
          team: '',
          issue: 'Issue $id',
          rules: [
            InsightRule(
              insightId: id,
              ruleId: 'R',
              ruleVersion: 1,
              evidence: 'Evidence $id',
              action: 'Same action',
            ),
          ],
        );
    repository.brief = InsightsBrief(
      campaignDay: 1,
      generatedAt: null,
      cards: [card('a'), card('b')],
    );
    await open(tester);
    expect(find.text('1 decision to make'), findsOneWidget);
    await tap(tester, accept.first);
    await tap(tester, button('Submit review'));
    // Both are sent: when the AI wrote the action, the API saves each card.
    expect(repository.sent.map((values) => values.first), ['a', 'b']);
    await closeSubmitted(tester);
  });

  testWidgets('after a failed Submit the answers are still there',
      (tester) async {
    await open(tester);
    await tap(tester, accept.first);
    await tap(tester, accept.last);
    repository.refusal = const InsightsException(InsightsException.network);
    await tap(tester, button('Submit review'));
    expect(find.textContaining('Not saved'), findsOneWidget);
    expect(repository.sent, hasLength(1));
    expect(find.byType(Popup), findsNothing);
    expect(button('Submit review'), findsOneWidget);
    await endToast(tester);

    repository.refusal = null;
    await tap(tester, button('Submit review'));
    expect(repository.sent, hasLength(3));
    await closeSubmitted(tester);
  });

  testWidgets('asks before answers that are not sent are lost', (tester) async {
    await open(tester);
    await tap(tester, accept.first);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(
      find.text('Leave without submitting?', findRichText: true),
      findsOneWidget,
    );
    await tap(tester, button('Stay'));
    expect(find.text('1 decision to make'), findsOneWidget);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    await tap(tester, button('Leave'));
    expect(find.text('Home'), findsOneWidget);
    expect(repository.sent, isEmpty);
  });

  testWidgets('no footer when all was answered before', (tester) async {
    repository.brief = repository.brief
        .answered('one', InsightDecision.accepted)
        .answered('low', InsightDecision.rejected);
    await open(tester);
    expect(find.text('All answered'), findsOneWidget);
    expect(find.byType(InsightSubmitBar), findsNothing);
  });

  testWidgets('leaves at once when there is nothing to lose', (tester) async {
    await open(tester);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('Home'), findsOneWidget);
  });

  testWidgets('an action answered on another phone shows that answer',
      (tester) async {
    repository.brief =
        repository.brief.answered('low', InsightDecision.accepted);
    await open(tester);
    await tap(tester, accept);
    repository
      ..brief = repository.brief.answered('one', InsightDecision.rejected)
      ..refusal = const InsightsException(InsightsException.alreadyDecided);
    await tap(tester, button('Submit review'));
    expect(find.text('Rejected'), findsOneWidget);
    expect(find.text('You already answered this action'), findsOneWidget);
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
    int open(InsightsBrief brief) =>
        brief.rules.where((rule) => rule.decision == null).length;
    expect(open(await sample.fetchBrief()), open(before) - 1);
  });
}
