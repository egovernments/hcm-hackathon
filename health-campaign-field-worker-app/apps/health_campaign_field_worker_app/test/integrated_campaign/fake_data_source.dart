import 'package:digit_data_model/data_model.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_data.dart';

/// In-memory stand-in for the device database.
class FakeIntegratedDataSource implements IntegratedDataSource {
  final households = <HouseholdModel>[];
  final members = <HouseholdMemberModel>[];
  final people = <IndividualModel>[];
  final enrolmentRecords = <ProjectBeneficiaryModel>[];
  final taskRecords = <TaskModel>[];

  @override
  Future<List<HouseholdModel>> householdsIn(String boundaryCode) async =>
      households
          .where((h) => h.address?.locality?.code == boundaryCode)
          .toList();

  @override
  Future<List<HouseholdModel>> householdsById(List<String> ids) async =>
      households.where((h) => ids.contains(h.clientReferenceId)).toList();

  @override
  Future<List<HouseholdMemberModel>> membersOf(List<String> ids) async =>
      members
          .where((m) =>
              m.isDeleted != true && ids.contains(m.householdClientReferenceId))
          .toList();

  @override
  Future<List<IndividualModel>> individuals(List<String> ids) async =>
      people.where((p) => ids.contains(p.clientReferenceId)).toList();

  @override
  Future<List<ProjectBeneficiaryModel>> enrolments(
    String projectId,
    List<String> beneficiaryIds,
  ) async =>
      enrolmentRecords
          .where((e) =>
              e.isDeleted != true &&
              e.projectId == projectId &&
              beneficiaryIds.contains(e.beneficiaryClientReferenceId))
          .toList();

  @override
  Future<List<HouseholdEnrolment>> enrolmentsEver(
    String projectId,
    List<String> householdIds,
  ) async =>
      [
        for (final m in members)
          for (final e in enrolmentRecords)
            if (householdIds.contains(m.householdClientReferenceId) &&
                e.projectId == projectId &&
                e.beneficiaryClientReferenceId == m.individualClientReferenceId)
              (
                enrolmentId: e.clientReferenceId,
                householdId: m.householdClientReferenceId!,
              ),
      ];

  @override
  Future<List<TaskModel>> tasks(
    String projectId,
    List<String> enrolmentIds,
  ) async =>
      taskRecords
          .where((t) =>
              t.projectId == projectId &&
              enrolmentIds.contains(t.projectBeneficiaryClientReferenceId))
          .toList();

  @override
  Future<void> createEnrolment(ProjectBeneficiaryModel enrolment) async {
    enrolmentRecords.add(enrolment);
  }

  @override
  Future<void> createTask(TaskModel task) async {
    taskRecords.add(task);
  }

  /// Adds a household in [village] with the given people. Dates of birth are
  /// `dd/MM/yyyy`, as registration stores them. The first person is the head.
  void addHousehold(
    String id, {
    required String village,
    required int memberCount,
    required List<({String id, String name, String? dob, Gender? gender})>
        people,
  }) {
    households.add(HouseholdModel(
      clientReferenceId: id,
      memberCount: memberCount,
      tenantId: 'mz',
      address: AddressModel(
        relatedClientReferenceId: id,
        latitude: 12.5,
        longitude: 77.25,
        locationAccuracy: 4.0,
        locality: LocalityModel(code: village, name: village),
      ),
    ));
    for (var i = 0; i < people.length; i++) {
      final person = people[i];
      this.people.add(IndividualModel(
            clientReferenceId: person.id,
            tenantId: 'mz',
            dateOfBirth: person.dob,
            gender: person.gender,
            name: NameModel(
              individualClientReferenceId: person.id,
              givenName: person.name,
            ),
          ));
      members.add(HouseholdMemberModel(
        clientReferenceId: 'MEM-${person.id}',
        householdClientReferenceId: id,
        individualClientReferenceId: person.id,
        isHeadOfHousehold: i == 0,
      ));
    }
  }
}
