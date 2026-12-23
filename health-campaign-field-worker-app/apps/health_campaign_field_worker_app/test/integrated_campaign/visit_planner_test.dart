import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/visit_planner.dart';

import 'fixtures.dart';

/// The Devi family: five people, children aged 8 months and 4 years.
VisitHousehold deviFamily() => VisitHousehold(
      id: 'HH-DEVI',
      label: 'Devi',
      memberCount: 5,
      members: [
        VisitPerson(
          id: 'IND-MOTHER',
          name: 'Sunita Devi',
          dateOfBirth: DateTime(1996, 5, 1),
          gender: 'FEMALE',
          isHead: true,
        ),
        VisitPerson(
          id: 'IND-BABY',
          name: 'Baby Devi',
          dateOfBirth: DateTime(2026, 4, 10),
          gender: 'FEMALE',
        ),
        VisitPerson(
          id: 'IND-CHILD',
          name: 'Ravi Devi',
          dateOfBirth: DateTime(2022, 11, 30),
          gender: 'MALE',
        ),
      ],
    );

/// "CODE subjectId" to status, for compact assertions.
Map<String, VisitLineStatus> statuses(List<VisitLine> lines) => {
      for (final line in lines)
        '${line.intervention.code} ${line.subjectId}': line.status,
    };

RecordedDelivery delivered(String code, String subjectId, DateTime at) =>
    RecordedDelivery(
      interventionCode: code,
      round: 1,
      subjectId: subjectId,
      deliveredAt: at.millisecondsSinceEpoch,
    );

