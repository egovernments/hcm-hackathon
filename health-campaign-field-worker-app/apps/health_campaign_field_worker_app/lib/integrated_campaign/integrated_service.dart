import 'package:digit_data_model/data_model.dart';
import 'package:digit_data_model/models/entities/address_type.dart';

import 'integrated_config.dart';
import 'integrated_data.dart';
import 'visit_planner.dart';

/// Keys written into `task.additionalFields` for every integrated delivery.
///
/// These are what tie a saved delivery back to its intervention, so the
/// app, the sync and any report can tell polio, SMC and bed nets apart even
/// though they are all tasks of the same project.
class IntegratedTaskFields {
  const IntegratedTaskFields._();

  static const interventionCode = 'interventionCode';
  static const interventionName = 'interventionName';
  static const interventionRound = 'interventionRound';

  /// clientReferenceId of the person, or of the household for
  /// household-level interventions.
  static const subjectId = 'integratedSubjectId';

  /// `INDIVIDUAL` or `HOUSEHOLD`.
  static const subjectType = 'integratedSubjectType';
}

/// Task status written for a completed integrated delivery. The same value
/// the existing delivery flow writes, so dashboards count it as delivered.
const integratedDeliveredStatus = 'ADMINISTRATION_SUCCESS';

/// Who is working, where, and in which campaign.
class IntegratedContext {
  const IntegratedContext({
    required this.projectId,
    required this.tenantId,
    required this.userUuid,
    required this.beneficiaryType,
    required this.boundaryCode,
    this.boundaryName,
  });

  final String projectId;
  final String tenantId;
  final String userUuid;

  /// How the project enrols people: one enrolment per person, or one per
  /// household.
  final BeneficiaryType beneficiaryType;

  final String boundaryCode;
  final String? boundaryName;
}

/// One household with everything needed to show and record its visit.
class HouseholdVisit {
  const HouseholdVisit({
    required this.household,
    required this.planned,
    required this.lines,
    required this.enrolmentBySubject,
    required this.unenrolledSubjectIds,
    this.enrolmentsByProject = const {},
    this.missingEnrolments = const [],
  });

  final HouseholdModel household;
  final VisitHousehold planned;
  final List<VisitLine> lines;

  /// Subject id (person or household clientReferenceId) to its enrolment in
  /// the project.
  final Map<String, ProjectBeneficiaryModel> enrolmentBySubject;

  /// People (or the household) with no enrolment in this project yet. With
  /// campaigns merged on the phone: missing in at least one of them.
  final List<String> unenrolledSubjectIds;

  /// Project id to that project's enrolments by subject id. Holds one
  /// project, or one for each campaign merged on the phone.
  final Map<String, Map<String, ProjectBeneficiaryModel>> enrolmentsByProject;

  /// Each enrolment still to be created.
  final List<({String projectId, String subjectId})> missingEnrolments;

  String get householdId => household.clientReferenceId;

  String get title {
    final label = planned.label;

    return (label == null || label.isEmpty) ? householdId : label;
  }

  /// Lines worth showing: everything except "not eligible".
  List<VisitLine> get visibleLines => lines
      .where((line) => line.status != VisitLineStatus.notEligible)
      .toList();

  int countOf(VisitLineStatus status) =>
      lines.where((line) => line.status == status).length;

  bool get hasDue => countOf(VisitLineStatus.due) > 0;
}

/// What the worker confirmed on the delivery sheet.
class DeliveryEntry {
  const DeliveryEntry({required this.quantities, this.comment});

  /// productVariantId to the quantity actually given.
  final Map<String, int> quantities;
  final String? comment;
}

class IntegratedDeliveryException implements Exception {
  const IntegratedDeliveryException(this.message);

  final String message;

  @override
  String toString() => message;
}

class IntegratedVisitService {
  IntegratedVisitService({
    required this.config,
    required this.data,
    required this.context,
    DateTime Function()? clock,
    String Function()? idGenerator,
  })  : planner = VisitPlanner(config),
        _clock = clock ?? DateTime.now,
        _newId = idGenerator ?? (() => IdGen.i.identifier);

  final IntegratedCampaignConfig config;
  final IntegratedDataSource data;
  final IntegratedContext context;
  final VisitPlanner planner;
  final DateTime Function() _clock;
  final String Function() _newId;

  DateTime get now => _clock();

  /// The interventions of the selected project, in configuration order.
  List<Intervention> get interventions => config.interventions;

  /// The project an intervention's records belong to: its own campaign when
  /// the list was merged on the phone, otherwise the selected project.
  String projectOf(Intervention intervention) =>
      intervention.projectId ?? context.projectId;

