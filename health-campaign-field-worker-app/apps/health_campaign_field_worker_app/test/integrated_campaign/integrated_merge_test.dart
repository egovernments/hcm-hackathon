// Merging campaigns on the phone: two campaigns of the same locality become
// one list, and each delivery is still saved under its own campaign.
import 'package:digit_data_model/data_model.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config_store.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_merge.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_service.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/visit_planner.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'fake_data_source.dart';
import 'fixtures.dart';

const malaria = MergeSource(
  projectId: 'P-MALARIA',
  name: 'Malaria Campaign',
  boundaryCode: 'RAMPUR',
  boundaryName: 'Rampur',
);
const nutrition = MergeSource(
  projectId: 'P-NUTRITION',
  name: 'Nutrition Campaign',
  boundaryCode: 'RAMPUR',
  boundaryName: 'Rampur',
);
const elsewhere = MergeSource(
  projectId: 'P-ELSEWHERE',
  name: 'Polio Campaign',
  boundaryCode: 'MADHOPUR',
);

void main() {
  // Malaria has Polio, SMC and Bed nets; Nutrition has Polio and Vitamin A.
  Map<String, IntegratedCampaignConfig> lists() => {
        malaria.projectId: sampleConfig(),
        nutrition.projectId:
            IntegratedCampaignConfig.parse(madhopurConfigJson()).config!,
      };

  group('which campaigns can be merged', () {
    test('one campaign alone cannot', () {
      expect(IntegratedMerge.refusal([]), MergeRefusal.needTwo);
      expect(IntegratedMerge.refusal([malaria]), MergeRefusal.needTwo);
    });

    test('campaigns of different localities cannot', () {
      expect(
        IntegratedMerge.refusal([malaria, elsewhere]),
        MergeRefusal.differentLocality,
      );
      expect(
        IntegratedMerge.refusal([malaria, nutrition, elsewhere]),
        MergeRefusal.differentLocality,
      );
    });

    test('campaigns of the same locality can', () {
      expect(IntegratedMerge.refusal([malaria, nutrition]), isNull);
    });
  });

  group('the merged list', () {
    test('holds every entry, each with the campaign it came from', () {
      final result = IntegratedMerge.merge([malaria, nutrition], lists());

      expect(
        {
          for (final i in result.config.interventions) i.code: i.projectId,
        },
        {
          'POLIO': 'P-MALARIA',
          'SMC': 'P-MALARIA',
          'BEDNET': 'P-MALARIA',
          'VITA': 'P-NUTRITION',
        },
      );
      expect(result.config.intervention('VITA')!.projectName,
          'Nutrition Campaign');
    });

    test('an entry both campaigns have is kept once, under the first', () {
      final result = IntegratedMerge.merge([nutrition, malaria], lists());

      expect(result.keptOnce, ['Polio']);
      expect(result.config.intervention('POLIO')!.projectId, 'P-NUTRITION');
      expect(result.config.interventions, hasLength(4));
    });

    test('keeps dates and rules of each entry unchanged', () {
      final before = sampleConfig().intervention('SMC')!;
      final after = IntegratedMerge.merge([malaria, nutrition], lists())
          .config
          .intervention('SMC')!;

      expect(after.startDate, before.startDate);
      expect(after.endDate, before.endDate);
      expect(after.toJson()['doseCriteria'], before.toJson()['doseCriteria']);
    });

    test('three campaigns of one locality give one list', () {
      const third = MergeSource(
        projectId: 'P-THIRD',
        name: 'Vitamin Drive',
        boundaryCode: 'RAMPUR',
      );
      final all = lists()
        ..['P-THIRD'] =
            IntegratedCampaignConfig.parse(madhopurConfigJson()).config!;

      final result = IntegratedMerge.merge([malaria, nutrition, third], all);

      expect(IntegratedMerge.refusal([malaria, nutrition, third]), isNull);
      expect(result.config.interventions.map((e) => e.code),
          ['POLIO', 'SMC', 'BEDNET', 'VITA']);
      // Polio is in all three and Vitamin A in two: each is kept once.
      expect(result.keptOnce, ['Polio', 'Polio', 'Vitamin A']);
      expect(result.config.intervention('VITA')!.projectId, 'P-NUTRITION');
    });

    test('has the same key whatever the order', () {
      expect(
        IntegratedMerge.mergedId(['P-B', 'P-A']),
        IntegratedMerge.mergedId(['P-A', 'P-B']),
      );
    });
  });

  group('stored on the phone', () {
    setUp(() {
      SharedPreferences.setMockInitialValues({});
      IntegratedConfigStore.resetCache();
    });

    test('the merged list survives a restart, sources included', () async {
      await IntegratedConfigStore.save('P-MALARIA', sampleConfigJson());
      await IntegratedConfigStore.save('P-NUTRITION', madhopurConfigJson());

      final result = await IntegratedConfigStore.saveMerged(
        [malaria, nutrition],
        now: dec22,
      );
      expect(result!.keptOnce, ['Polio']);

      IntegratedConfigStore.resetCache();
      final stored = await IntegratedConfigStore.load(
        IntegratedMerge.mergedId(['P-MALARIA', 'P-NUTRITION']),
      );
      expect(stored!.savedAt, dec22.millisecondsSinceEpoch);
      expect(stored.problems, isEmpty);
      expect(stored.config.intervention('VITA')!.projectId, 'P-NUTRITION');
      expect(stored.config.intervention('BEDNET')!.projectId, 'P-MALARIA');
    });

    test('nothing is stored when one campaign has no list on the phone',
        () async {
      await IntegratedConfigStore.save('P-MALARIA', sampleConfigJson());

      expect(
        await IntegratedConfigStore.saveMerged([malaria, nutrition]),
        isNull,
      );
      expect(
        await IntegratedConfigStore.load(
          IntegratedMerge.mergedId(['P-MALARIA', 'P-NUTRITION']),
        ),
        isNull,
      );
    });

    test('nothing is stored for different localities', () async {
      await IntegratedConfigStore.save('P-MALARIA', sampleConfigJson());
      await IntegratedConfigStore.save('P-ELSEWHERE', madhopurConfigJson());

      expect(
        await IntegratedConfigStore.saveMerged([malaria, elsewhere]),
        isNull,
      );
    });
  });

  group('one visit on the merged list', () {
    late FakeIntegratedDataSource data;
    late IntegratedVisitService service;

    setUp(() {
      data = FakeIntegratedDataSource()
        ..addHousehold(
          'HH-1',
          village: 'RAMPUR',
          memberCount: 4,
          people: [
            (
              id: 'IND-MOTHER',
              name: 'Sunita',
              dob: '01/05/1996',
              gender: Gender.female
            ),
            (
              id: 'IND-CHILD',
              name: 'Ravi',
              dob: '30/11/2024',
              gender: Gender.male
            ),
          ],
        );
      service = IntegratedVisitService(
        config: IntegratedMerge.merge([malaria, nutrition], lists()).config,
        data: data,
        context: const IntegratedContext(
          projectId: 'P-MALARIA',
          tenantId: 'mz',
          userUuid: 'USER-ASHA',
          beneficiaryType: BeneficiaryType.individual,
          boundaryCode: 'RAMPUR',
        ),
        // Every delivery of both campaigns is live.
        clock: () => DateTime(2027, 2, 1, 10),
      );
    });

    String codeOf(TaskModel task) => task.additionalFields!.fields
        .firstWhere((f) => f.key == 'interventionCode')
        .value as String;

    test('registering enrols the family in both campaigns, once', () async {
      final visit = (await service.loadHousehold('HH-1'))!;
      expect(visit.unenrolledSubjectIds, ['IND-MOTHER', 'IND-CHILD']);

      expect(await service.ensureEnrolled(visit), 4);
      expect(
        {for (final e in data.enrolmentRecords) e.projectId},
        {'P-MALARIA', 'P-NUTRITION'},
      );

      final again = (await service.loadHousehold('HH-1'))!;
      expect(again.unenrolledSubjectIds, isEmpty);
      expect(await service.ensureEnrolled(again), 0);
    });

    test('each delivery is saved under its own campaign', () async {
      await service.ensureEnrolled((await service.loadHousehold('HH-1'))!);
      final visit = (await service.loadHousehold('HH-1'))!;
      final due =
          visit.lines.where((l) => l.status == VisitLineStatus.due).toList();
      expect(
        {for (final l in due) l.intervention.code},
        {'POLIO', 'SMC', 'BEDNET', 'VITA'},
      );
      for (final line in due) {
        await service.recordDelivery(
          visit,
          line,
          DeliveryEntry(quantities: {
            for (final p in line.products) p.productVariantId: p.quantity,
          }),
        );
      }

      expect(
        {for (final t in data.taskRecords) codeOf(t): t.projectId},
        {
          'POLIO': 'P-MALARIA',
          'SMC': 'P-MALARIA',
          'BEDNET': 'P-MALARIA',
          'VITA': 'P-NUTRITION',
        },
      );
      // Each task hangs on the enrolment of its own campaign.
      for (final task in data.taskRecords) {
        final enrolment = data.enrolmentRecords.firstWhere((e) =>
            e.clientReferenceId == task.projectBeneficiaryClientReferenceId);
        expect(enrolment.projectId, task.projectId);
      }

      final after = (await service.loadHousehold('HH-1'))!;
      expect(after.countOf(VisitLineStatus.due), 0);
      expect(after.countOf(VisitLineStatus.done), 4);
    });

    test('a delivery made before the merge still counts after it', () async {
      // The worker gave Vitamin A under the Nutrition campaign alone.
      final alone = IntegratedVisitService(
        config: lists()['P-NUTRITION']!,
        data: data,
        context: const IntegratedContext(
          projectId: 'P-NUTRITION',
          tenantId: 'mz',
          userUuid: 'USER-ASHA',
          beneficiaryType: BeneficiaryType.individual,
          boundaryCode: 'RAMPUR',
        ),
        clock: () => DateTime(2027, 2, 1, 9),
      );
      await alone.ensureEnrolled((await alone.loadHousehold('HH-1'))!);
      final before = (await alone.loadHousehold('HH-1'))!;
      final vita = before.lines.firstWhere((l) =>
          l.intervention.code == 'VITA' && l.status == VisitLineStatus.due);
      await alone.recordDelivery(
        before,
        vita,
        DeliveryEntry(quantities: {
          for (final p in vita.products) p.productVariantId: p.quantity,
        }),
      );

      final merged = (await service.loadHousehold('HH-1'))!;
      final line = merged.lines.firstWhere(
          (l) => l.intervention.code == 'VITA' && l.subjectId == 'IND-CHILD');
      expect(line.status, VisitLineStatus.done);
    });
  });

  group('campaigns that enrol the household, not each person', () {
    test('one enrolment of the household in each campaign is enough', () async {
      final data = FakeIntegratedDataSource()
        ..addHousehold(
          'HH-1',
          village: 'RAMPUR',
          memberCount: 4,
          people: [
            (
              id: 'IND-MOTHER',
              name: 'Sunita',
              dob: '01/05/1996',
              gender: Gender.female
            ),
            (
              id: 'IND-CHILD',
              name: 'Ravi',
              dob: '30/11/2024',
              gender: Gender.male
            ),
          ],
        );
      final service = IntegratedVisitService(
        config: IntegratedMerge.merge([malaria, nutrition], lists()).config,
        data: data,
        context: const IntegratedContext(
          projectId: 'P-MALARIA',
          tenantId: 'mz',
          userUuid: 'USER-ASHA',
          beneficiaryType: BeneficiaryType.household,
          boundaryCode: 'RAMPUR',
        ),
        clock: () => DateTime(2027, 2, 1, 10),
      );

      final visit = (await service.loadHousehold('HH-1'))!;
      expect(visit.unenrolledSubjectIds, ['HH-1']);
      expect(await service.ensureEnrolled(visit), 2);
      expect(
        {
          for (final e in data.enrolmentRecords)
            e.projectId: e.beneficiaryClientReferenceId,
        },
        {'P-MALARIA': 'HH-1', 'P-NUTRITION': 'HH-1'},
      );

      // The child's Vitamin A hangs on the household's Nutrition enrolment.
      final enrolled = (await service.loadHousehold('HH-1'))!;
      final vita = enrolled.lines.firstWhere((l) =>
          l.intervention.code == 'VITA' && l.status == VisitLineStatus.due);
      final task = await service.recordDelivery(
        enrolled,
        vita,
        DeliveryEntry(quantities: {
          for (final p in vita.products) p.productVariantId: p.quantity,
        }),
      );
      expect(task.projectId, 'P-NUTRITION');
      expect(
        data.enrolmentRecords
            .firstWhere((e) =>
                e.clientReferenceId == task.projectBeneficiaryClientReferenceId)
            .projectId,
        'P-NUTRITION',
      );
    });
  });

  group('when the head is removed from a family in merged campaigns', () {
    late FakeIntegratedDataSource data;
    late IntegratedVisitService service;

    setUp(() {
      data = FakeIntegratedDataSource()
        ..addHousehold(
          'HH-1',
          village: 'RAMPUR',
          memberCount: 4,
          people: [
            (
              id: 'IND-MOTHER',
              name: 'Sunita',
              dob: '01/05/1996',
              gender: Gender.female
            ),
            (
              id: 'IND-CHILD',
              name: 'Ravi',
              dob: '30/11/2024',
              gender: Gender.male
            ),
          ],
        );
      // Nutrition first, so Bed nets belong to the second campaign read.
      service = IntegratedVisitService(
        config: IntegratedMerge.merge([nutrition, malaria], lists()).config,
        data: data,
        context: const IntegratedContext(
          projectId: 'P-NUTRITION',
          tenantId: 'mz',
          userUuid: 'USER-ASHA',
          beneficiaryType: BeneficiaryType.individual,
          boundaryCode: 'RAMPUR',
        ),
        clock: () => DateTime(2027, 2, 1, 10),
      );
    });

    test('nets given under the second campaign are not offered again',
        () async {
      await service.ensureEnrolled((await service.loadHousehold('HH-1'))!);
      final before = (await service.loadHousehold('HH-1'))!;
      final nets =
          before.lines.firstWhere((l) => l.intervention.code == 'BEDNET');
      await service.recordDelivery(
        before,
        nets,
        DeliveryEntry(quantities: {
          for (final p in nets.products) p.productVariantId: p.quantity,
        }),
      );
      expect(data.taskRecords.single.projectId, 'P-MALARIA');

      // The mother leaves the family: her membership and both enrolments go.
      final member = data.members
          .indexWhere((m) => m.individualClientReferenceId == 'IND-MOTHER');
      data.members[member] = data.members[member].copyWith(isDeleted: true);
      for (var i = 0; i < data.enrolmentRecords.length; i++) {
        final enrolment = data.enrolmentRecords[i];
        if (enrolment.beneficiaryClientReferenceId == 'IND-MOTHER') {
          data.enrolmentRecords[i] = enrolment.copyWith(isDeleted: true);
        }
      }

      final after = (await service.loadHousehold('HH-1'))!;
      expect(after.planned.members.map((m) => m.id),
          isNot(contains('IND-MOTHER')));
      expect(
        after.lines.firstWhere((l) => l.intervention.code == 'BEDNET').status,
        VisitLineStatus.done,
      );
    });
  });

  group('what the project list offers', () {
    test('campaigns of the same locality are offered merged', () {
      final groups = IntegratedMerge.groups([malaria, elsewhere, nutrition]);

      expect(groups, hasLength(1));
      expect(
          groups.single.map((s) => s.projectId), ['P-MALARIA', 'P-NUTRITION']);
    });

    test('nothing is offered when every campaign has its own locality', () {
      expect(IntegratedMerge.groups([malaria, elsewhere]), isEmpty);
      expect(IntegratedMerge.groups([]), isEmpty);
    });

    test('each locality with several campaigns gets its own entry', () {
      const second = MergeSource(
        projectId: 'P-SECOND',
        name: 'Bed Net Drive',
        boundaryCode: 'MADHOPUR',
      );
      final groups =
          IntegratedMerge.groups([malaria, elsewhere, nutrition, second]);

      expect(
        [for (final g in groups) g.first.boundaryCode],
        ['RAMPUR', 'MADHOPUR'],
      );
    });
  });
}
