import 'package:digit_data_model/data_model.dart';
import 'package:drift/drift.dart';

/// An enrolment of someone who is, or once was, in a household.
typedef HouseholdEnrolment = ({String enrolmentId, String householdId});

/// Every enrolment in [projectId] of anyone ever recorded in [householdIds],
/// removed people and enrolments included. The repositories leave those out,
/// but what was delivered to the family through them still counts.
Future<List<HouseholdEnrolment>> findEnrolmentsEver(
  GeneratedDatabase db, {
  required $HouseholdMemberTable members,
  required $ProjectBeneficiaryTable enrolments,
  required String projectId,
  required List<String> householdIds,
}) async {
  final query = db.selectOnly(members, distinct: true).join([
    innerJoin(
      enrolments,
      enrolments.beneficiaryClientReferenceId
          .equalsExp(members.individualClientReferenceId),
      useColumns: false,
    ),
  ])
    ..addColumns([
      enrolments.clientReferenceId,
      members.householdClientReferenceId,
    ])
    ..where(enrolments.projectId.equals(projectId) &
        members.householdClientReferenceId.isIn(householdIds));

  return [
    for (final row in await query.get())
      (
        enrolmentId: row.read(enrolments.clientReferenceId)!,
        householdId: row.read(members.householdClientReferenceId)!,
      ),
  ];
}

/// The local records an integrated visit reads and writes.
///
/// Everything here is the device's own database: nothing calls the server,
/// so a visit works without a connection. Writes go through the normal
/// repositories, which queue each record for the next sync.
abstract class IntegratedDataSource {
  /// Households whose address is in [boundaryCode].
  Future<List<HouseholdModel>> householdsIn(String boundaryCode);

  Future<List<HouseholdModel>> householdsById(List<String> householdIds);

  Future<List<HouseholdMemberModel>> membersOf(List<String> householdIds);

  Future<List<IndividualModel>> individuals(List<String> individualIds);

  /// Enrolments of [beneficiaryIds] (people or households) in [projectId].
  Future<List<ProjectBeneficiaryModel>> enrolments(
    String projectId,
    List<String> beneficiaryIds,
  );

  /// Enrolments in [projectId] of everyone who is or was in [householdIds].
  Future<List<HouseholdEnrolment>> enrolmentsEver(
    String projectId,
    List<String> householdIds,
  );

  /// Deliveries and other tasks recorded against [enrolmentIds].
  Future<List<TaskModel>> tasks(String projectId, List<String> enrolmentIds);

  Future<void> createEnrolment(ProjectBeneficiaryModel enrolment);

  Future<void> createTask(TaskModel task);
}

/// [IntegratedDataSource] over the app's local repositories.
class LocalIntegratedDataSource implements IntegratedDataSource {
  const LocalIntegratedDataSource({
    required this.households,
    required this.members,
    required this.individualRepository,
    required this.enrolmentRepository,
    required this.taskRepository,
  });

  final LocalRepository<HouseholdModel, HouseholdSearchModel> households;
  final LocalRepository<HouseholdMemberModel, HouseholdMemberSearchModel>
      members;
  final LocalRepository<IndividualModel, IndividualSearchModel>
      individualRepository;
  final LocalRepository<ProjectBeneficiaryModel, ProjectBeneficiarySearchModel>
      enrolmentRepository;
  final LocalRepository<TaskModel, TaskSearchModel> taskRepository;

  /// SQLite limits the number of values in one `IN (...)`. Lists are sent in
  /// slices well under that limit.
  static const _chunkSize = 400;

  static Future<List<T>> _chunked<T>(
    List<String> ids,
    Future<List<T>> Function(List<String> chunk) search,
  ) async {
    final unique = ids.toSet().toList();
    if (unique.isEmpty) return [];
    final results = <T>[];
    for (var start = 0; start < unique.length; start += _chunkSize) {
      final end = start + _chunkSize > unique.length
          ? unique.length
          : start + _chunkSize;
      results.addAll(await search(unique.sublist(start, end)));
    }

    return results;
  }

  @override
  Future<List<HouseholdModel>> householdsIn(String boundaryCode) async {
    // The household repository has no filter by locality, so the village is
    // matched here on the address that registration stamped on the record.
    final all = await households.search(HouseholdSearchModel());

    return all
        .where((household) => household.address?.locality?.code == boundaryCode)
        .toList();
  }

  @override
  Future<List<HouseholdModel>> householdsById(List<String> householdIds) {
    return _chunked(
      householdIds,
      (chunk) async => households.search(
        HouseholdSearchModel(clientReferenceId: chunk),
      ),
    );
  }

  @override
  Future<List<HouseholdMemberModel>> membersOf(List<String> householdIds) {
    return _chunked(
      householdIds,
      (chunk) async => members.search(
        HouseholdMemberSearchModel(householdClientReferenceIds: chunk),
      ),
    );
  }

  @override
  Future<List<IndividualModel>> individuals(List<String> individualIds) {
    return _chunked(
      individualIds,
      (chunk) async => individualRepository.search(
        IndividualSearchModel(clientReferenceId: chunk),
      ),
    );
  }

  @override
  Future<List<ProjectBeneficiaryModel>> enrolments(
    String projectId,
    List<String> beneficiaryIds,
  ) {
    return _chunked(
      beneficiaryIds,
      (chunk) async => enrolmentRepository.search(
        ProjectBeneficiarySearchModel(
          projectId: [projectId],
          beneficiaryClientReferenceId: chunk,
        ),
      ),
    );
  }

  @override
  Future<List<HouseholdEnrolment>> enrolmentsEver(
    String projectId,
    List<String> householdIds,
  ) {
    final db = members.sql;

    return _chunked(
      householdIds,
      (chunk) => findEnrolmentsEver(
        db,
        members: db.householdMember,
        enrolments: db.projectBeneficiary,
        projectId: projectId,
        householdIds: chunk,
      ),
    );
  }

  @override
  Future<List<TaskModel>> tasks(String projectId, List<String> enrolmentIds) {
    return _chunked(
      enrolmentIds,
      (chunk) async => taskRepository.search(
        TaskSearchModel(
          projectId: projectId,
          projectBeneficiaryClientReferenceId: chunk,
        ),
      ),
    );
  }

  @override
  Future<void> createEnrolment(ProjectBeneficiaryModel enrolment) async {
    await enrolmentRepository.create(enrolment);
  }

  @override
  Future<void> createTask(TaskModel task) async {
    await taskRepository.create(task);
  }
}