  /// The selected project, then any other campaign merged into the list.
  List<String> get projectIds => {
        context.projectId,
        for (final intervention in config.interventions)
          projectOf(intervention),
      }.toList();

  /// Every household of the selected village, planned as of now.
  Future<List<HouseholdVisit>> loadVillage() async {
    final households = await data.householdsIn(context.boundaryCode);

    return _build(households);
  }

  Future<HouseholdVisit?> loadHousehold(String householdId) async {
    final households = await data.householdsById([householdId]);
    final visits = await _build(households);

    return visits.isEmpty ? null : visits.first;
  }

  VillageSummary summarise(List<HouseholdVisit> visits) {
    return planner.summarise(
      householdLines: visits.map((visit) => visit.lines),
    );
  }

  /// Households filtered by a name typed by the worker. Every word must
  /// appear in the household label or in one of its members' names.
  static List<HouseholdVisit> filterByName(
    List<HouseholdVisit> visits,
    String query,
  ) {
    final words = query
        .toLowerCase()
        .split(RegExp(r'\s+'))
        .where((word) => word.isNotEmpty)
        .toList();
    if (words.isEmpty) return visits;

    return visits.where((visit) {
      final haystack = [
        visit.title,
        ...visit.planned.members.map((member) => member.name),
      ].join(' ').toLowerCase();

      return words.every(haystack.contains);
    }).toList();
  }