void main() {
  final planner = VisitPlanner(sampleConfig());

  VisitLine lineOf(List<VisitLine> lines, String code, String subjectId) =>
      lines.firstWhere(
          (l) => l.intervention.code == code && l.subjectId == subjectId);

  group('age', () {
    test('completed months, counting the day of the month', () {
      final person = VisitPerson(
        id: 'p',
        name: 'p',
        dateOfBirth: DateTime(2026, 4, 10),
      );

      expect(person.ageInMonthsAt(DateTime(2026, 12, 22)), 8);
      expect(person.ageInMonthsAt(DateTime(2026, 12, 9)), 7);
      expect(person.ageInMonthsAt(DateTime(2026, 12, 10)), 8);
      expect(person.ageInMonthsAt(DateTime(2026, 4, 1)), 0);
    });

    test('unknown without a date of birth', () {
      const person = VisitPerson(id: 'p', name: 'p');

      expect(person.ageInMonthsAt(dec22), isNull);
    });
  });

  group('Rampur on 22 Dec: Polio and Bed nets live, SMC not started', () {
    late List<VisitLine> lines;

    setUp(() {
      lines = planner.plan(household: deviFamily(), now: dec22);
    });

    test('a delivery that is not in the list produces no line at all', () {
      expect(lines.where((l) => l.intervention.code == 'VITA'), isEmpty);
    });

    test('each delivery has the right state for each person', () {
      expect(statuses(lines), {
        'POLIO IND-MOTHER': VisitLineStatus.notEligible,
        'POLIO IND-BABY': VisitLineStatus.due,
        'POLIO IND-CHILD': VisitLineStatus.due,
        'SMC IND-MOTHER': VisitLineStatus.notEligible,
        'SMC IND-BABY': VisitLineStatus.registeredOnly,
        'SMC IND-CHILD': VisitLineStatus.registeredOnly,
        'BEDNET HH-DEVI': VisitLineStatus.due,
      });
    });

    test('a line that has not started says when delivery starts', () {
      expect(lineOf(lines, 'SMC', 'IND-BABY').opensOn,
          DateTime(2027, 1, 22).millisecondsSinceEpoch);
    });

    test('a line that has not started still shows what will be given', () {
      expect(
        lineOf(lines, 'SMC', 'IND-BABY').products.single.productVariantId,
        'PVAR-SPAQ-75',
      );
    });

    test('bed nets: one per two people, rounded up, for the household', () {
      final nets = lineOf(lines, 'BEDNET', 'HH-DEVI');

      expect(nets.isHouseholdLevel, isTrue);
      expect(nets.products.single.quantity, 3);
      expect(nets.products.single.productVariantId, 'PVAR-NET');
    });

    test('SMC picks the product for each child\'s age band', () {
      expect(
        lineOf(lines, 'SMC', 'IND-BABY').products.single.productVariantId,
        'PVAR-SPAQ-75',
      );
      expect(
        lineOf(lines, 'SMC', 'IND-CHILD').products.single.productVariantId,
        'PVAR-SPAQ-150',
      );
    });
  });

  group('the start date', () {
    test('the day before, the line is still waiting', () {
      final lines = planner.plan(
        household: deviFamily(),
        now: DateTime(2027, 1, 21, 23, 59),
      );

      expect(lineOf(lines, 'SMC', 'IND-CHILD').status,
          VisitLineStatus.registeredOnly);
    });

    test('on the start date the line becomes due by itself', () {
      final lines = planner.plan(household: deviFamily(), now: jan22);

      expect(lineOf(lines, 'SMC', 'IND-CHILD').status, VisitLineStatus.due);
      expect(lineOf(lines, 'SMC', 'IND-BABY').status, VisitLineStatus.due);
    });

    test('a child who ages into another band gets that band\'s product', () {
      // Baby Devi turns 12 months on 10 Apr 2027; SMC has ended by then, so
      // move the family to a config with no end date.
      final json = sampleConfigJson();
      (json[1] as Map<String, dynamic>).remove('endDate');
      final open = VisitPlanner(IntegratedCampaignConfig.parse(json).config!);
      final lines =
          open.plan(household: deviFamily(), now: DateTime(2027, 4, 11));

      expect(
        lineOf(lines, 'SMC', 'IND-BABY').products.single.productVariantId,
        'PVAR-SPAQ-150',
      );
    });
  });

  group('the end date', () {
    test('on the end date delivery is still possible', () {
      final lines = planner.plan(
        household: deviFamily(),
        now: DateTime(2027, 3, 31, 18),
      );

      expect(lineOf(lines, 'POLIO', 'IND-BABY').status, VisitLineStatus.due);
      expect(lineOf(lines, 'SMC', 'IND-BABY').status, VisitLineStatus.due);
    });

    test('after it, an undelivered line is closed and says since when', () {
      final lines = planner.plan(household: deviFamily(), now: apr5);
      final polio = lineOf(lines, 'POLIO', 'IND-BABY');

      expect(polio.status, VisitLineStatus.closed);
      expect(polio.closedOn,
          DateTime(2027, 3, 31, 23, 59, 59).millisecondsSinceEpoch);
      expect(polio.products, isEmpty);
      expect(lineOf(lines, 'BEDNET', 'HH-DEVI').status, VisitLineStatus.closed);
    });

    test('after it, what was delivered is still done', () {
      final lines = planner.plan(
        household: deviFamily(),
        now: apr5,
        deliveries: [delivered('POLIO', 'IND-BABY', dec22)],
      );

      expect(lineOf(lines, 'POLIO', 'IND-BABY').status, VisitLineStatus.done);
      expect(
          lineOf(lines, 'POLIO', 'IND-CHILD').status, VisitLineStatus.closed);
    });

    test('someone not eligible stays not eligible, not closed', () {
      final lines = planner.plan(household: deviFamily(), now: apr5);

      expect(lineOf(lines, 'POLIO', 'IND-MOTHER').status,
          VisitLineStatus.notEligible);
    });
  });

  group('recording a delivery', () {
    test('the delivered line becomes done; the others are untouched', () {
      final lines = planner.plan(
        household: deviFamily(),
        now: dec22,
        deliveries: [delivered('POLIO', 'IND-BABY', dec22)],
      );

      final byKey = statuses(lines);
      expect(byKey['POLIO IND-BABY'], VisitLineStatus.done);
      expect(byKey['POLIO IND-CHILD'], VisitLineStatus.due);
      expect(byKey['SMC IND-BABY'], VisitLineStatus.registeredOnly);
      expect(byKey['BEDNET HH-DEVI'], VisitLineStatus.due);
      expect(lineOf(lines, 'POLIO', 'IND-BABY').deliveredOn,
          dec22.millisecondsSinceEpoch);
    });

    test('December deliveries stay done in January', () {
      final lines = planner.plan(
        household: deviFamily(),
        now: jan22,
        deliveries: [
          delivered('POLIO', 'IND-BABY', dec22),
          delivered('BEDNET', 'HH-DEVI', dec22),
        ],
      );

      final byKey = statuses(lines);
      expect(byKey['POLIO IND-BABY'], VisitLineStatus.done);
      expect(byKey['BEDNET HH-DEVI'], VisitLineStatus.done);
      expect(byKey['SMC IND-BABY'], VisitLineStatus.due);
    });

    test('a delivery of another type or person does not count', () {
      final lines = planner.plan(
        household: deviFamily(),
        now: dec22,
        deliveries: [
          delivered('VITA', 'IND-BABY', dec22),
          delivered('POLIO', 'SOMEONE-ELSE', dec22),
        ],
      );

      expect(lineOf(lines, 'POLIO', 'IND-BABY').status, VisitLineStatus.due);
    });

    test('a household delivery does not mark its members', () {
      final lines = planner.plan(
        household: deviFamily(),
        now: dec22,
        deliveries: [delivered('BEDNET', 'HH-DEVI', dec22)],
      );

      expect(lineOf(lines, 'BEDNET', 'HH-DEVI').status, VisitLineStatus.done);
      expect(lineOf(lines, 'POLIO', 'IND-BABY').status, VisitLineStatus.due);
    });

    test('someone who has aged out keeps the green tick', () {
      // Ravi turns 5 on 30 Nov 2027. Use a config without an end date.
      final json = sampleConfigJson();
      (json[0] as Map<String, dynamic>).remove('endDate');
      final open = VisitPlanner(IntegratedCampaignConfig.parse(json).config!);
      final later = DateTime(2028, 1, 1);

      final withDelivery = open.plan(
        household: deviFamily(),
        now: later,
        deliveries: [delivered('POLIO', 'IND-CHILD', dec22)],
      );
      final without = open.plan(household: deviFamily(), now: later);

      expect(lineOf(withDelivery, 'POLIO', 'IND-CHILD').status,
          VisitLineStatus.done);
      expect(lineOf(without, 'POLIO', 'IND-CHILD').status,
          VisitLineStatus.notEligible);
    });

    test('with two records the latest date is shown', () {
      final lines = planner.plan(
        household: deviFamily(),
        now: jan22,
        deliveries: [
          delivered('POLIO', 'IND-BABY', dec22),
          delivered('POLIO', 'IND-BABY', jan22),
        ],
      );

      expect(lineOf(lines, 'POLIO', 'IND-BABY').deliveredOn,
          jan22.millisecondsSinceEpoch);
    });
  });

  group('missing details', () {
    test('no date of birth: flagged, never guessed', () {
      final lines = planner.plan(
        household: const VisitHousehold(
          id: 'HH',
          memberCount: 2,
          members: [VisitPerson(id: 'X', name: 'No Birthday')],
        ),
        now: dec22,
      );

      final polio = lineOf(lines, 'POLIO', 'X');
      expect(polio.status, VisitLineStatus.needsInfo);
      expect(polio.missingInfo, 'age');
      expect(lineOf(lines, 'SMC', 'X').status, VisitLineStatus.needsInfo);
      // Bed nets only need the member count.
      expect(lineOf(lines, 'BEDNET', 'HH').status, VisitLineStatus.due);
    });

    test('a household with no members listed still gets its nets', () {
      final lines = planner.plan(
        household: const VisitHousehold(id: 'HH', memberCount: 4, members: []),
        now: dec22,
      );

      expect(lines.single.intervention.code, 'BEDNET');
      expect(lines.single.products.single.quantity, 2);
    });

    test('the larger of recorded and listed members is used', () {
      const recordedLow = VisitHousehold(
        id: 'HH',
        memberCount: 1,
        members: [
          VisitPerson(id: 'A', name: 'A'),
          VisitPerson(id: 'B', name: 'B'),
          VisitPerson(id: 'C', name: 'C'),
        ],
      );

      expect(recordedLow.effectiveMemberCount, 3);
      expect(
        lineOf(planner.plan(household: recordedLow, now: dec22), 'BEDNET', 'HH')
            .products
            .single
            .quantity,
        2,
      );
    });
  });

  group('checking the rules', () {
    test('the sample has nothing to report', () {
      expect(planner.checkConditions(), isEmpty);
    });

    IntegratedCampaignConfig withCondition(int index, String condition) {
      final json = sampleConfigJson();
      final criteria = (json[index] as Map<String, dynamic>)['doseCriteria']
          as List<dynamic>;
      (criteria.first as Map<String, dynamic>)['condition'] = condition;

      return IntegratedCampaignConfig.parse(json).config!;
    }

    test('a rule that cannot be read is reported and makes nobody eligible',
        () {
      final broken = VisitPlanner(withCondition(0, 'age <'));

      expect(broken.checkConditions().single, contains('POLIO'));
      expect(
        lineOf(broken.plan(household: deviFamily(), now: dec22), 'POLIO',
                'IND-BABY')
            .status,
        VisitLineStatus.notEligible,
      );
    });

    test('an undecided rule is not skipped for a later one', () {
      final json = sampleConfigJson();
      final criteria =
          (json[0] as Map<String, dynamic>)['doseCriteria'] as List<dynamic>;
      criteria.insert(0, {
        ...criteria.first as Map<String, dynamic>,
        'condition': 'isPregnant==true',
      });
      final undecided =
          VisitPlanner(IntegratedCampaignConfig.parse(json).config!);
      final line = lineOf(undecided.plan(household: deviFamily(), now: dec22),
          'POLIO', 'IND-BABY');

      expect(line.status, VisitLineStatus.needsInfo);
      expect(line.missingInfo, 'isPregnant');
    });

    test('an unknown name is reported', () {
      expect(
        VisitPlanner(withCondition(0, 'weight<10')).checkConditions().single,
        contains('weight'),
      );
    });

    test('a household delivery that asks for a person\'s age is reported', () {
      expect(
        VisitPlanner(withCondition(2, 'age<60')).checkConditions().single,
        contains('household-level'),
      );
    });
  });

  group('village totals', () {
    VillageSummary summaryAt(
      DateTime now, [
      List<RecordedDelivery> deliveries = const [],
    ]) =>
        planner.summarise(householdLines: [
          planner.plan(
              household: deviFamily(), now: now, deliveries: deliveries),
        ]);

    InterventionTally tally(VillageSummary summary, String code) =>
        summary.tallies.firstWhere((t) => t.intervention.code == code);

    test('one row per delivery of the project, in order', () {
      expect(summaryAt(dec22).tallies.map((t) => t.intervention.code),
          ['POLIO', 'SMC', 'BEDNET']);
    });

    test('due, waiting and delivered are counted per delivery', () {
      final summary = summaryAt(dec22, [delivered('POLIO', 'IND-BABY', dec22)]);

      expect(tally(summary, 'POLIO').delivered, 1);
      expect(tally(summary, 'POLIO').due, 1);
      expect(tally(summary, 'SMC').waiting, 2);
      expect(tally(summary, 'SMC').due, 0);
      expect(tally(summary, 'BEDNET').due, 1);
    });

    test('a delivery that has not started does not lower the coverage', () {
      final summary = summaryAt(dec22, [
        delivered('POLIO', 'IND-BABY', dec22),
        delivered('POLIO', 'IND-CHILD', dec22),
        delivered('BEDNET', 'HH-DEVI', dec22),
      ]);

      expect(summary.combinedDelivered, 3);
      expect(summary.combinedDeliverable, 3);
      expect(summary.combinedCoverage, 1.0);
    });

    test('once it starts, it counts', () {
      final summary = summaryAt(jan22, [
        delivered('POLIO', 'IND-BABY', dec22),
        delivered('POLIO', 'IND-CHILD', dec22),
        delivered('BEDNET', 'HH-DEVI', dec22),
      ]);

      expect(summary.combinedDelivered, 3);
      expect(summary.combinedDeliverable, 5);
    });

    test('after the end date the undelivered are counted as missed', () {
      final summary = summaryAt(apr5, [delivered('POLIO', 'IND-BABY', dec22)]);

      expect(tally(summary, 'POLIO').delivered, 1);
      expect(tally(summary, 'POLIO').missed, 1);
      expect(tally(summary, 'POLIO').due, 0);
      expect(tally(summary, 'SMC').missed, 2);
    });

    test('nothing deliverable gives no coverage figure', () {
      final onlySmc = VisitPlanner(
        IntegratedCampaignConfig.parse([sampleConfigJson()[1]]).config!,
      );
      final summary = onlySmc.summarise(householdLines: [
        onlySmc.plan(household: deviFamily(), now: dec22),
      ]);

      expect(summary.combinedCoverage, isNull);
    });
  });
}
