import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';

import 'fixtures.dart';

void main() {
  group('parse', () {
    test('the sample config parses with no problems', () {
      final result = IntegratedCampaignConfig.parse(sampleConfigJson());

      expect(result.problems, isEmpty);
      expect(result.isUsable, isTrue);
      final config = result.config!;
      expect(config.interventions.map((e) => e.code),
          ['POLIO', 'SMC', 'BEDNET', 'VITA']);
      expect(config.intervention('BEDNET')!.target,
          InterventionTarget.household);
      expect(config.intervention('BEDNET')!.criteria.single.perMembers, 2);
      expect(config.intervention('SMC')!.criteria, hasLength(2));
    });

    test('a missing block is not an error', () {
      final result = IntegratedCampaignConfig.parse(null);

      expect(result.config, isNull);
      expect(result.problems, isEmpty);
    });

    test('a block that is not an object is reported', () {
      final result = IntegratedCampaignConfig.parse('nope');

      expect(result.config, isNull);
      expect(result.problems, isNotEmpty);
    });

    test('no interventions means no usable config', () {
      final result = IntegratedCampaignConfig.parse({'interventions': []});

      expect(result.config, isNull);
      expect(result.problems.single, contains('interventions'));
    });

    test('a bad intervention is skipped and the rest is kept', () {
      final json = sampleConfigJson();
      (json['interventions'] as List).add({'code': 'BROKEN'});

      final result = IntegratedCampaignConfig.parse(json);

      expect(result.config!.interventions, hasLength(4));
      expect(result.problems.single, contains('BROKEN'));
    });

    test('a duplicate code keeps the first intervention', () {
      final json = sampleConfigJson();
      final interventions = json['interventions'] as List;
      interventions.add({...interventions.first as Map, 'name': 'Again'});

      final result = IntegratedCampaignConfig.parse(json);

      expect(result.config!.intervention('POLIO')!.name, 'Polio');
      expect(result.problems.single, contains('more than once'));
    });

    test('an unknown mode is reported and that setting is dropped', () {
      final json = sampleConfigJson();
      (json['villages'] as Map)['RAMPUR']['BEDNET'] = {'mode': 'SOMETIMES'};

      final result = IntegratedCampaignConfig.parse(json);

      expect(result.problems.single, contains('villages.RAMPUR.BEDNET'));
      // Dropped, and Bed nets has no default, so it is not active there.
      expect(
        result.config!.settingFor('BEDNET', ['RAMPUR']).mode,
        VillageDeliveryMode.notActive,
      );
    });

    test('an unknown intervention in a village is reported', () {
      final json = sampleConfigJson();
      (json['villages'] as Map)['RAMPUR']['MEASLES'] = 'REGISTER_ONLY';

      final result = IntegratedCampaignConfig.parse(json);

      expect(result.problems.single, contains('MEASLES'));
    });

    test('a bad deliverFrom is reported', () {
      final json = sampleConfigJson();
      (json['villages'] as Map)['RAMPUR']['SMC'] = {
        'mode': 'REGISTER_ONLY',
        'deliverFrom': 'next month',
      };

      final result = IntegratedCampaignConfig.parse(json);

      expect(result.problems.single, contains('deliverFrom'));
    });

    test('an intervention mentioned nowhere is flagged', () {
      final json = sampleConfigJson();
      (json['villages'] as Map).remove('SITAPUR');
      ((json['villages'] as Map)['RAMPUR'] as Map).remove('VITA');

      final result = IntegratedCampaignConfig.parse(json);

      expect(result.problems.single, contains('"VITA"'));
    });

    test('a product without an id makes the criterion unusable', () {
      final result = IntegratedCampaignConfig.parse({
        'interventions': [
          {
            'code': 'X',
            'target': 'INDIVIDUAL',
            'doseCriteria': [
              {
                'ProductVariants': [
                  {'name': 'no id'},
                ],
              },
            ],
          },
        ],
      });

      expect(result.config, isNull);
      expect(result.problems, isNotEmpty);
    });

    test('rounds are parsed, sorted and validated', () {
      final result = IntegratedCampaignConfig.parse({
        'interventions': [
          {
            'code': 'SMC',
            'target': 'INDIVIDUAL',
            'doseCriteria': [
              {
                'ProductVariants': [
                  {'productVariantId': 'P'},
                ],
              },
            ],
            'rounds': [
              {'id': 2, 'startDate': '2027-02-01', 'endDate': '2027-02-05'},
              {'id': 1, 'startDate': '2027-01-01', 'endDate': '2027-01-05'},
              {'id': 3, 'startDate': '2027-03-05', 'endDate': '2027-03-01'},
            ],
          },
        ],
        'defaults': {'SMC': 'REGISTER_AND_DELIVER'},
      });

      final rounds = result.config!.interventions.single.rounds;
      expect(rounds.map((e) => e.id), [1, 2]);
      expect(result.problems.single, contains('rounds[2]'));
      // The end date covers the whole last day.
      expect(
        rounds.first.contains(
            DateTime(2027, 1, 5, 23, 30).millisecondsSinceEpoch),
        isTrue,
      );
      expect(
        rounds.first.contains(DateTime(2027, 1, 6).millisecondsSinceEpoch),
        isFalse,
      );
    });

    test('round-trips through toJson', () {
      final first = sampleConfig();
      final second =
          IntegratedCampaignConfig.parse(first.toJson());

      expect(second.problems, isEmpty);
      expect(second.config!.toJson(), first.toJson());
    });
  });

  group('settingFor', () {
    final config = sampleConfig();

    test('a village setting wins over the default', () {
      expect(config.settingFor('POLIO', ['DEVGAON']).mode,
          VillageDeliveryMode.notActive);
    });

    test('the default applies when the village says nothing', () {
      expect(config.settingFor('POLIO', ['RAMPUR']).mode,
          VillageDeliveryMode.registerAndDeliver);
      expect(config.settingFor('POLIO', ['UNKNOWN_VILLAGE']).mode,
          VillageDeliveryMode.registerAndDeliver);
    });

    test('nothing said and no default means not active', () {
      expect(config.settingFor('SMC', ['DEVGAON']).mode,
          VillageDeliveryMode.notActive);
      expect(config.settingFor('SMC', []).mode,
          VillageDeliveryMode.notActive);
    });

    test('a setting on an ancestor applies to the villages under it', () {
      final json = sampleConfigJson();
      (json['villages'] as Map)['DISTRICT_A'] = {'VITA': 'REGISTER_ONLY'};
      final withDistrict = IntegratedCampaignConfig.parse(json).config!;

      // A hamlet with no entry of its own inherits the district's setting.
      expect(
        withDistrict.settingFor('VITA', ['HAMLET', 'DISTRICT_A']).mode,
        VillageDeliveryMode.registerOnly,
      );
      // The nearest boundary wins: Rampur switches Vitamin A off.
      expect(
        withDistrict.settingFor('VITA', ['RAMPUR', 'DISTRICT_A']).mode,
        VillageDeliveryMode.notActive,
      );
    });

    test('active interventions per village', () {
      expect(config.activeInterventions(['RAMPUR']).map((e) => e.code),
          ['POLIO', 'SMC', 'BEDNET']);
      expect(config.activeInterventions(['SITAPUR']).map((e) => e.code),
          ['POLIO', 'SMC', 'VITA']);
      expect(config.activeInterventions(['DEVGAON']).map((e) => e.code),
          ['BEDNET']);
    });
  });

  group('canDeliverAt', () {
    final before = dec22.millisecondsSinceEpoch;
    final after = jan22.millisecondsSinceEpoch;
    final date = IntegratedCampaignConfig.parseDate('2027-01-22')!;

    test('not active never delivers', () {
      expect(VillageSetting.notActive.canDeliverAt(after), isFalse);
    });

    test('register only opens on its date and stays closed without one', () {
      final dated = VillageSetting(
          mode: VillageDeliveryMode.registerOnly, deliverFrom: date);
      expect(dated.canDeliverAt(before), isFalse);
      expect(dated.canDeliverAt(date), isTrue);
      expect(dated.canDeliverAt(after), isTrue);

      const undated = VillageSetting(mode: VillageDeliveryMode.registerOnly);
      expect(undated.canDeliverAt(after), isFalse);
    });

    test('register and deliver is open, or waits for its date', () {
      const open =
          VillageSetting(mode: VillageDeliveryMode.registerAndDeliver);
      expect(open.canDeliverAt(before), isTrue);

      final dated = VillageSetting(
          mode: VillageDeliveryMode.registerAndDeliver, deliverFrom: date);
      expect(dated.canDeliverAt(before), isFalse);
      expect(dated.canDeliverAt(after), isTrue);
    });
  });

  group('parseDate', () {
    test('accepts epoch numbers, digit text and ISO dates', () {
      expect(IntegratedCampaignConfig.parseDate(1700000000000), 1700000000000);
      expect(
          IntegratedCampaignConfig.parseDate('1700000000000'), 1700000000000);
      expect(IntegratedCampaignConfig.parseDate('2027-01-22'),
          DateTime(2027, 1, 22).millisecondsSinceEpoch);
      expect(IntegratedCampaignConfig.parseDate('garbage'), isNull);
      expect(IntegratedCampaignConfig.parseDate(null), isNull);
    });
  });
}