  Future<List<HouseholdVisit>> _build(List<HouseholdModel> households) async {
    if (households.isEmpty) return [];
    final householdIds = households.map((e) => e.clientReferenceId).toList();

    final members = await data.membersOf(householdIds);
    final membersByHousehold = <String, List<HouseholdMemberModel>>{};
    for (final member in members) {
      final householdId = member.householdClientReferenceId;
      if (householdId == null || member.isDeleted == true) continue;
      membersByHousehold.putIfAbsent(householdId, () => []).add(member);
    }

    final individualIds = members
        .map((e) => e.individualClientReferenceId)
        .whereType<String>()
        .toList();
    final individuals = {
      for (final individual in await data.individuals(individualIds))
        individual.clientReferenceId: individual,
    };

    final perPerson = context.beneficiaryType == BeneficiaryType.individual;
    // Enrolments and deliveries are kept per project, so merged campaigns
    // are read one by one.
    final beneficiaryIds = perPerson ? individuals.keys.toList() : householdIds;
    final enrolments = <ProjectBeneficiaryModel>[];
    final tasks = <TaskModel>[];
    final enrolmentByProject = <String, Map<String, ProjectBeneficiaryModel>>{};
    // A family's delivery is saved on the head's enrolment, and must still be
    // found when that person has since been removed from the family.
    final householdByEnrolment = <String, String>{};
    for (final projectId in projectIds) {
      final found = await data.enrolments(projectId, beneficiaryIds);
      final byBeneficiary = enrolmentByProject[projectId] = {};
      for (final enrolment in found) {
        final beneficiaryId = enrolment.beneficiaryClientReferenceId;
        if (beneficiaryId == null || enrolment.isDeleted == true) continue;
        byBeneficiary.putIfAbsent(beneficiaryId, () => enrolment);
      }
      enrolments.addAll(found);
      // Only this project's past enrolments: another campaign's ids can
      // never match a task of this one.
      final past = perPerson
          ? await data.enrolmentsEver(projectId, householdIds)
          : const <HouseholdEnrolment>[];
      for (final item in past) {
        householdByEnrolment[item.enrolmentId] = item.householdId;
      }
      tasks.addAll(await data.tasks(
        projectId,
        {
          ...found.map((e) => e.clientReferenceId),
          ...past.map((e) => e.enrolmentId),
        }.toList(),
      ));
    }
    final householdByBeneficiary = {
      for (final id in householdIds) id: id,
      for (final member in members)
        if (member.isDeleted != true)
          member.individualClientReferenceId: member.householdClientReferenceId,
    };
    final beneficiaryByEnrolment = {
      for (final enrolment in enrolments)
        enrolment.clientReferenceId: enrolment.beneficiaryClientReferenceId,
    };
    final deliveries = tasks.expand((task) {
      final tagged = deliveryFromTask(task);
      if (tagged != null) return [tagged];
      final beneficiaryId =
          beneficiaryByEnrolment[task.projectBeneficiaryClientReferenceId];

      return ordinaryDeliveries(
        task,
        personId: perPerson ? beneficiaryId : null,
        householdId: householdByBeneficiary[beneficiaryId] ??
            householdByEnrolment[task.projectBeneficiaryClientReferenceId],
      );
    });
    final deliveriesBySubject = <String, List<RecordedDelivery>>{};
    for (final delivery in deliveries) {
      deliveriesBySubject
          .putIfAbsent(delivery.subjectId, () => [])
          .add(delivery);
    }

    final current = now;
    final visits = <HouseholdVisit>[];
    for (final household in households) {
      final householdId = household.clientReferenceId;
      final people = <VisitPerson>[];
      for (final member in membersByHousehold[householdId] ??
          const <HouseholdMemberModel>[]) {
        final individual = individuals[member.individualClientReferenceId];
        if (individual == null || individual.isDeleted == true) continue;
        people.add(personFromIndividual(
          individual,
          isHead: member.isHeadOfHousehold,
        ));
      }
      // Head first, then the order they were found in.
      people.sort((a, b) => (b.isHead ? 1 : 0) - (a.isHead ? 1 : 0));

      final planned = VisitHousehold(
        id: householdId,
        members: people,
        memberCount: household.memberCount,
        label: people.isEmpty ? null : people.first.name,
      );

      final subjectIds = [householdId, ...people.map((e) => e.id)];
      final lines = planner.plan(
        household: planned,
        now: current,
        deliveries: [
          for (final id in subjectIds) ...?deliveriesBySubject[id],
        ],
      );

      final enrolmentsByProject =
          <String, Map<String, ProjectBeneficiaryModel>>{};
      final missing = <({String projectId, String subjectId})>[];
      for (final projectId in projectIds) {
        final enrolmentByBeneficiary = enrolmentByProject[projectId]!;
        final enrolmentBySubject = enrolmentsByProject[projectId] =
            <String, ProjectBeneficiaryModel>{};
        if (perPerson) {
          for (final person in people) {
            final enrolment = enrolmentByBeneficiary[person.id];
            if (enrolment == null) {
              missing.add((projectId: projectId, subjectId: person.id));
            } else {
              enrolmentBySubject[person.id] = enrolment;
            }
          }
          // A household-level delivery is saved against the head's enrolment.
          final head = planned.head;
          final headEnrolment =
              head == null ? null : enrolmentBySubject[head.id];
          if (headEnrolment != null) {
            enrolmentBySubject[householdId] = headEnrolment;
          }
        } else {
          final enrolment = enrolmentByBeneficiary[householdId];
          if (enrolment == null) {
            missing.add((projectId: projectId, subjectId: householdId));
          } else {
            // One enrolment for the household covers every member.
            enrolmentBySubject[householdId] = enrolment;
            for (final person in people) {
              enrolmentBySubject[person.id] = enrolment;
            }
          }
        }
      }

      visits.add(HouseholdVisit(
        household: household,
        planned: planned,
        lines: lines,
        enrolmentBySubject: enrolmentsByProject[context.projectId]!,
        unenrolledSubjectIds:
            {for (final item in missing) item.subjectId}.toList(),
        enrolmentsByProject: enrolmentsByProject,
        missingEnrolments: missing,
      ));
    }

    visits.sort(
      (a, b) => a.title.toLowerCase().compareTo(b.title.toLowerCase()),
    );

    return visits;
  }

  /// Enrols in the project anyone in the household who is not enrolled yet.
  ///
  /// This is the "register" half of register-only: the family is registered
  /// once, and one enrolment per person (or per household) is all any of the
  /// interventions needs. With campaigns merged on the phone, one enrolment
  /// is made in each of them. Returns the number of enrolments created.
  Future<int> ensureEnrolled(HouseholdVisit visit) async {
    var created = 0;
    for (final item in visit.missingEnrolments) {
      final timestamp = now.millisecondsSinceEpoch;
      await data.createEnrolment(ProjectBeneficiaryModel(
        clientReferenceId: _newId(),
        projectId: item.projectId,
        tenantId: context.tenantId,
        beneficiaryClientReferenceId: item.subjectId,
        dateOfRegistration: timestamp,
        rowVersion: 1,
        auditDetails: AuditDetails(
          createdBy: context.userUuid,
          createdTime: timestamp,
        ),
        clientAuditDetails: ClientAuditDetails(
          createdBy: context.userUuid,
          createdTime: timestamp,
        ),
      ));
      created++;
    }

    return created;
  }

