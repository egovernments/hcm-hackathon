// One campaign, two villages with different settings: Rampur delivers Polio
// and Bed nets (SMC register only); Madhopur delivers Polio and Vitamin A.
// Polio is common to both, the second delivery differs.
import 'package:digit_data_model/data_model.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_service.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/visit_planner.dart';

import 'fake_data_source.dart';
import 'fixtures.dart';

void main() {
  late FakeIntegratedDataSource data;
  late IntegratedCampaignConfig config;

  IntegratedVisitService serviceFor(String village) => IntegratedVisitService(
        config: config,
        data: data,
        context: IntegratedContext(
          projectId: 'PROJECT-1',
          tenantId: 'mz',
          userUuid: 'USER-ASHA',
          beneficiaryType: BeneficiaryType.individual,
          boundaryCode: village,
        ),
        clock: () => dec22,
      );

  Map<String, VisitLineStatus> linesOf(HouseholdVisit visit) => {
        for (final l in visit.visibleLines)
          '${l.intervention.code} ${l.subjectId}': l.status,
      };

  String codeOf(TaskModel task) => task.additionalFields!.fields
      .firstWhere((f) => f.key == 'interventionCode')
      .value as String;

  Future<void> deliverAllDue(IntegratedVisitService service, String id) async {
    await service.ensureEnrolled((await service.loadHousehold(id))!);
    final visit = (await service.loadHousehold(id))!;
    for (final line
        in visit.lines.where((l) => l.status == VisitLineStatus.due)) {
      await service.recordDelivery(
        visit,
        line,
        DeliveryEntry(quantities: {
          for (final p in line.products) p.productVariantId: p.quantity,
        }),
      );
    }
  }

  setUp(() {
    final json = sampleConfigJson();
    (json['villages'] as Map<String, dynamic>)['MADHOPUR'] = {
      'VITA': {'mode': 'REGISTER_AND_DELIVER'},
      'SMC': {'mode': 'NOT_ACTIVE'},
      'BEDNET': {'mode': 'NOT_ACTIVE'},
    };
    config = IntegratedCampaignConfig.parse(json).config!;

    data = FakeIntegratedDataSource()
      ..addHousehold(
        'HH-DEVI',
        village: 'RAMPUR',
        memberCount: 5,
        people: [
          (id: 'R-MOTHER', name: 'Sunita Devi', dob: '01/05/1996', gender: null),
          (id: 'R-CHILD', name: 'Ravi Devi', dob: '30/11/2022', gender: null),
        ],
      )
      ..addHousehold(
        'HH-VERMA',
        village: 'MADHOPUR',
        memberCount: 5,
        people: [
          (id: 'M-MOTHER', name: 'Anita Verma', dob: '11/11/1993', gender: null),
          (id: 'M-CHILD', name: 'Kabir Verma', dob: '05/12/2024', gender: null),
          (id: 'M-BABY', name: 'Tara Verma', dob: '20/08/2026', gender: null),
        ],
      );
  });

  test('each village shows its own deliveries; Polio is in both', () {
    expect(
      serviceFor('RAMPUR').villageInterventions.map((e) => e.key.code),
      ['POLIO', 'SMC', 'BEDNET'],
    );
    expect(
      serviceFor('MADHOPUR').villageInterventions.map((e) => e.key.code),
      ['POLIO', 'VITA'],
    );
  });

  test('the same kind of family gets different lines in each village',
      () async {
    final rampur = (await serviceFor('RAMPUR').loadHousehold('HH-DEVI'))!;
    final madhopur = (await serviceFor('MADHOPUR').loadHousehold('HH-VERMA'))!;

    expect(linesOf(rampur), {
      'POLIO R-CHILD': VisitLineStatus.due,
      'SMC R-CHILD': VisitLineStatus.registeredOnly,
      'BEDNET HH-DEVI': VisitLineStatus.due,
    });
    // No SMC, no bed nets. The 4-month-old gets Polio but is too young for
    // Vitamin A (from 6 months).
    expect(linesOf(madhopur), {
      'POLIO M-CHILD': VisitLineStatus.due,
      'VITA M-CHILD': VisitLineStatus.due,
      'POLIO M-BABY': VisitLineStatus.due,
    });
  });

  test('a village only loads its own families', () async {
    expect((await serviceFor('RAMPUR').loadVillage()).map((v) => v.title),
        ['Sunita Devi']);
    expect((await serviceFor('MADHOPUR').loadVillage()).map((v) => v.title),
        ['Anita Verma']);
  });

  test('deliveries are saved per type under the one campaign', () async {
    await deliverAllDue(serviceFor('RAMPUR'), 'HH-DEVI');
    await deliverAllDue(serviceFor('MADHOPUR'), 'HH-VERMA');

    expect(data.taskRecords.map((t) => t.projectId).toSet(), {'PROJECT-1'});
    String villageOf(TaskModel t) => t.address!.locality!.code;
    expect(
      data.taskRecords
          .where((t) => villageOf(t) == 'RAMPUR')
          .map(codeOf)
          .toList()
        ..sort(),
      ['BEDNET', 'POLIO'],
    );
    expect(
      data.taskRecords
          .where((t) => villageOf(t) == 'MADHOPUR')
          .map(codeOf)
          .toList()
        ..sort(),
      ['POLIO', 'POLIO', 'VITA'],
    );
  });

  test('counts stay separate per village', () async {
    await deliverAllDue(serviceFor('MADHOPUR'), 'HH-VERMA');

    final madhopur = serviceFor('MADHOPUR');
    final madhopurSummary = madhopur.summarise(await madhopur.loadVillage());
    expect(madhopurSummary.combinedDelivered, 3);
    expect(madhopurSummary.combinedDeliverable, 3);

    // Rampur is untouched by Madhopur's deliveries.
    final rampur = serviceFor('RAMPUR');
    await rampur.ensureEnrolled((await rampur.loadHousehold('HH-DEVI'))!);
    final rampurSummary = rampur.summarise(await rampur.loadVillage());
    expect(rampurSummary.combinedDelivered, 0);
    expect(rampurSummary.combinedDeliverable, 2);
  });

  test('a delivery that is off in a village cannot be saved there', () async {
    final rampur = serviceFor('RAMPUR');
    final madhopur = serviceFor('MADHOPUR');
    await madhopur.ensureEnrolled((await madhopur.loadHousehold('HH-VERMA'))!);
    await rampur.ensureEnrolled((await rampur.loadHousehold('HH-DEVI'))!);

    // A Vitamin A line planned in Madhopur, pushed at Rampur's family.
    final vitaLine = (await madhopur.loadHousehold('HH-VERMA'))!
        .lines
        .firstWhere((l) => l.intervention.code == 'VITA' &&
            l.status == VisitLineStatus.due);
    final rampurVisit = (await rampur.loadHousehold('HH-DEVI'))!;

    await expectLater(
      rampur.recordDelivery(
        rampurVisit,
        vitaLine,
        const DeliveryEntry(quantities: {'PVAR-VITA': 1}),
      ),
      throwsA(isA<IntegratedDeliveryException>()),
    );
    expect(data.taskRecords, isEmpty);
  });
}
