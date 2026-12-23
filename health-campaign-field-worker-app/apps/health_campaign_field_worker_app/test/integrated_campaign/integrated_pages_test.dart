import 'package:digit_data_model/data_model.dart';
import 'package:digit_ui_components/digit_components.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_service.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_strings.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/pages/integrated_village_page.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/pages/integrated_visit_page.dart';

import 'fake_data_source.dart';
import 'fixtures.dart';

void main() {
  late FakeIntegratedDataSource data;
  late DateTime today;
  var ids = 0;

  IntegratedVisitService service() => IntegratedVisitService(
        config: sampleConfig(),
        data: data,
        context: const IntegratedContext(
          projectId: 'PROJECT-1',
          tenantId: 'mz',
          userUuid: 'USER-ASHA',
          beneficiaryType: BeneficiaryType.individual,
          boundaryCode: 'RAMPUR',
          boundaryName: 'Rampur',
        ),
        clock: () => today,
        idGenerator: () => 'ID-${++ids}',
      );

  Future<void> enrolEveryone() async {
    final s = service();
    for (final visit in await s.loadVillage()) {
      await s.ensureEnrolled(visit);
    }
  }

  Future<void> pump(WidgetTester tester, Widget page) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.0;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: page));
    await tester.pumpAndSettle();
  }

  Finder deliverButton(String code, String subject) =>
      find.byKey(Key('integrated-deliver-$code-$subject'));

  setUp(() {
    ids = 0;
    today = dec22;
    data = FakeIntegratedDataSource()
      ..addHousehold(
        'HH-DEVI',
        village: 'RAMPUR',
        memberCount: 5,
        people: [
          (
            id: 'IND-MOTHER',
            name: 'Sunita Devi',
            dob: '01/05/1996',
            gender: Gender.female
          ),
          (
            id: 'IND-BABY',
            name: 'Baby Devi',
            dob: '10/04/2026',
            gender: Gender.female
          ),
          (
            id: 'IND-CHILD',
            name: 'Ravi Devi',
            dob: '30/11/2022',
            gender: Gender.male
          ),
        ],
      )
      ..addHousehold(
        'HH-KHAN',
        village: 'RAMPUR',
        memberCount: 2,
        people: [
          (id: 'IND-KHAN', name: 'Imran Khan', dob: '02/02/1990', gender: null),
        ],
      );
  });

  group('village screen', () {
    testWidgets('shows each intervention with how it runs here',
        (tester) async {
      await enrolEveryone();
      await pump(tester, IntegratedVillagePage(service: service()));

      expect(find.textContaining('Rampur'), findsOneWidget);
      expect(find.byKey(const Key('integrated-intervention-POLIO')),
          findsOneWidget);
      expect(
          find.byKey(const Key('integrated-intervention-SMC')), findsOneWidget);
      expect(find.byKey(const Key('integrated-intervention-BEDNET')),
          findsOneWidget);
      // Vitamin A is not in Rampur's list.
      expect(
          find.byKey(const Key('integrated-intervention-VITA')), findsNothing);
      expect(
          find.text('Register now, delivery from 22 Jan 2027'), findsOneWidget);
      expect(find.text('Delivery is live until 31 Mar 2027'), findsNWidgets(2));
      // Polio ×2 and nets ×2 are deliverable; SMC is not counted.
      expect(find.text("Delivered today's due: 0 of 4"), findsOneWidget);
    });

    testWidgets('after the end date the village shows what was not reached',
        (tester) async {
      await enrolEveryone();
      today = apr5;
      await pump(tester, IntegratedVillagePage(service: service()));

      expect(find.text('Delivery closed on 31 Mar 2027'), findsNWidgets(3));
      expect(find.text('0 delivered · 2 not reached'), findsNWidgets(3));
      expect(find.byKey(const Key('integrated-coverage')), findsNothing);
      expect(find.text('Due now (0)'), findsOneWidget);
    });

    testWidgets('lists families with what is due and what is waiting',
        (tester) async {
      await enrolEveryone();
      await pump(tester, IntegratedVillagePage(service: service()));

      final devi = find.byKey(const Key('integrated-household-HH-DEVI'));
      expect(find.descendant(of: devi, matching: find.text('Sunita Devi')),
          findsOneWidget);
      expect(find.descendant(of: devi, matching: find.text('3 due')),
          findsOneWidget);
      expect(find.descendant(of: devi, matching: find.text('2 waiting')),
          findsOneWidget);
      expect(find.text('All (2)'), findsOneWidget);
      expect(find.text('Due now (2)'), findsOneWidget);
    });

    testWidgets('search narrows the list', (tester) async {
      await enrolEveryone();
      await pump(tester, IntegratedVillagePage(service: service()));

      await tester.enterText(
          find.byKey(const Key('integrated-search')), 'ravi');
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('integrated-household-HH-DEVI')),
          findsOneWidget);
      expect(
          find.byKey(const Key('integrated-household-HH-KHAN')), findsNothing);

      await tester.enterText(
          find.byKey(const Key('integrated-search')), 'nobody');
      await tester.pumpAndSettle();
      expect(find.text('No family matches.'), findsOneWidget);
    });

    testWidgets('an empty village says so', (tester) async {
      data.households.clear();
      await pump(tester, IntegratedVillagePage(service: service()));

      expect(find.text('No families are registered in this village yet.'),
          findsOneWidget);
    });

    testWidgets('a family not yet in the campaign is flagged', (tester) async {
      await pump(tester, IntegratedVillagePage(service: service()));

      expect(find.text('Not registered for this campaign'), findsNWidgets(2));
    });

    testWidgets('register-new calls back and reloads the list', (tester) async {
      await enrolEveryone();
      var calls = 0;
      await pump(
        tester,
        IntegratedVillagePage(
          service: service(),
          onRegisterNew: (_) async {
            calls++;
            data.addHousehold(
              'HH-NEW',
              village: 'RAMPUR',
              memberCount: 1,
              people: [
                (
                  id: 'IND-NEW',
                  name: 'New Family',
                  dob: '01/01/1980',
                  gender: null
                ),
              ],
            );
          },
        ),
      );

      await tester.tap(find.byKey(const Key('integrated-register-new')));
      await tester.pumpAndSettle();

      expect(calls, 1);
      expect(
          find.byKey(const Key('integrated-household-HH-NEW')), findsOneWidget);
    });

    testWidgets('localized text is used when a translation exists',
        (tester) async {
      await enrolEveryone();
      await pump(
        tester,
        IntegratedVillagePage(
          service: service(),
          strings: IntegratedStrings(
              (code) => code == 'INTEGRATED_SEARCH' ? 'नाम से खोजें' : code),
        ),
      );

      expect(find.text('नाम से खोजें'), findsOneWidget);
      // Untranslated codes fall back to English, never the raw code.
      expect(find.textContaining('INTEGRATED_'), findsNothing);
    });

    testWidgets('opening a family and delivering updates the village',
        (tester) async {
      await enrolEveryone();
      await pump(tester, IntegratedVillagePage(service: service()));

      await tester.tap(find.byKey(const Key('integrated-household-HH-KHAN')));
      await tester.pumpAndSettle();
      await tester.tap(deliverButton('BEDNET', 'HH-KHAN'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('integrated-confirm')));
      await tester.pumpAndSettle();
      await tester.pageBack();
      await tester.pumpAndSettle();

      expect(find.text("Delivered today's due: 1 of 4"), findsOneWidget);
      expect(find.text('Due now (1)'), findsOneWidget);
    });
  });

  group('family screen', () {
    Future<void> open(WidgetTester tester, [String id = 'HH-DEVI']) => pump(
          tester,
          IntegratedVisitPage(service: service(), householdId: id),
        );

    testWidgets('deliver buttons appear only where delivery is open',
        (tester) async {
      await enrolEveryone();
      await open(tester);

      expect(deliverButton('POLIO', 'IND-BABY'), findsOneWidget);
      expect(deliverButton('POLIO', 'IND-CHILD'), findsOneWidget);
      expect(deliverButton('BEDNET', 'HH-DEVI'), findsOneWidget);
      // SMC is register-only: the line is shown, with a date, and no button.
      expect(find.byKey(const Key('integrated-line-SMC-IND-BABY')),
          findsOneWidget);
      expect(deliverButton('SMC', 'IND-BABY'), findsNothing);
      expect(deliverButton('SMC', 'IND-CHILD'), findsNothing);
      expect(
          find.text('Registered. Delivery from 22 Jan 2027'), findsNWidgets(2));
      // The adult has nothing of her own.
      expect(find.byKey(const Key('integrated-line-POLIO-IND-MOTHER')),
          findsNothing);
      expect(find.text('8 months'), findsOneWidget);
      expect(find.text('4 years'), findsOneWidget);
    });

    testWidgets('delivering saves one record and marks the line done',
        (tester) async {
      await enrolEveryone();
      await open(tester);

      await tester.tap(deliverButton('POLIO', 'IND-BABY'));
      await tester.pumpAndSettle();
      await tester.enterText(
          find.byKey(const Key('integrated-comment')), 'took it well');
      await tester.tap(find.byKey(const Key('integrated-confirm')));
      await tester.pumpAndSettle();

      expect(data.taskRecords, hasLength(1));
      final task = data.taskRecords.single;
      expect(
        task.additionalFields!.fields
            .firstWhere((f) => f.key == 'interventionCode')
            .value,
        'POLIO',
      );
      expect(task.resources!.single.deliveryComment, 'took it well');
      expect(deliverButton('POLIO', 'IND-BABY'), findsNothing);
      expect(find.text('Delivered on 22 Dec 2026'), findsOneWidget);
      expect(find.text('Delivery recorded'), findsOneWidget);
      // The other lines are untouched.
      expect(deliverButton('POLIO', 'IND-CHILD'), findsOneWidget);
    });

    testWidgets('the quantity can be lowered but not raised above the plan',
        (tester) async {
      await enrolEveryone();
      await open(tester);

      await tester.tap(deliverButton('BEDNET', 'HH-DEVI'));
      await tester.pumpAndSettle();
      expect(find.text('3'), findsOneWidget);
      final plus = tester.widget<IconButton>(
          find.byKey(const Key('integrated-plus-PVAR-NET')));
      expect(plus.onPressed, isNull);

      await tester.tap(find.byKey(const Key('integrated-minus-PVAR-NET')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('integrated-confirm')));
      await tester.pumpAndSettle();

      expect(data.taskRecords.single.resources!.single.quantity, '2');
    });

    testWidgets('cancelling the sheet saves nothing', (tester) async {
      await enrolEveryone();
      await open(tester);

      await tester.tap(deliverButton('POLIO', 'IND-BABY'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();

      expect(data.taskRecords, isEmpty);
      expect(deliverButton('POLIO', 'IND-BABY'), findsOneWidget);
    });

    testWidgets('deliver-all records every due line and skips register-only',
        (tester) async {
      await enrolEveryone();
      await open(tester);

      expect(find.text('Deliver all due (3)'), findsOneWidget);
      await tester.tap(find.byKey(const Key('integrated-deliver-all')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('integrated-confirm-all')));
      await tester.pumpAndSettle();

      expect(data.taskRecords, hasLength(3));
      expect(
        data.taskRecords
            .map((t) => t.additionalFields!.fields
                .firstWhere((f) => f.key == 'interventionCode')
                .value)
            .toSet(),
        {'POLIO', 'BEDNET'},
      );
      expect(find.byKey(const Key('integrated-deliver-all')), findsNothing);
      expect(find.text('3 deliveries recorded'), findsOneWidget);
    });

    testWidgets('a family not in the campaign must be registered first',
        (tester) async {
      await open(tester);

      final button =
          tester.widget<DigitButton>(deliverButton('POLIO', 'IND-BABY'));
      expect(button.isDisabled, isTrue);
      expect(find.byKey(const Key('integrated-deliver-all')), findsNothing);

      await tester.tap(find.byKey(const Key('integrated-enrol')));
      await tester.pumpAndSettle();

      expect(data.enrolmentRecords, hasLength(3));
      expect(data.taskRecords, isEmpty);
      expect(find.byKey(const Key('integrated-enrol')), findsNothing);
      expect(
        tester
            .widget<DigitButton>(deliverButton('POLIO', 'IND-BABY'))
            .isDisabled,
        isFalse,
      );
    });

    testWidgets('a month later SMC has a button and December stays done',
        (tester) async {
      await enrolEveryone();
      final s = service();
      final visit = (await s.loadHousehold('HH-DEVI'))!;
      await s.recordDelivery(
        visit,
        visit.lines.firstWhere(
            (l) => l.intervention.code == 'POLIO' && l.subjectId == 'IND-BABY'),
        const DeliveryEntry(quantities: {'PVAR-OPV': 1}),
      );

      today = jan22;
      await open(tester);

      expect(deliverButton('SMC', 'IND-BABY'), findsOneWidget);
      expect(deliverButton('SMC', 'IND-CHILD'), findsOneWidget);
      expect(deliverButton('POLIO', 'IND-BABY'), findsNothing);
      expect(find.text('Delivered on 22 Dec 2026'), findsOneWidget);
    });

    testWidgets('after the end date nothing can be delivered any more',
        (tester) async {
      await enrolEveryone();
      final s = service();
      final visit = (await s.loadHousehold('HH-DEVI'))!;
      await s.recordDelivery(
        visit,
        visit.lines.firstWhere(
            (l) => l.intervention.code == 'POLIO' && l.subjectId == 'IND-BABY'),
        const DeliveryEntry(quantities: {'PVAR-OPV': 1}),
      );

      today = apr5;
      await open(tester);

      // What was given keeps its green tick.
      expect(find.text('Delivered on 22 Dec 2026'), findsOneWidget);
      // What was not given is closed, with no button anywhere.
      expect(find.text('Not delivered. Delivery closed on 31 Mar 2027'),
          findsNWidgets(4));
      expect(deliverButton('POLIO', 'IND-CHILD'), findsNothing);
      expect(deliverButton('SMC', 'IND-BABY'), findsNothing);
      expect(deliverButton('BEDNET', 'HH-DEVI'), findsNothing);
      expect(find.byKey(const Key('integrated-deliver-all')), findsNothing);
    });

    testWidgets('a missing family shows a message', (tester) async {
      await open(tester, 'NOPE');

      expect(
          find.text('This family is no longer on the device.'), findsOneWidget);
    });
  });
}