  /// Saves one delivery for [line] and returns the task that was stored.
  ///
  /// Refuses anything that is not due, so a register-only or already
  /// delivered line can never be recorded by a stale screen.
  Future<TaskModel> recordDelivery(
    HouseholdVisit visit,
    VisitLine line,
    DeliveryEntry entry,
  ) async {
    // Re-plan from the database: the screen may be minutes old, and another
    // tap (or another device's synced data) may have delivered it already.
    final fresh = await loadHousehold(visit.householdId);
    if (fresh == null) {
      throw const IntegratedDeliveryException(
        'This household is no longer on the device.',
      );
    }
    VisitLine? current;
    for (final candidate in fresh.lines) {
      if (candidate.intervention.code == line.intervention.code &&
          candidate.subjectId == line.subjectId) {
        current = candidate;
        break;
      }
    }
    if (current == null || current.status != VisitLineStatus.due) {
      throw IntegratedDeliveryException(
        switch (current?.status) {
          VisitLineStatus.done => 'This delivery is already recorded.',
          VisitLineStatus.closed => 'This delivery has closed.',
          _ => 'This delivery is not open here yet.',
        },
      );
    }

    // Saved under the campaign the intervention came from.
    final projectId = projectOf(current.intervention);
    final enrolment = fresh.enrolmentsByProject[projectId]?[current.subjectId];
    if (enrolment == null) {
      throw const IntegratedDeliveryException(
        'Register this beneficiary in the campaign before delivering.',
      );
    }

    final resources = <TaskResourceModel>[];
    final timestamp = now.millisecondsSinceEpoch;
    final taskId = _newId();
    final comment = entry.comment?.trim();
    for (final product in current.products) {
      final quantity = entry.quantities[product.productVariantId];
      if (quantity == null || quantity <= 0) continue;
      resources.add(TaskResourceModel(
        clientReferenceId: _newId(),
        taskclientReferenceId: taskId,
        productVariantId: product.productVariantId,
        quantity: quantity.toString(),
        isDelivered: true,
        deliveryComment: (comment == null || comment.isEmpty) ? null : comment,
        tenantId: context.tenantId,
        rowVersion: 1,
        auditDetails: AuditDetails(
          createdBy: context.userUuid,
          createdTime: timestamp,
        ),
        clientAuditDetails: ClientAuditDetails(
          createdBy: context.userUuid,
          createdTime: timestamp,
        ),
      ));
    }
    if (resources.isEmpty) {
      throw const IntegratedDeliveryException(
        'Enter the quantity that was given.',
      );
    }

    final householdAddress = fresh.household.address;
    final task = TaskModel(
      clientReferenceId: taskId,
      projectId: projectId,
      tenantId: context.tenantId,
      projectBeneficiaryClientReferenceId: enrolment.clientReferenceId,
      // The server id is left out on purpose. It is known only for families
      // that came from the server, and the server checks a whole batch by the
      // first task's id field, so a mixed batch would be refused.
      createdBy: context.userUuid,
      status: integratedDeliveredStatus,
      rowVersion: 1,
      createdDate: timestamp,
      actualStartDate: timestamp,
      actualEndDate: timestamp,
      resources: resources,
      address: AddressModel(
        relatedClientReferenceId: taskId,
        // The household's recorded location, as the existing delivery
        // flow does; it is not a second GPS capture.
        latitude: householdAddress?.latitude ?? fresh.household.latitude,
        longitude: householdAddress?.longitude ?? fresh.household.longitude,
        locationAccuracy: householdAddress?.locationAccuracy,
        type: AddressType.permanent,
        tenantId: context.tenantId,
        rowVersion: 1,
        locality: LocalityModel(
          code: context.boundaryCode,
          name: context.boundaryName,
          tenantId: context.tenantId,
          rowVersion: 1,
        ),
        auditDetails: AuditDetails(
          createdBy: context.userUuid,
          createdTime: timestamp,
        ),
        clientAuditDetails: ClientAuditDetails(
          createdBy: context.userUuid,
          createdTime: timestamp,
        ),
      ),
      additionalFields: TaskAdditionalFields(
        version: 1,
        fields: [
          AdditionalField(
            IntegratedTaskFields.interventionCode,
            current.intervention.code,
          ),
          AdditionalField(
            IntegratedTaskFields.interventionName,
            current.intervention.name,
          ),
          AdditionalField(
            IntegratedTaskFields.interventionRound,
            current.round.toString(),
          ),
          AdditionalField(IntegratedTaskFields.subjectId, current.subjectId),
          AdditionalField(
            IntegratedTaskFields.subjectType,
            current.intervention.target.code,
          ),
          // Kept in step with the existing delivery flow's fields.
          AdditionalField('cycleIndex', current.round.toString()),
          const AdditionalField('doseIndex', '1'),
          const AdditionalField('deliveryStrategy', 'DIRECT'),
          AdditionalField('locality', context.boundaryCode),
          AdditionalField('localityCode', context.boundaryCode),
        ],
      ),
      auditDetails: AuditDetails(
        createdBy: context.userUuid,
        createdTime: timestamp,
      ),
      clientAuditDetails: ClientAuditDetails(
        createdBy: context.userUuid,
        createdTime: timestamp,
      ),
    );

    await data.createTask(task);

    return task;
  }

