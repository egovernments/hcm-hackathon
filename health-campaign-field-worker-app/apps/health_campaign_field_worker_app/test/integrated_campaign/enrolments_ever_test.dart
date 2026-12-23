import 'dart:ffi';

import 'package:digit_data_model/data_model.dart';
import 'package:drift/drift.dart';
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_data.dart';
// ignore: depend_on_referenced_packages
import 'package:sqlite3/open.dart';

/// The app's own two tables in an in-memory database. The app's store always
/// opens an encrypted file, so it cannot be used in a test.
class _TestDatabase extends GeneratedDatabase {
  _TestDatabase() : super(NativeDatabase.memory());

  late final members = $HouseholdMemberTable(this);
  late final enrolments = $ProjectBeneficiaryTable(this);

  @override
  Iterable<TableInfo<Table, dynamic>> get allTables => [members, enrolments];

  @override
  int get schemaVersion => 1;
}

void main() {
  open.overrideFor(
    OperatingSystem.linux,
    () => DynamicLibrary.open('libsqlite3.so.0'),
  );
  late _TestDatabase db;

  Future<void> addPerson(
    String person, {
    required String household,
    String project = 'P1',
    bool removed = false,
  }) async {
    await db.into(db.members).insert(HouseholdMemberCompanion.insert(
          clientReferenceId: 'MEM-$household-$person',
          householdClientReferenceId: Value(household),
          individualClientReferenceId: Value(person),
          isHeadOfHousehold: true,
          auditCreatedBy: const Value('USER'),
          isDeleted: Value(removed),
        ));
    await db.into(db.enrolments).insert(ProjectBeneficiaryCompanion.insert(
          clientReferenceId: 'ENR-$project-$person',
          projectId: Value(project),
          beneficiaryClientReferenceId: Value(person),
          dateOfRegistration: 1,
          auditCreatedBy: const Value('USER'),
          isDeleted: Value(removed),
        ));
  }

  Future<List<HouseholdEnrolment>> find(List<String> households) =>
      findEnrolmentsEver(
        db,
        members: db.members,
        enrolments: db.enrolments,
        projectId: 'P1',
        householdIds: households,
      );

  setUp(() => db = _TestDatabase());
  tearDown(() => db.close());

  test('people who were removed are found with their household', () async {
    await addPerson('HEAD', household: 'HH-1', removed: true);
    await addPerson('CHILD', household: 'HH-1');

    expect(
      await find(['HH-1']),
      unorderedEquals([
        (enrolmentId: 'ENR-P1-HEAD', householdId: 'HH-1'),
        (enrolmentId: 'ENR-P1-CHILD', householdId: 'HH-1'),
      ]),
    );
  });

  test('other households and other projects are left out', () async {
    await addPerson('A', household: 'HH-1');
    await addPerson('B', household: 'HH-2');
    await addPerson('C', household: 'HH-1', project: 'P2');

    expect(
        await find(['HH-1']), [(enrolmentId: 'ENR-P1-A', householdId: 'HH-1')]);
  });
}
