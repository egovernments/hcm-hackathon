import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';

import 'fixtures.dart';

void main() {
  Map<String, dynamic> first(List<dynamic> list) =>
      list.first as Map<String, dynamic>;

  group('reading the list', () {
    test('every intervention is read, in order', () {
      final result = IntegratedCampaignConfig.parse(sampleConfigJson());

      expect(result.problems, isEmpty);
      expect(result.config!.interventions.map((e) => e.code),
          ['POLIO', 'SMC', 'BEDNET']);
      expect(result.config!.intervention('SMC')!.name, 'SMC');
      expect(result.config!.intervention('VITA'), isNull);
    });

    test('beneficiaryType says who receives it', () {
      final config = sampleConfig();

      expect(
          config.intervention('POLIO')!.target, InterventionTarget.individual);
      expect(
          config.intervention('BEDNET')!.target, InterventionTarget.household);
    });

    test('rules, products and perMembers are read', () {
      final config = sampleConfig();
      final smc = config.intervention('SMC')!;
      final nets = config.intervention('BEDNET')!;

      expect(smc.criteria.map((c) => c.condition), ['3<=age<12', '12<=age<60']);
      expect(
          smc.criteria.last.products.single.productVariantId, 'PVAR-SPAQ-150');
      expect(nets.criteria.single.perMembers, 2);
    });

    test('the list is also found inside an object', () {
      final result = IntegratedCampaignConfig.parse(
        {'interventions': sampleConfigJson()},
      );

      expect(result.config!.interventions, hasLength(3));
    });

    test('nothing gives nothing, without a complaint', () {
      final result = IntegratedCampaignConfig.parse(null);

      expect(result.isUsable, isFalse);
      expect(result.problems, isEmpty);
    });

    test('an empty list or the wrong shape is not usable', () {
      expect(IntegratedCampaignConfig.parse(<dynamic>[]).isUsable, isFalse);
      expect(IntegratedCampaignConfig.parse('POLIO').isUsable, isFalse);
      expect(
        IntegratedCampaignConfig.parse(<String, dynamic>{}).problems,
        isNotEmpty,
      );
    });

    test('writing it back gives the same list', () {
      final again =
          IntegratedCampaignConfig.parse(sampleConfig().toJson()).config!;

      expect(
          again.interventions.map((e) => e.code), ['POLIO', 'SMC', 'BEDNET']);
      expect(again.intervention('SMC')!.startDate,
          sampleConfig().intervention('SMC')!.startDate);
      expect(again.intervention('BEDNET')!.criteria.single.perMembers, 2);
    });
  });

  group('dates', () {
    test('numbers are taken as they are', () {
      final polio = sampleConfig().intervention('POLIO')!;

      expect(polio.startDate, DateTime(2026, 12, 1).millisecondsSinceEpoch);
      expect(polio.endDate,
          DateTime(2027, 3, 31, 23, 59, 59).millisecondsSinceEpoch);
    });

    test('a text start date is the start of that day', () {
      expect(sampleConfig().intervention('SMC')!.startDate,
          DateTime(2027, 1, 22).millisecondsSinceEpoch);
    });

    test('a text end date runs to the end of that day', () {
      expect(
        sampleConfig().intervention('SMC')!.endDate,
        DateTime(2027, 3, 31, 23, 59, 59, 999).millisecondsSinceEpoch,
      );
    });

    test('before the start date it is upcoming', () {
      final smc = sampleConfig().intervention('SMC')!;

      expect(smc.phaseAt(dec22.millisecondsSinceEpoch),
          InterventionPhase.upcoming);
      expect(
        smc.phaseAt(DateTime(2027, 1, 21, 23, 59).millisecondsSinceEpoch),
        InterventionPhase.upcoming,
      );
    });

    test('from the first moment of the start date it is live', () {
      final smc = sampleConfig().intervention('SMC')!;

      expect(smc.phaseAt(DateTime(2027, 1, 22).millisecondsSinceEpoch),
          InterventionPhase.live);
      expect(smc.phaseAt(jan22.millisecondsSinceEpoch), InterventionPhase.live);
    });

    test('it stays live through the whole end date, then closes', () {
      final smc = sampleConfig().intervention('SMC')!;

      expect(
        smc.phaseAt(DateTime(2027, 3, 31, 22).millisecondsSinceEpoch),
        InterventionPhase.live,
      );
      expect(
        smc.phaseAt(DateTime(2027, 4, 1, 0, 0, 1).millisecondsSinceEpoch),
        InterventionPhase.closed,
      );
      expect(
          smc.phaseAt(apr5.millisecondsSinceEpoch), InterventionPhase.closed);
    });

    test('without a start date it is live from the beginning', () {
      final json = sampleConfigJson();
      first(json).remove('startDate');
      final polio =
          IntegratedCampaignConfig.parse(json).config!.interventions.first;

      expect(polio.phaseAt(0), InterventionPhase.live);
      expect(
          polio.phaseAt(apr5.millisecondsSinceEpoch), InterventionPhase.closed);
    });

    test('without an end date it never closes', () {
      final json = sampleConfigJson();
      first(json).remove('endDate');
      final polio =
          IntegratedCampaignConfig.parse(json).config!.interventions.first;

      expect(
        polio.phaseAt(DateTime(2040).millisecondsSinceEpoch),
        InterventionPhase.live,
      );
    });
  });

  group('mistakes in the list', () {
    IntegratedConfigParseResult parseWith(
      void Function(Map<String, dynamic> polio) change,
    ) {
      final json = sampleConfigJson();
      change(first(json));

      return IntegratedCampaignConfig.parse(json);
    }

    void expectPolioSkipped(IntegratedConfigParseResult result, String hint) {
      expect(
          result.config!.interventions.map((e) => e.code), ['SMC', 'BEDNET']);
      expect(result.problems.join('\n'), contains(hint));
    }

    test('one bad entry is skipped and the rest still work', () {
      expectPolioSkipped(parseWith((p) => p.remove('code')), 'code');
    });

    test('a missing or unknown beneficiaryType skips the entry', () {
      expectPolioSkipped(
          parseWith((p) => p.remove('beneficiaryType')), 'beneficiaryType');
      expectPolioSkipped(parseWith((p) => p['beneficiaryType'] = 'VILLAGE'),
          'beneficiaryType');
    });

    test('an unreadable date skips the entry instead of opening delivery', () {
      expectPolioSkipped(
          parseWith((p) => p['startDate'] = 'next week'), 'startDate');
      expectPolioSkipped(parseWith((p) => p['endDate'] = 'soon'), 'endDate');
    });

    test('a mistyped date skips the entry instead of opening delivery', () {
      for (final slip in [
        '20270122', // no dashes
        1801000000, // seconds, not milliseconds
        '2027-02-31',
        '2027-13-01',
      ]) {
        expectPolioSkipped(
            parseWith((p) => p['startDate'] = slip), 'startDate');
      }
    });

    test('perMembers does not multiply a dose given per person', () {
      final result = parseWith((p) {
        final rule = (p['doseCriteria'] as List<dynamic>).first;
        (rule as Map<String, dynamic>)['perMembers'] = 2;
      });

      expect(result.config!.intervention('POLIO')!.criteria.single.perMembers,
          isNull);
      expect(result.problems.single, contains('perMembers'));
    });

    test('an end date before the start date skips the entry', () {
      expectPolioSkipped(
        parseWith((p) {
          p['startDate'] = '2027-02-01';
          p['endDate'] = '2027-01-01';
        }),
        'before',
      );
    });

    test('no rules or no products skips the entry', () {
      expectPolioSkipped(
          parseWith((p) => p['doseCriteria'] = <dynamic>[]), 'doseCriteria');
      expectPolioSkipped(
        parseWith((p) => p['doseCriteria'] = [
              {'condition': 'age<60', 'ProductVariants': <dynamic>[]},
            ]),
        'ProductVariants',
      );
    });

    test('a code used twice keeps the first', () {
      final json = sampleConfigJson();
      json.add({...first(json), 'name': 'Polio again'});
      final result = IntegratedCampaignConfig.parse(json);

      expect(result.config!.interventions, hasLength(3));
      expect(result.config!.intervention('POLIO')!.name, 'Polio');
      expect(result.problems.single, contains('more than once'));
    });

    test('a missing name falls back to the code', () {
      final result = parseWith((p) => p.remove('name'));

      expect(result.config!.intervention('POLIO')!.name, 'POLIO');
    });

    test('a quantity below one becomes one', () {
      final result = parseWith((p) {
        final criteria = p['doseCriteria'] as List<dynamic>;
        final rule = criteria.first as Map<String, dynamic>;
        final products = rule['ProductVariants'] as List<dynamic>;
        (products.first as Map<String, dynamic>)['quantity'] = 0;
      });

      expect(
        result.config!
            .intervention('POLIO')!
            .criteria
            .single
            .products
            .single
            .quantity,
        1,
      );
    });

    test('when every entry is bad nothing is usable', () {
      final result = IntegratedCampaignConfig.parse([
        {'name': 'no code'},
        'not an object',
      ]);

      expect(result.isUsable, isFalse);
      expect(result.problems, hasLength(2));
    });
  });

  group('the campaign an entry came from', () {
    test('a list from the server has none', () {
      final config = IntegratedCampaignConfig.parse(sampleConfigJson()).config!;

      expect(
          config.interventions.map((e) => e.projectId), everyElement(isNull));
      expect(config.toJson().first.containsKey('projectId'), isFalse);
    });

    test('a list merged on the phone keeps it when stored and read again', () {
      final json = sampleConfigJson();
      first(json)
        ..['projectId'] = 'P-MALARIA'
        ..['projectName'] = 'Malaria Campaign';

      final polio = IntegratedCampaignConfig.parse(
        IntegratedCampaignConfig.parse(json).config!.toJson(),
      ).config!.intervention('POLIO')!;

      expect(polio.projectId, 'P-MALARIA');
      expect(polio.projectName, 'Malaria Campaign');
    });

    test('a blank value counts as none', () {
      final json = sampleConfigJson();
      first(json)['projectId'] = '  ';

      expect(
        IntegratedCampaignConfig.parse(json)
            .config!
            .intervention('POLIO')!
            .projectId,
        isNull,
      );
    });
  });
}
