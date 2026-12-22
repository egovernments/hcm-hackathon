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

void main() {
  final planner = VisitPlanner(sampleConfig());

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

  group('Rampur on 22 Dec: 4 deliveries, 3 active, 1 register-only', () {
    late List<VisitLine> lines;

    setUp(() {
      lines = planner.plan(
        household: deviFamily(),
        boundaryCodes: ['RAMPUR'],
        now: dec22,
      );
    });

    test('Vitamin A is not active, so it produces no line at all', () {
      expect(lines.where((l) => l.intervention.code == 'VITA'), isEmpty);
    });

    test('each active delivery has the right state for each person', () {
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

    test('register-only lines say when delivery opens', () {
      final smc = lines.firstWhere(
          (l) => l.intervention.code == 'SMC' && l.subjectId == 'IND-BABY');

      expect(smc.opensOn, DateTime(2027, 1, 22).millisecondsSinceEpoch);
    });

    test('bed nets: one per two people, rounded up, for the household', () {
      final nets = lines.firstWhere((l) => l.intervention.code == 'BEDNET');

      expect(nets.isHouseholdLevel, isTrue);
      expect(nets.products.single.quantity, 3);
      expect(nets.products.single.productVariantId, 'PVAR-NET');
    });

    test('SMC picks the product for each child\'s age band', () {
      String productFor(String id) => lines
          .firstWhere(
              (l) => l.intervention.code == 'SMC' && l.subjectId == id)
          .products
          .single
          .productVariantId;

      expect(productFor('IND-BABY'), 'PVAR-SPAQ-75');
      expect(productFor('IND-CHILD'), 'PVAR-SPAQ-150');
    });
  });

  group('recording a delivery', () {
    test('the delivered line becomes done; the others are untouched', () {
      final lines = planner.plan(
        household: deviFamily(),
        boundaryCodes: ['RAMPUR'],
        now: dec22,
        deliveries: [
          RecordedDelivery(
            interventionCode: 'POLIO',
            round: 1,
            subjectId: 'IND-BABY',
            deliveredAt: dec22.millisecondsSinceEpoch,
          ),
        ],
      );

      final byKey = statuses(lines);
      expect(byKey['POLIO IND-BABY'], VisitLineStatus.done);
      expect(byKey['POLIO IND-CHILD'], VisitLineStatus.due);
      expect(byKey['SMC IND-BABY'], VisitLineStatus.registeredOnly);
      expect(byKey['BEDNET HH-DEVI'], VisitLineStatus.due);
      expect(
        lines.firstWhere((l) => l.status == VisitLineStatus.done).deliveredOn,
        dec22.millisecondsSinceEpoch,
      );
    });

    test('a delivery for another intervention does not mark this one', () {
      final lines = planner.plan(
        household: deviFamily(),
        boundaryCodes: ['SITAPUR'],
        now: dec22,
        deliveries: [
          RecordedDelivery(
            interventionCode: 'VITA',
            round: 1,
            subjectId: 'IND-CHILD',
            deliveredAt: dec22.millisecondsSinceEpoch,
          ),
        ],
      );

      final byKey = statuses(lines);
      expect(byKey['VITA IND-CHILD'], VisitLineStatus.done);
      expect(byKey['POLIO IND-CHILD'], VisitLineStatus.due);
      expect(byKey['SMC IND-CHILD'], VisitLineStatus.due);
    });

    test('a household delivery is keyed on the household', () {
      final lines = planner.plan(
        household: deviFamily(),
        boundaryCodes: ['RAMPUR'],
        now: dec22,
        deliveries: [
          RecordedDelivery(
            interventionCode: 'BEDNET',
            round: 1,
            subjectId: 'HH-DEVI',
            deliveredAt: dec22.millisecondsSinceEpoch,
          ),
        ],
      );

      expect(statuses(lines)['BEDNET HH-DEVI'], VisitLineStatus.done);
    });
  });

  group('one month later', () {
    test('SMC opens by itself in Rampur and both children are due', () {
      final lines = planner.plan(
        household: deviFamily(),
        boundaryCodes: ['RAMPUR'],
        now: jan22,
      );

      final byKey = statuses(lines);
      expect(byKey['SMC IND-BABY'], VisitLineStatus.due);
      expect(byKey['SMC IND-CHILD'], VisitLineStatus.due);
    });

    test('the day before, it is still register-only', () {
      final lines = planner.plan(
        household: deviFamily(),
        boundaryCodes: ['RAMPUR'],
        now: DateTime(2027, 1, 21, 23, 59),
      );

      expect(statuses(lines)['SMC IND-BABY'], VisitLineStatus.registeredOnly);
    });

    test('eligibility is re-checked on the day: ages move people in and out',
        () {
      final family = VisitHousehold(
        id: 'HH-2',
        members: [
          // Two months old in December, three months on 22 Jan.
          VisitPerson(
            id: 'IND-NEWBORN',
            name: 'Newborn',
            dateOfBirth: DateTime(2026, 10, 20),
          ),
          // Turns five on 5 Jan 2027.
          VisitPerson(
            id: 'IND-ALMOST-FIVE',
            name: 'Almost five',
            dateOfBirth: DateTime(2022, 1, 5),
          ),
        ],
      );

      final inDecember = statuses(planner.plan(
        household: family,
        boundaryCodes: ['RAMPUR'],
        now: dec22,
      ));
      final inJanuary = statuses(planner.plan(
        household: family,
        boundaryCodes: ['RAMPUR'],
        now: jan22,
      ));

      expect(inDecember['SMC IND-NEWBORN'], VisitLineStatus.notEligible);
      expect(inDecember['SMC IND-ALMOST-FIVE'], VisitLineStatus.registeredOnly);
      expect(inJanuary['SMC IND-NEWBORN'], VisitLineStatus.due);
      expect(inJanuary['SMC IND-ALMOST-FIVE'], VisitLineStatus.notEligible);
    });

    test('a delivery already given stays done after the person ages out', () {
      final family = VisitHousehold(
        id: 'HH-2',
        members: [
          VisitPerson(
            id: 'IND-ALMOST-FIVE',
            name: 'Almost five',
            dateOfBirth: DateTime(2022, 1, 5),
          ),
        ],
      );

      final lines = planner.plan(
        household: family,
        boundaryCodes: ['RAMPUR'],
        now: jan22,
        deliveries: [
          RecordedDelivery(
            interventionCode: 'POLIO',
            round: 1,
            subjectId: 'IND-ALMOST-FIVE',
            deliveredAt: dec22.millisecondsSinceEpoch,
          ),
        ],
      );

      expect(statuses(lines)['POLIO IND-ALMOST-FIVE'], VisitLineStatus.done);
    });
  });

  group('other villages', () {
    test('Sitapur: all but bed nets, everything deliverable today', () {
      final byKey = statuses(planner.plan(
        household: deviFamily(),
        boundaryCodes: ['SITAPUR'],
        now: dec22,
      ));

      expect(byKey.keys.any((k) => k.startsWith('BEDNET')), isFalse);
      expect(byKey['POLIO IND-BABY'], VisitLineStatus.due);
      expect(byKey['SMC IND-BABY'], VisitLineStatus.due);
      expect(byKey['VITA IND-BABY'], VisitLineStatus.due);
      expect(byKey['VITA IND-MOTHER'], VisitLineStatus.notEligible);
    });

    test('Devgaon: only bed nets exist', () {
      final lines = planner.plan(
        household: deviFamily(),
        boundaryCodes: ['DEVGAON'],
        now: dec22,
      );

      expect(statuses(lines), {'BEDNET HH-DEVI': VisitLineStatus.due});
    });

    test('a village with no entry gets only the defaults', () {
      final lines = planner.plan(
        household: deviFamily(),
        boundaryCodes: ['SOMEWHERE_ELSE'],
        now: dec22,
      );

      expect(lines.map((l) => l.intervention.code).toSet(), {'POLIO'});
    });
  });

  group('every mode for one intervention', () {
    VisitPlanner plannerWith(Object setting) {
      final json = sampleConfigJson();
      json['villages'] = {
        'V': {'SMC': setting},
      };
      json['defaults'] = <String, dynamic>{};

      return VisitPlanner(IntegratedCampaignConfig.parse(json).config!);
    }

    VisitLineStatus? smcFor(Object setting, DateTime now) {
      final lines = plannerWith(setting).plan(
        household: deviFamily(),
        boundaryCodes: ['V'],
        now: now,
      );
      for (final line in lines) {
        if (line.intervention.code == 'SMC' && line.subjectId == 'IND-BABY') {
          return line.status;
        }
      }

      return null;
    }

    test('not active', () {
      expect(smcFor('NOT_ACTIVE', dec22), isNull);
    });

    test('register only with no date never opens', () {
      expect(smcFor('REGISTER_ONLY', dec22), VisitLineStatus.registeredOnly);
      expect(smcFor('REGISTER_ONLY', jan22), VisitLineStatus.registeredOnly);
    });

    test('register only with a date opens on it', () {
      const setting = {'mode': 'REGISTER_ONLY', 'deliverFrom': '2027-01-22'};

      expect(smcFor(setting, dec22), VisitLineStatus.registeredOnly);
      expect(smcFor(setting, jan22), VisitLineStatus.due);
    });

    test('register and deliver', () {
      expect(smcFor('REGISTER_AND_DELIVER', dec22), VisitLineStatus.due);
    });

    test('register and deliver with a future date waits for it', () {
      const setting = {
        'mode': 'REGISTER_AND_DELIVER',
        'deliverFrom': '2027-01-22',
      };

      expect(smcFor(setting, dec22), VisitLineStatus.registeredOnly);
      expect(smcFor(setting, jan22), VisitLineStatus.due);
    });
  });

  group('missing information', () {
    test('no date of birth: the line asks for it instead of guessing', () {
      const family = VisitHousehold(
        id: 'HH-3',
        members: [VisitPerson(id: 'IND-X', name: 'No DOB')],
      );

      final lines = planner.plan(
        household: family,
        boundaryCodes: ['RAMPUR'],
        now: dec22,
      );

      final polio = lines.firstWhere((l) => l.intervention.code == 'POLIO');
      expect(polio.status, VisitLineStatus.needsInfo);
      expect(polio.missingInfo, 'age');
      // Bed nets only need the member count, so they are unaffected.
      expect(
        lines.firstWhere((l) => l.intervention.code == 'BEDNET').status,
        VisitLineStatus.due,
      );
    });

    test('a household with no members still gets a household line', () {
      const family = VisitHousehold(id: 'HH-4', members: [], memberCount: 4);

      final lines = planner.plan(
        household: family,
        boundaryCodes: ['DEVGAON'],
        now: dec22,
      );

      expect(lines.single.products.single.quantity, 2);
    });
  });

  group('bed net quantity', () {
    int netsFor(int recorded, int registered) {
      final family = VisitHousehold(
        id: 'HH',
        memberCount: recorded,
        members: [
          for (var i = 0; i < registered; i++)
            VisitPerson(id: 'I$i', name: 'I$i'),
        ],
      );

      return planner
          .plan(household: family, boundaryCodes: ['DEVGAON'], now: dec22)
          .single
          .products
          .single
          .quantity;
    }

    test('rounds up', () {
      expect(netsFor(1, 1), 1);
      expect(netsFor(2, 2), 1);
      expect(netsFor(3, 3), 2);
      expect(netsFor(6, 6), 3);
      expect(netsFor(7, 7), 4);
    });

    test('uses the larger of the recorded count and the registered members',
        () {
      expect(netsFor(6, 1), 3);
      expect(netsFor(1, 5), 3);
    });
  });

  group('rounds', () {
    VisitPlanner roundsPlanner({Object village = 'REGISTER_AND_DELIVER'}) {
      return VisitPlanner(IntegratedCampaignConfig.parse({
        'interventions': [
          {
            'code': 'SMC',
            'target': 'INDIVIDUAL',
            'doseCriteria': [
              {
                'condition': 'age<60',
                'ProductVariants': [
                  {'productVariantId': 'P'},
                ],
              },
            ],
            'rounds': [
              {'id': 1, 'startDate': '2027-01-10', 'endDate': '2027-01-14'},
              {'id': 2, 'startDate': '2027-02-10', 'endDate': '2027-02-14'},
            ],
          },
        ],
        'villages': {
          'V': {'SMC': village},
        },
      }).config!);
    }

    const family = VisitHousehold(id: 'HH', members: []);
    VisitHousehold withChild() => VisitHousehold(
          id: family.id,
          members: [
            VisitPerson(
              id: 'C',
              name: 'Child',
              dateOfBirth: DateTime(2025, 6, 1),
            ),
          ],
        );

    VisitLine lineAt(DateTime now,
        {VisitPlanner? using, List<RecordedDelivery> deliveries = const []}) {
      return (using ?? roundsPlanner())
          .plan(
            household: withChild(),
            boundaryCodes: ['V'],
            now: now,
            deliveries: deliveries,
          )
          .single;
    }

    test('before the first round: closed, opening on its start', () {
      final line = lineAt(DateTime(2027, 1, 5));

      expect(line.status, VisitLineStatus.roundClosed);
      expect(line.round, 1);
      expect(line.opensOn, DateTime(2027, 1, 10).millisecondsSinceEpoch);
    });

    test('during round 1: due for round 1', () {
      final line = lineAt(DateTime(2027, 1, 12));

      expect(line.status, VisitLineStatus.due);
      expect(line.round, 1);
    });

    test('between rounds: closed, pointing at round 2', () {
      final line = lineAt(DateTime(2027, 1, 20));

      expect(line.status, VisitLineStatus.roundClosed);
      expect(line.round, 2);
      expect(line.opensOn, DateTime(2027, 2, 10).millisecondsSinceEpoch);
    });

    test('a round 1 delivery does not count for round 2', () {
      final round1 = RecordedDelivery(
        interventionCode: 'SMC',
        round: 1,
        subjectId: 'C',
        deliveredAt: DateTime(2027, 1, 12).millisecondsSinceEpoch,
      );

      expect(
        lineAt(DateTime(2027, 1, 13), deliveries: [round1]).status,
        VisitLineStatus.done,
      );
      final inRound2 = lineAt(DateTime(2027, 2, 11), deliveries: [round1]);
      expect(inRound2.status, VisitLineStatus.due);
      expect(inRound2.round, 2);
    });

    test('after the last round: closed with no opening date', () {
      final line = lineAt(DateTime(2027, 3, 1));

      expect(line.status, VisitLineStatus.roundClosed);
      expect(line.opensOn, isNull);
    });

    test('register-only village: waits for the later of date and round', () {
      final line = lineAt(
        DateTime(2027, 1, 12),
        using: roundsPlanner(village: {
          'mode': 'REGISTER_ONLY',
          'deliverFrom': '2027-02-01',
        }),
      );

      // Round 1 is running, but the village has not opened yet.
      expect(line.status, VisitLineStatus.registeredOnly);
      expect(line.opensOn, DateTime(2027, 2, 1).millisecondsSinceEpoch);
    });
  });

  group('broken rules', () {
    test('a condition that does not parse never makes anyone eligible', () {
      final json = sampleConfigJson();
      ((json['interventions'] as List).first as Map)['doseCriteria'] = [
        {
          'condition': 'age << 60',
          'ProductVariants': [
            {'productVariantId': 'P'},
          ],
        },
      ];
      final broken = VisitPlanner(IntegratedCampaignConfig.parse(json).config!);

      final lines = broken.plan(
        household: deviFamily(),
        boundaryCodes: ['RAMPUR'],
        now: dec22,
      );

      expect(
        lines.where((l) => l.intervention.code == 'POLIO').map((l) => l.status),
        everyElement(VisitLineStatus.notEligible),
      );
      expect(broken.checkConditions().single, contains('not valid'));
    });

    test('unknown variables and person rules on households are flagged', () {
      final json = sampleConfigJson();
      final interventions = json['interventions'] as List;
      (interventions[0] as Map)['doseCriteria'][0]['condition'] = 'weight>10';
      (interventions[2] as Map)['doseCriteria'][0]['condition'] = 'age<60';
      final checked =
          VisitPlanner(IntegratedCampaignConfig.parse(json).config!)
              .checkConditions();

      expect(checked, hasLength(2));
      expect(checked[0], contains('weight'));
      expect(checked[1], contains('household-level'));
    });

    test('the sample config has no rule problems', () {
      expect(planner.checkConditions(), isEmpty);
    });
  });

  group('village summary', () {
    test('counts per delivery and a combined figure that skips waiting ones',
        () {
      final second = VisitHousehold(
        id: 'HH-B',
        memberCount: 2,
        members: [
          VisitPerson(
            id: 'IND-B1',
            name: 'B1',
            dateOfBirth: DateTime(2024, 6, 1),
          ),
        ],
      );
      final deliveries = [
        RecordedDelivery(
          interventionCode: 'POLIO',
          round: 1,
          subjectId: 'IND-BABY',
          deliveredAt: dec22.millisecondsSinceEpoch,
        ),
        RecordedDelivery(
          interventionCode: 'BEDNET',
          round: 1,
          subjectId: 'HH-DEVI',
          deliveredAt: dec22.millisecondsSinceEpoch,
        ),
      ];

      final summary = planner.summarise(
        boundaryCodes: ['RAMPUR'],
        householdLines: [
          for (final household in [deviFamily(), second])
            planner.plan(
              household: household,
              boundaryCodes: ['RAMPUR'],
              now: dec22,
              deliveries: deliveries,
            ),
        ],
      );

      InterventionTally tally(String code) =>
          summary.tallies.firstWhere((t) => t.intervention.code == code);

      expect(summary.tallies.map((t) => t.intervention.code),
          ['POLIO', 'SMC', 'BEDNET']);
      // Polio: three eligible children, one delivered.
      expect(tally('POLIO').registered, 3);
      expect(tally('POLIO').delivered, 1);
      expect(tally('POLIO').due, 2);
      // SMC: three registered, all waiting for 22 Jan.
      expect(tally('SMC').registered, 3);
      expect(tally('SMC').waiting, 3);
      expect(tally('SMC').due, 0);
      expect(tally('SMC').opensOn,
          DateTime(2027, 1, 22).millisecondsSinceEpoch);
      // Bed nets: two households, one delivered.
      expect(tally('BEDNET').registered, 2);
      expect(tally('BEDNET').delivered, 1);
      // Combined: 2 delivered of 5 deliverable. SMC is not in either number.
      expect(summary.combinedDelivered, 2);
      expect(summary.combinedDeliverable, 5);
      expect(summary.combinedCoverage, closeTo(0.4, 0.0001));
    });

    test('no coverage figure when nothing is deliverable yet', () {
      final summary = planner.summarise(
        boundaryCodes: ['RAMPUR'],
        householdLines: const [],
      );

      expect(summary.combinedCoverage, isNull);
    });
  });
}
