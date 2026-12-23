// One campaign, two villages, each with its own project. Rampur's project
// lists Polio, SMC and Bed nets; Madhopur's lists Polio and Vitamin A.
// Polio is common to both, the rest differs, and nothing is shared.
import 'package:digit_data_model/data_model.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_service.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/visit_planner.dart';

import 'fake_data_source.dart';
import 'fixtures.dart';

void main() {
  late FakeIntegratedDataSource data;

  final configs = {
    'RAMPUR': sampleConfig(),
    'MADHOPUR': IntegratedCampaignConfig.parse(madhopurConfigJson()).config!,
  };

  /// What the app builds after the worker selects that village's project.
  IntegratedVisitService serviceFor(String village) => IntegratedVisitService(
        config: configs[village]!,
        data: data,
        context: IntegratedContext(
          projectId: 'PROJECT-$village',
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
    data = FakeIntegratedDataSource()
      ..addHousehold(
        'HH-DEVI',
        village: 'RAMPUR',
        memberCount: 5,
        people: [
          (
            id: 'R-MOTHER',
            name: 'Sunita Devi',
            dob: '01/05/1996',
            gender: null
          ),
          (id: 'R-CHILD', name: 'Ravi Devi', dob: '30/11/2022', gender: null),
        ],
      )
      ..addHousehold(
        'HH-VERMA',
        village: 'MADHOPUR',
        memberCount: 5,
        people: [
          (
            id: 'M-MOTHER',
            name: 'Anita Verma',
            dob: '11/11/1993',
            gender: null
          ),
          (id: 'M-CHILD', name: 'Kabir Verma', dob: '05/12/2024', gender: null),
          (id: 'M-BABY', name: 'Tara Verma', dob: '20/08/2026', gender: null),
        ],
      );
  });

  test('each project lists its own deliveries; Polio is in both', () {
    expect(serviceFor('RAMPUR').interventions.map((e) => e.code),
        ['POLIO', 'SMC', 'BEDNET']);
    expect(serviceFor('MADHOPUR').interventions.map((e) => e.code),
        ['POLIO', 'VITA']);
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

  test('deliveries are saved under each village\'s own project', () async {
    await deliverAllDue(serviceFor('RAMPUR'), 'HH-DEVI');
    await deliverAllDue(serviceFor('MADHOPUR'), 'HH-VERMA');

    List<String> codesIn(String village) => data.taskRecords
        .where((t) => t.projectId == 'PROJECT-$village')
        .map(codeOf)
        .toList()
      ..sort();

    expect(codesIn('RAMPUR'), ['BEDNET', 'POLIO']);
    expect(codesIn('MADHOPUR'), ['POLIO', 'POLIO', 'VITA']);
  });

  test('enrolments belong to the village\'s own project', () async {
    await deliverAllDue(serviceFor('RAMPUR'), 'HH-DEVI');

    expect(data.enrolmentRecords.map((e) => e.projectId).toSet(),
        {'PROJECT-RAMPUR'});
  });

  test('counts stay separate per village', () async {
    await deliverAllDue(serviceFor('MADHOPUR'), 'HH-VERMA');

    final madhopur = serviceFor('MADHOPUR');
    final madhopurSummary = madhopur.summarise(await madhopur.loadVillage());
    expect(madhopurSummary.combinedDelivered, 3);
    expect(madhopurSummary.combinedDeliverable, 3);

    final rampur = serviceFor('RAMPUR');
    await rampur.ensureEnrolled((await rampur.loadHousehold('HH-DEVI'))!);
    final rampurSummary = rampur.summarise(await rampur.loadVillage());
    expect(rampurSummary.combinedDelivered, 0);
    expect(rampurSummary.combinedDeliverable, 2);
  });

  test('a delivery that is not in a project cannot be saved there', () async {
    final rampur = serviceFor('RAMPUR');
    final madhopur = serviceFor('MADHOPUR');
    await madhopur.ensureEnrolled((await madhopur.loadHousehold('HH-VERMA'))!);
    await rampur.ensureEnrolled((await rampur.loadHousehold('HH-DEVI'))!);

    // A Vitamin A line planned in Madhopur, pushed at Rampur's family.
    final vitaLine = (await madhopur.loadHousehold('HH-VERMA'))!
        .lines
        .firstWhere((l) =>
            l.intervention.code == 'VITA' && l.status == VisitLineStatus.due);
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
