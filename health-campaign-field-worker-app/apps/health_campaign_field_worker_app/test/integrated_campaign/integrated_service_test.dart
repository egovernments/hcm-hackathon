import 'package:digit_data_model/data_model.dart';
import 'package:digit_data_model/models/entities/address_type.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_service.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/visit_planner.dart';

import 'fake_data_source.dart';
import 'fixtures.dart';

void main() {
  late FakeIntegratedDataSource data;
  late DateTime today;
  var idCounter = 0;

  IntegratedVisitService serviceFor(
    String village, {
    BeneficiaryType type = BeneficiaryType.individual,
  }) {
    return IntegratedVisitService(
      config: sampleConfig(),
      data: data,
      context: IntegratedContext(
        projectId: 'PROJECT-1',
        tenantId: 'mz',
        userUuid: 'USER-ASHA',
        beneficiaryType: type,
        boundaryCode: village,
        boundaryName: 'Name of $village',
      ),
      clock: () => today,
      idGenerator: () => 'ID-${++idCounter}',
    );
  }

  Map<String, dynamic> fieldsOf(TaskModel task) => {
        for (final f in task.additionalFields!.fields) f.key: f.value,
      };

  VisitLine lineOf(HouseholdVisit visit, String code, String subjectId) =>
      visit.lines.firstWhere(
          (l) => l.intervention.code == code && l.subjectId == subjectId);

  setUp(() {
    idCounter = 0;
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
      )
      ..addHousehold(
        'HH-ELSEWHERE',
        village: 'SITAPUR',
        memberCount: 3,
        people: [
          (
            id: 'IND-ELSE',
            name: 'Other Village',
            dob: '01/06/2024',
            gender: null
          ),
        ],
      );
  });

  group('loading a village', () {
    test('only that village\'s households, sorted by head name', () async {
      final visits = await serviceFor('RAMPUR').loadVillage();

      expect(visits.map((v) => v.title), ['Imran Khan', 'Sunita Devi']);
    });

    test('the head comes first and the label is the head\'s name', () async {
      final visit = await serviceFor('RAMPUR').loadHousehold('HH-DEVI');

      expect(visit!.planned.members.first.id, 'IND-MOTHER');
      expect(visit.planned.members.first.isHead, isTrue);
      expect(visit.title, 'Sunita Devi');
    });

    test('dates of birth and gender reach the planner', () async {
      final visit = await serviceFor('RAMPUR').loadHousehold('HH-DEVI');
      final baby = visit!.planned.members.firstWhere((m) => m.id == 'IND-BABY');

      expect(baby.dateOfBirth, DateTime(2026, 4, 10));
      expect(baby.gender, 'FEMALE');
      expect(baby.ageInMonthsAt(dec22), 8);
    });

    test('the visit list matches the village settings', () async {
      final visit = await serviceFor('RAMPUR').loadHousehold('HH-DEVI');

      expect(
        {
          for (final l in visit!.visibleLines)
            '${l.intervention.code} ${l.subjectId}': l.status,
        },
        {
          'POLIO IND-BABY': VisitLineStatus.due,
          'POLIO IND-CHILD': VisitLineStatus.due,
          'SMC IND-BABY': VisitLineStatus.registeredOnly,
          'SMC IND-CHILD': VisitLineStatus.registeredOnly,
          'BEDNET HH-DEVI': VisitLineStatus.due,
        },
      );
    });

    test('an unknown household gives null', () async {
      expect(await serviceFor('RAMPUR').loadHousehold('NOPE'), isNull);
    });

    test('a village with nobody registered is empty', () async {
      expect(await serviceFor('DEVGAON').loadVillage(), isEmpty);
    });

    test('the project\'s interventions are listed in order', () {
      expect(serviceFor('RAMPUR').interventions.map((e) => e.code),
          ['POLIO', 'SMC', 'BEDNET']);
    });
  });

  group('name filter', () {
    test('matches any member, every word, any case', () async {
      final visits = await serviceFor('RAMPUR').loadVillage();

      List<String> search(String q) => IntegratedVisitService.filterByName(
            visits,
            q,
          ).map((v) => v.householdId).toList();

      expect(search(''), ['HH-KHAN', 'HH-DEVI']);
      expect(search('ravi'), ['HH-DEVI']);
      expect(search('DEVI baby'), ['HH-DEVI']);
      expect(search('khan'), ['HH-KHAN']);
      expect(search('devi khan'), isEmpty);
    });
  });

  group('enrolment', () {
    test('per-person project: one enrolment per member, created once',
        () async {
      final service = serviceFor('RAMPUR');
      final visit = await service.loadHousehold('HH-DEVI');

      expect(
          visit!.unenrolledSubjectIds, ['IND-MOTHER', 'IND-BABY', 'IND-CHILD']);
      expect(await service.ensureEnrolled(visit), 3);

      final enrolment = data.enrolmentRecords.first;
      expect(enrolment.projectId, 'PROJECT-1');
      expect(enrolment.tenantId, 'mz');
      expect(enrolment.beneficiaryClientReferenceId, 'IND-MOTHER');
      expect(enrolment.dateOfRegistration, dec22.millisecondsSinceEpoch);
      // Without audit details a record is not queued for sync.
      expect(enrolment.auditDetails!.createdBy, 'USER-ASHA');
      expect(enrolment.clientAuditDetails!.createdBy, 'USER-ASHA');

      final again = await service.loadHousehold('HH-DEVI');
      expect(again!.unenrolledSubjectIds, isEmpty);
      expect(await service.ensureEnrolled(again), 0);
      expect(data.enrolmentRecords, hasLength(3));
    });

    test('per-household project: one enrolment for the household', () async {
      final service = serviceFor('RAMPUR', type: BeneficiaryType.household);
      final visit = await service.loadHousehold('HH-DEVI');

      expect(visit!.unenrolledSubjectIds, ['HH-DEVI']);
      expect(await service.ensureEnrolled(visit), 1);
      expect(
          data.enrolmentRecords.single.beneficiaryClientReferenceId, 'HH-DEVI');

      final again = await service.loadHousehold('HH-DEVI');
      expect(again!.unenrolledSubjectIds, isEmpty);
      // Every member's lines are saved against the household's enrolment.
      expect(again.enrolmentBySubject['IND-BABY']!.clientReferenceId,
          data.enrolmentRecords.single.clientReferenceId);
    });

    test('registering does not record any delivery', () async {
      final service = serviceFor('RAMPUR');
      await service.ensureEnrolled((await service.loadHousehold('HH-DEVI'))!);

      expect(data.taskRecords, isEmpty);
    });
  });

  group('recording a delivery', () {
    late IntegratedVisitService service;
    late HouseholdVisit visit;

    setUp(() async {
      service = serviceFor('RAMPUR');
      await service.ensureEnrolled((await service.loadHousehold('HH-DEVI'))!);
      visit = (await service.loadHousehold('HH-DEVI'))!;
    });

    test('saves one task under the person\'s enrolment with all details',
        () async {
      final task = await service.recordDelivery(
        visit,
        lineOf(visit, 'POLIO', 'IND-BABY'),
        const DeliveryEntry(quantities: {'PVAR-OPV': 1}, comment: ' ok '),
      );

      expect(data.taskRecords.single, same(task));
      expect(task.projectId, 'PROJECT-1');
      expect(task.status, 'ADMINISTRATION_SUCCESS');
      expect(task.createdBy, 'USER-ASHA');
      expect(task.createdDate, dec22.millisecondsSinceEpoch);
      expect(
        task.projectBeneficiaryClientReferenceId,
        visit.enrolmentBySubject['IND-BABY']!.clientReferenceId,
      );
      expect(task.auditDetails, isNotNull);
      expect(task.clientAuditDetails, isNotNull);

      final fields = fieldsOf(task);
      expect(fields['interventionCode'], 'POLIO');
      expect(fields['interventionName'], 'Polio');
      expect(fields['interventionRound'], '1');
      expect(fields['integratedSubjectId'], 'IND-BABY');
      expect(fields['integratedSubjectType'], 'INDIVIDUAL');
      expect(fields['localityCode'], 'RAMPUR');

      final resource = task.resources!.single;
      expect(resource.productVariantId, 'PVAR-OPV');
      expect(resource.quantity, '1');
      expect(resource.isDelivered, isTrue);
      expect(resource.deliveryComment, 'ok');
      expect(resource.taskclientReferenceId, task.clientReferenceId);
      // The local task search requires audit details on each resource.
      expect(resource.auditDetails, isNotNull);

      // Location is the household's, and the village is stamped on it.
      expect(task.address!.latitude, 12.5);
      expect(task.address!.longitude, 77.25);
      expect(task.address!.locality!.code, 'RAMPUR');
      expect(task.address!.locality!.name, 'Name of RAMPUR');
      expect(task.address!.type, AddressType.permanent);
      expect(task.address!.relatedClientReferenceId, task.clientReferenceId);
    });

    test('afterwards that line is done and the rest are unchanged', () async {
      await service.recordDelivery(
        visit,
        lineOf(visit, 'POLIO', 'IND-BABY'),
        const DeliveryEntry(quantities: {'PVAR-OPV': 1}),
      );

      final after = (await service.loadHousehold('HH-DEVI'))!;
      expect(lineOf(after, 'POLIO', 'IND-BABY').status, VisitLineStatus.done);
      expect(lineOf(after, 'POLIO', 'IND-CHILD').status, VisitLineStatus.due);
      expect(lineOf(after, 'BEDNET', 'HH-DEVI').status, VisitLineStatus.due);
      expect(lineOf(after, 'SMC', 'IND-BABY').status,
          VisitLineStatus.registeredOnly);
    });

    test('bed nets are saved for the household against the head', () async {
      final task = await service.recordDelivery(
        visit,
        lineOf(visit, 'BEDNET', 'HH-DEVI'),
        const DeliveryEntry(quantities: {'PVAR-NET': 3}),
      );

      expect(
        task.projectBeneficiaryClientReferenceId,
        visit.enrolmentBySubject['IND-MOTHER']!.clientReferenceId,
      );
      expect(fieldsOf(task)['integratedSubjectId'], 'HH-DEVI');
      expect(fieldsOf(task)['integratedSubjectType'], 'HOUSEHOLD');
      expect(task.resources!.single.quantity, '3');

      final after = (await service.loadHousehold('HH-DEVI'))!;
      expect(lineOf(after, 'BEDNET', 'HH-DEVI').status, VisitLineStatus.done);
      // The head's own polio line is not affected by the household's nets.
      expect(lineOf(after, 'POLIO', 'IND-BABY').status, VisitLineStatus.due);
    });

    test('the worker can lower the quantity; the saved amount is theirs',
        () async {
      final task = await service.recordDelivery(
        visit,
        lineOf(visit, 'BEDNET', 'HH-DEVI'),
        const DeliveryEntry(quantities: {'PVAR-NET': 2}),
      );

      expect(task.resources!.single.quantity, '2');
    });

    test('a register-only line cannot be delivered', () async {
      await expectLater(
        service.recordDelivery(
          visit,
          lineOf(visit, 'SMC', 'IND-BABY'),
          const DeliveryEntry(quantities: {'PVAR-SPAQ-75': 1}),
        ),
        throwsA(isA<IntegratedDeliveryException>()
            .having((e) => e.message, 'message', contains('not open'))),
      );
      expect(data.taskRecords, isEmpty);
    });

    test('a line cannot be delivered after the end date', () async {
      // The screen was opened in December and left open until April.
      final staleLine = lineOf(visit, 'POLIO', 'IND-BABY');
      today = apr5;

      await expectLater(
        service.recordDelivery(
          visit,
          staleLine,
          const DeliveryEntry(quantities: {'PVAR-OPV': 1}),
        ),
        throwsA(isA<IntegratedDeliveryException>()
            .having((e) => e.message, 'message', contains('closed'))),
      );
      expect(data.taskRecords, isEmpty);
    });

    test('the same delivery cannot be recorded twice', () async {
      final line = lineOf(visit, 'POLIO', 'IND-BABY');
      const entry = DeliveryEntry(quantities: {'PVAR-OPV': 1});
      await service.recordDelivery(visit, line, entry);

      // Same stale screen, second tap.
      await expectLater(
        service.recordDelivery(visit, line, entry),
        throwsA(isA<IntegratedDeliveryException>()
            .having((e) => e.message, 'message', contains('already'))),
      );
      expect(data.taskRecords, hasLength(1));
    });

    test('a zero quantity is refused', () async {
      await expectLater(
        service.recordDelivery(
          visit,
          lineOf(visit, 'POLIO', 'IND-BABY'),
          const DeliveryEntry(quantities: {'PVAR-OPV': 0}),
        ),
        throwsA(isA<IntegratedDeliveryException>()),
      );
      expect(data.taskRecords, isEmpty);
    });

    test('someone not enrolled cannot be delivered to', () async {
      data.enrolmentRecords.clear();
      final unenrolled = (await service.loadHousehold('HH-DEVI'))!;

      await expectLater(
        service.recordDelivery(
          unenrolled,
          lineOf(unenrolled, 'POLIO', 'IND-BABY'),
          const DeliveryEntry(quantities: {'PVAR-OPV': 1}),
        ),
        throwsA(isA<IntegratedDeliveryException>()
            .having((e) => e.message, 'message', contains('Register'))),
      );
    });
  });

  group('per-household project', () {
    test('each member\'s delivery is kept apart under one enrolment', () async {
      final service = serviceFor('RAMPUR', type: BeneficiaryType.household);
      await service.ensureEnrolled((await service.loadHousehold('HH-DEVI'))!);
      final visit = (await service.loadHousehold('HH-DEVI'))!;

      await service.recordDelivery(
        visit,
        lineOf(visit, 'POLIO', 'IND-BABY'),
        const DeliveryEntry(quantities: {'PVAR-OPV': 1}),
      );

      final after = (await service.loadHousehold('HH-DEVI'))!;
      expect(lineOf(after, 'POLIO', 'IND-BABY').status, VisitLineStatus.done);
      expect(lineOf(after, 'POLIO', 'IND-CHILD').status, VisitLineStatus.due);
      expect(lineOf(after, 'BEDNET', 'HH-DEVI').status, VisitLineStatus.due);
    });
  });

  group('the whole story', () {
    test('register in December, deliver SMC in January without re-registering',
        () async {
      final service = serviceFor('RAMPUR');
      final first = (await service.loadHousehold('HH-DEVI'))!;
      await service.ensureEnrolled(first);
      var visit = (await service.loadHousehold('HH-DEVI'))!;

      // 22 Dec: polio for both children and the nets. SMC has no button.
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
      expect(data.taskRecords, hasLength(3));
      expect(
        data.taskRecords.map((t) => fieldsOf(t)['interventionCode']).toList()
          ..sort(),
        ['BEDNET', 'POLIO', 'POLIO'],
      );

      var summary = service.summarise(await service.loadVillage());
      final smcDecember =
          summary.tallies.firstWhere((t) => t.intervention.code == 'SMC');
      expect(smcDecember.waiting, 2);
      expect(smcDecember.due, 0);
      // Devi: 3 of 3 deliverable done. Khan: 1 net still due.
      expect(summary.combinedDelivered, 3);
      expect(summary.combinedDeliverable, 4);

      // 22 Jan: nothing was downloaded or re-entered. SMC is simply due.
      today = jan22;
      visit = (await service.loadHousehold('HH-DEVI'))!;
      expect(visit.unenrolledSubjectIds, isEmpty);
      final smcLines =
          visit.lines.where((l) => l.intervention.code == 'SMC').toList();
      expect(
        smcLines
            .where((l) => l.status == VisitLineStatus.due)
            .map((l) => l.subjectId),
        ['IND-BABY', 'IND-CHILD'],
      );
      // December's deliveries are still done.
      expect(lineOf(visit, 'POLIO', 'IND-BABY').status, VisitLineStatus.done);
      expect(lineOf(visit, 'BEDNET', 'HH-DEVI').status, VisitLineStatus.done);

      for (final line
          in smcLines.where((l) => l.status == VisitLineStatus.due)) {
        await service.recordDelivery(
          visit,
          line,
          DeliveryEntry(quantities: {
            for (final p in line.products) p.productVariantId: p.quantity,
          }),
        );
      }
      expect(data.taskRecords, hasLength(5));
      expect(data.enrolmentRecords, hasLength(3));

      summary = service.summarise(await service.loadVillage());
      final smcJanuary =
          summary.tallies.firstWhere((t) => t.intervention.code == 'SMC');
      expect(smcJanuary.delivered, 2);
      expect(smcJanuary.waiting, 0);
    });
  });

  group('when the head is removed from the family', () {
    /// Removes the mother's membership and her enrolment, as a sync can.
    Future<HouseholdVisit> removeHead(IntegratedVisitService service) async {
      final member = data.members
          .indexWhere((m) => m.individualClientReferenceId == 'IND-MOTHER');
      data.members[member] = data.members[member].copyWith(isDeleted: true);
      final enrolment = data.enrolmentRecords
          .indexWhere((e) => e.beneficiaryClientReferenceId == 'IND-MOTHER');
      data.enrolmentRecords[enrolment] =
          data.enrolmentRecords[enrolment].copyWith(isDeleted: true);

      return (await service.loadHousehold('HH-DEVI'))!;
    }

    test('the nets the family already got are not offered again', () async {
      final service = serviceFor('RAMPUR');
      await service.ensureEnrolled((await service.loadHousehold('HH-DEVI'))!);
      final before = (await service.loadHousehold('HH-DEVI'))!;
      final nets = lineOf(before, 'BEDNET', 'HH-DEVI');
      const entry = DeliveryEntry(quantities: {'PVAR-NET': 3});
      await service.recordDelivery(before, nets, entry);

      final after = await removeHead(service);

      expect(after.planned.members.map((m) => m.id),
          isNot(contains('IND-MOTHER')));
      expect(lineOf(after, 'BEDNET', 'HH-DEVI').status, VisitLineStatus.done);
      await expectLater(
        service.recordDelivery(after, nets, entry),
        throwsA(isA<IntegratedDeliveryException>()),
      );
      expect(data.taskRecords, hasLength(1));
    });

    test('nets not given yet are still offered', () async {
      final service = serviceFor('RAMPUR');
      await service.ensureEnrolled((await service.loadHousehold('HH-DEVI'))!);

      final after = await removeHead(service);

      expect(lineOf(after, 'BEDNET', 'HH-DEVI').status, VisitLineStatus.due);
    });
  });

  group('deliveries saved by the normal screens', () {
    Future<HouseholdVisit> visitAfter(
      String product, {
      required String to,
      DateTime? at,
      String status = 'ADMINISTRATION_SUCCESS',
    }) async {
      final service = serviceFor('RAMPUR');
      await service.ensureEnrolled((await service.loadHousehold('HH-DEVI'))!);
      final enrolment = data.enrolmentRecords
          .firstWhere((e) => e.beneficiaryClientReferenceId == to);
      data.taskRecords.add(TaskModel(
        clientReferenceId: 'NORMAL',
        projectId: 'PROJECT-1',
        projectBeneficiaryClientReferenceId: enrolment.clientReferenceId,
        status: status,
        createdDate: (at ?? dec22).millisecondsSinceEpoch,
        resources: [
          TaskResourceModel(
            clientReferenceId: 'NORMAL-R',
            productVariantId: product,
            isDelivered: true,
          ),
        ],
      ));

      return (await service.loadHousehold('HH-DEVI'))!;
    }

    test('count for the person who got the product, and nobody else', () async {
      final visit = await visitAfter('PVAR-OPV', to: 'IND-BABY');

      expect(lineOf(visit, 'POLIO', 'IND-BABY').status, VisitLineStatus.done);
      expect(lineOf(visit, 'POLIO', 'IND-CHILD').status, VisitLineStatus.due);
      expect(lineOf(visit, 'BEDNET', 'HH-DEVI').status, VisitLineStatus.due);
    });

    test('count for the whole family when the product is per family', () async {
      final visit = await visitAfter('PVAR-NET', to: 'IND-MOTHER');

      expect(lineOf(visit, 'BEDNET', 'HH-DEVI').status, VisitLineStatus.done);
    });

    test('do not count before the start date or when refused', () async {
      final early = await visitAfter('PVAR-OPV',
          to: 'IND-BABY', at: DateTime(2026, 11, 1));
      expect(lineOf(early, 'POLIO', 'IND-BABY').status, VisitLineStatus.due);

      data.taskRecords.clear();
      final refused = await visitAfter('PVAR-OPV',
          to: 'IND-BABY', status: 'BENEFICIARY_REFUSED');
      expect(lineOf(refused, 'POLIO', 'IND-BABY').status, VisitLineStatus.due);
    });
  });

  test('a delivery never carries the server id, which would split a sync batch',
      () async {
    final service = serviceFor('RAMPUR');
    await service.ensureEnrolled((await service.loadHousehold('HH-DEVI'))!);
    data.enrolmentRecords.setAll(
        0, [for (final e in data.enrolmentRecords) e.copyWith(id: 'PTB-1')]);
    final visit = (await service.loadHousehold('HH-DEVI'))!;
    final task = await service.recordDelivery(
      visit,
      lineOf(visit, 'POLIO', 'IND-BABY'),
      const DeliveryEntry(quantities: {'PVAR-OPV': 1}),
    );

    expect(task.projectBeneficiaryId, isNull);
    expect(task.projectBeneficiaryClientReferenceId, isNotNull);
  });

  group('reading deliveries back from tasks', () {
    TaskModel task({
      String status = 'ADMINISTRATION_SUCCESS',
      Map<String, String> fields = const {},
      bool deleted = false,
    }) {
      return TaskModel(
        clientReferenceId: 'T',
        status: status,
        isDeleted: deleted,
        createdDate: 1000,
        additionalFields: TaskAdditionalFields(
          version: 1,
          fields: [
            for (final e in fields.entries) AdditionalField(e.key, e.value),
          ],
        ),
      );
    }

    const tagged = {
      'interventionCode': 'POLIO',
      'interventionRound': '2',
      'integratedSubjectId': 'IND-1',
    };

    test('a tagged, delivered task is read', () {
      final delivery =
          IntegratedVisitService.deliveryFromTask(task(fields: tagged))!;

      expect(delivery.interventionCode, 'POLIO');
      expect(delivery.round, 2);
      expect(delivery.subjectId, 'IND-1');
      expect(delivery.deliveredAt, 1000);
    });

    test('a task of the ordinary flow is ignored', () {
      expect(
        IntegratedVisitService.deliveryFromTask(
            task(fields: {'cycleIndex': '1', 'doseIndex': '1'})),
        isNull,
      );
    });

    test('a refusal is not a delivery', () {
      expect(
        IntegratedVisitService.deliveryFromTask(
            task(status: 'BENEFICIARY_REFUSED', fields: tagged)),
        isNull,
      );
    });

    test('a deleted task is not a delivery', () {
      expect(
        IntegratedVisitService.deliveryFromTask(
            task(fields: tagged, deleted: true)),
        isNull,
      );
    });

    test('a missing round defaults to 1', () {
      final delivery = IntegratedVisitService.deliveryFromTask(task(fields: {
        'interventionCode': 'POLIO',
        'integratedSubjectId': 'IND-1',
      }))!;

      expect(delivery.round, 1);
    });
  });

  group('date of birth parsing', () {
    test('dd/MM/yyyy as stored by registration', () {
      expect(IntegratedVisitService.parseDateOfBirth('10/04/2026'),
          DateTime(2026, 4, 10));
      expect(IntegratedVisitService.parseDateOfBirth('1/4/2026'),
          DateTime(2026, 4, 1));
    });

    test('ISO dates', () {
      expect(IntegratedVisitService.parseDateOfBirth('2026-04-10'),
          DateTime(2026, 4, 10));
    });

    test('blank, impossible or garbage values are unknown', () {
      expect(IntegratedVisitService.parseDateOfBirth(null), isNull);
      expect(IntegratedVisitService.parseDateOfBirth(' '), isNull);
      expect(IntegratedVisitService.parseDateOfBirth('31/02/2026'), isNull);
      expect(IntegratedVisitService.parseDateOfBirth('10/13/2026'), isNull);
      expect(IntegratedVisitService.parseDateOfBirth('yesterday'), isNull);
    });
  });
}