  static bool _isDelivered(TaskModel task) =>
      task.isDeleted != true &&
      (task.status == integratedDeliveredStatus || task.status == 'DELIVERED');

  static int _deliveredAt(TaskModel task) =>
      task.clientAuditDetails?.createdTime ??
      task.createdDate ??
      task.auditDetails?.createdTime ??
      0;

  /// What a delivery saved by the app's normal screens counts for here: every
  /// intervention that gives one of its products and was open at that time.
  /// Without this the same dose would be offered a second time.
  List<RecordedDelivery> ordinaryDeliveries(
    TaskModel task, {
    String? personId,
    String? householdId,
  }) {
    final fields = task.additionalFields?.fields ?? const <AdditionalField>[];
    final isTagged =
        fields.any((f) => f.key == IntegratedTaskFields.interventionCode);
    if (isTagged || !_isDelivered(task)) return const [];
    final given = {
      for (final resource in task.resources ?? const <TaskResourceModel>[])
        if (resource.isDelivered != false) resource.productVariantId,
    };
    final deliveredAt = _deliveredAt(task);

    return [
      for (final intervention in interventions)
        if (intervention.phaseAt(deliveredAt) == InterventionPhase.live &&
            intervention.criteria
                .expand((criterion) => criterion.products)
                .any((product) => given.contains(product.productVariantId)))
          if ((intervention.target == InterventionTarget.household
                  ? householdId
                  : personId)
              case final String subjectId)
            RecordedDelivery(
              interventionCode: intervention.code,
              round: 1,
              subjectId: subjectId,
              deliveredAt: deliveredAt,
            ),
    ];
  }

  /// Reads an integrated delivery back from a saved task. Returns null for
  /// tasks of the ordinary flow and for tasks that are not a delivery
  /// (refused, absent and so on).
  static RecordedDelivery? deliveryFromTask(TaskModel task) {
    if (!_isDelivered(task)) return null;
    final fields = <String, dynamic>{
      for (final field
          in task.additionalFields?.fields ?? const <AdditionalField>[])
        field.key: field.value,
    };
    final code = fields[IntegratedTaskFields.interventionCode]?.toString();
    final subjectId = fields[IntegratedTaskFields.subjectId]?.toString();
    if (code == null || code.isEmpty || subjectId == null) return null;
    final round = int.tryParse(
          fields[IntegratedTaskFields.interventionRound]?.toString() ?? '',
        ) ??
        1;

    return RecordedDelivery(
      interventionCode: code,
      round: round,
      subjectId: subjectId,
      deliveredAt: _deliveredAt(task),
    );
  }

  static VisitPerson personFromIndividual(
    IndividualModel individual, {
    bool isHead = false,
  }) {
    final name = [
      individual.name?.givenName,
      individual.name?.familyName,
    ].whereType<String>().where((part) => part.trim().isNotEmpty).join(' ');

    return VisitPerson(
      id: individual.clientReferenceId,
      name: name.isEmpty ? individual.clientReferenceId : name,
      dateOfBirth: parseDateOfBirth(individual.dateOfBirth),
      gender: individual.gender?.name.toUpperCase(),
      isHead: isHead,
      // Extra registration answers are kept on the individual's additional
      // fields; conditions can use them by name.
      attributes: {
        for (final field
            in individual.additionalFields?.fields ?? const <AdditionalField>[])
          field.key: field.value,
      },
    );
  }

  /// Registration stores the date of birth as `dd/MM/yyyy`. ISO dates are
  /// accepted too, for records that came from elsewhere.
  static DateTime? parseDateOfBirth(String? value) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) return null;
    final match = RegExp(r'^(\d{1,2})/(\d{1,2})/(\d{4})$').firstMatch(text);
    if (match != null) {
      final day = int.parse(match.group(1)!);
      final month = int.parse(match.group(2)!);
      final year = int.parse(match.group(3)!);
      if (month < 1 || month > 12 || day < 1 || day > 31) return null;
      final date = DateTime(year, month, day);
      // DateTime rolls 31/02 over to March; reject such dates instead.
      if (date.month != month || date.day != day) return null;

      return date;
    }

    return DateTime.tryParse(text);
  }
}
