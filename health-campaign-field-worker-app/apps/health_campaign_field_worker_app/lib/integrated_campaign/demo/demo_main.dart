// A stand-alone preview of the integrated-visit screens with sample data.
// No login, no server, no phone database: everything lives in memory and is
// lost when the preview is closed. On a phone or emulator:
//   flutter run -t lib/integrated_campaign/demo/demo_main.dart
// It cannot run in a browser (the app's database library is phone-only).
// `test/integrated_campaign/screenshots_test.dart` renders it to pictures.
import 'package:digit_data_model/data_model.dart';
import 'package:flutter/material.dart';

import '../integrated_config.dart';
import '../integrated_data.dart';
import '../integrated_service.dart';
import '../pages/integrated_village_page.dart';

void main() => runApp(const DemoApp());

const _villages = {
  'RAMPUR': 'Rampur',
  'SITAPUR': 'Sitapur',
  'DEVGAON': 'Devgaon',
  'MADHOPUR': 'Madhopur',
};

final _dates = {
  '22 Dec 2026': DateTime(2026, 12, 22, 10),
  '22 Jan 2027 (one month later)': DateTime(2027, 1, 22, 10),
};

const _sampleConfig = <String, Object?>{
  'version': 1,
  'interventions': [
    {
      'code': 'POLIO',
      'name': 'Polio',
      'target': 'INDIVIDUAL',
      'doseCriteria': [
        {
          'condition': 'age<60',
          'ProductVariants': [
            {'productVariantId': 'PVAR-OPV', 'name': 'OPV', 'quantity': 1},
          ],
        },
      ],
    },
    {
      'code': 'SMC',
      'name': 'SMC',
      'target': 'INDIVIDUAL',
      'doseCriteria': [
        {
          'condition': '3<=age<12',
          'ProductVariants': [
            {
              'productVariantId': 'PVAR-SPAQ-75',
              'name': 'SPAQ 75mg',
              'quantity': 1,
            },
          ],
        },
        {
          'condition': '12<=age<60',
          'ProductVariants': [
            {
              'productVariantId': 'PVAR-SPAQ-150',
              'name': 'SPAQ 150mg',
              'quantity': 1,
            },
          ],
        },
      ],
    },
    {
      'code': 'BEDNET',
      'name': 'Bed nets',
      'target': 'HOUSEHOLD',
      'doseCriteria': [
        {
          'condition': 'memberCount>=1',
          'perMembers': 2,
          'ProductVariants': [
            {'productVariantId': 'PVAR-NET', 'name': 'Net', 'quantity': 1},
          ],
        },
      ],
    },
    {
      'code': 'VITA',
      'name': 'Vitamin A',
      'target': 'INDIVIDUAL',
      'doseCriteria': [
        {
          'condition': 'age>=6 && age<60',
          'ProductVariants': [
            {
              'productVariantId': 'PVAR-VITA',
              'name': 'Vitamin A capsule',
              'quantity': 1,
            },
          ],
        },
      ],
    },
  ],
  'defaults': {
    'POLIO': {'mode': 'REGISTER_AND_DELIVER'},
  },
  'villages': {
    // 3 of 4 active; one of the 3 is register only.
    'RAMPUR': {
      'SMC': {'mode': 'REGISTER_ONLY', 'deliverFrom': '2027-01-22'},
      'BEDNET': {'mode': 'REGISTER_AND_DELIVER'},
      'VITA': {'mode': 'NOT_ACTIVE'},
    },
    'SITAPUR': {
      'SMC': {'mode': 'REGISTER_AND_DELIVER'},
      'BEDNET': {'mode': 'NOT_ACTIVE'},
      'VITA': {'mode': 'REGISTER_AND_DELIVER'},
    },
    'DEVGAON': {
      'POLIO': {'mode': 'NOT_ACTIVE'},
      'BEDNET': {'mode': 'REGISTER_AND_DELIVER'},
    },
    // Two deliveries like Rampur, but only Polio is shared with it: here
    // the second one is Vitamin A. No SMC and no Bed nets.
    'MADHOPUR': {
      'VITA': {'mode': 'REGISTER_AND_DELIVER'},
      'SMC': {'mode': 'NOT_ACTIVE'},
      'BEDNET': {'mode': 'NOT_ACTIVE'},
    },
  },
};

class DemoApp extends StatelessWidget {
  const DemoApp({super.key, this.village = 'RAMPUR', this.dateLabel});

  final String village;
  final String? dateLabel;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Integrated visit preview',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFFC84C0E)),
        useMaterial3: true,
      ),
      // Phone-sized column, so it looks like the app on a wide screen.
      builder: (context, child) => ColoredBox(
        color: Colors.grey.shade300,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: child,
          ),
        ),
      ),
      home: DemoHome(village: village, dateLabel: dateLabel),
    );
  }
}

class DemoHome extends StatefulWidget {
  const DemoHome({super.key, this.village = 'RAMPUR', this.dateLabel});

  final String village;
  final String? dateLabel;

  @override
  State<DemoHome> createState() => _DemoHomeState();
}

class _DemoHomeState extends State<DemoHome> {
  final _data = _demoData;
  final _config = IntegratedCampaignConfig.parse(_sampleConfig).config!;
  late String _village = widget.village;
  late String _date = widget.dateLabel ?? _dates.keys.first;
  int _newFamilies = 0;

  void _open() {
    final service = IntegratedVisitService(
      config: _config,
      data: _data,
      context: IntegratedContext(
        projectId: 'DEMO-PROJECT',
        tenantId: 'demo',
        userUuid: 'DEMO-WORKER',
        beneficiaryType: BeneficiaryType.individual,
        boundaryCode: _village,
        boundaryName: _villages[_village],
      ),
      clock: () => _dates[_date]!,
    );
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => IntegratedVillagePage(
          service: service,
          settingsSavedAt: DateTime(2026, 12, 21).millisecondsSinceEpoch,
          onRegisterNew: (_) async {
            // Stands in for the app's registration form.
            _newFamilies++;
            final id = 'NEW-$_newFamilies';
            _data.addFamily(id, _village, 4, [
              ('New Family $_newFamilies', '01/01/1992'),
              ('New Child $_newFamilies', '15/06/2025'),
            ]);
            final visit = await service.loadHousehold('HH-$id');
            if (visit != null) await service.ensureEnrolled(visit);
          },
        ),
      ),
    ).then((_) => setState(() {}));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Integrated visit preview')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text(
            'Sample data only. One campaign with Polio, SMC, Bed nets and '
            'Vitamin A. Pick a village and a date, then open the visit.',
          ),
          const SizedBox(height: 16),
          DropdownButtonFormField<String>(
            value: _village,
            decoration: const InputDecoration(
              labelText: 'Village',
              border: OutlineInputBorder(),
            ),
            items: [
              for (final entry in _villages.entries)
                DropdownMenuItem(value: entry.key, child: Text(entry.value)),
            ],
            onChanged: (value) => setState(() => _village = value!),
          ),
          const SizedBox(height: 16),
          DropdownButtonFormField<String>(
            value: _date,
            decoration: const InputDecoration(
              labelText: "Today's date on the phone",
              border: OutlineInputBorder(),
            ),
            items: [
              for (final label in _dates.keys)
                DropdownMenuItem(value: label, child: Text(label)),
            ],
            onChanged: (value) => setState(() => _date = value!),
          ),
          const SizedBox(height: 24),
          FilledButton.icon(
            onPressed: _open,
            icon: const Icon(Icons.diversity_1),
            label: const Text('Open Integrated Visit'),
          ),
          const SizedBox(height: 24),
          Text('Delivery records saved so far: ${_data.taskRecords.length}'),
          for (final task in _data.taskRecords.reversed.take(12))
            Text(
              '• ${_field(task, 'interventionName')}: '
              '${_data.nameOf(_field(task, 'integratedSubjectId'))} '
              '(${task.resources?.map((r) => r.quantity).join('+')})',
              style: Theme.of(context).textTheme.bodySmall,
            ),
        ],
      ),
    );
  }

  static String _field(TaskModel task, String key) {
    for (final field
        in task.additionalFields?.fields ?? const <AdditionalField>[]) {
      if (field.key == key) return '${field.value}';
    }

    return '';
  }
}

/// Shared by every start of the preview, so records survive a restart of
/// the widget tree.
final _demoData = _MemoryData()..seed();

/// Date choices of the preview.
List<String> get demoDateLabels => _dates.keys.toList();

/// The phone database, in memory.
class _MemoryData implements IntegratedDataSource {
  final households = <HouseholdModel>[];
  final members = <HouseholdMemberModel>[];
  final people = <IndividualModel>[];
  final enrolmentRecords = <ProjectBeneficiaryModel>[];
  final taskRecords = <TaskModel>[];

  void seed() {
    addFamily('DEVI', 'RAMPUR', 5, [
      ('Sunita Devi', '01/05/1996'),
      ('Baby Devi', '10/04/2026'),
      ('Ravi Devi', '30/11/2022'),
    ], enrol: true);
    addFamily('KHAN', 'RAMPUR', 2, [
      ('Imran Khan', '02/02/1990'),
    ], enrol: true);
    addFamily('YADAV', 'RAMPUR', 6, [
      ('Meena Yadav', '12/08/1988'),
      ('Pinky Yadav', '03/03/2024'),
      ('Golu Yadav', null),
    ], enrol: true);
    addFamily('SINGH', 'SITAPUR', 4, [
      ('Harpreet Singh', '20/10/1991'),
      ('Simran Singh', '05/09/2025'),
    ], enrol: true);
    addFamily('PATEL', 'SITAPUR', 3, [
      ('Kiran Patel', '14/02/1995'),
      ('Aarav Patel', '01/12/2023'),
    ], enrol: true);
    addFamily('VERMA', 'MADHOPUR', 5, [
      ('Anita Verma', '11/11/1993'),
      ('Kabir Verma', '05/12/2024'),
      ('Tara Verma', '20/08/2026'),
    ], enrol: true);
    addFamily('ANSARI', 'MADHOPUR', 3, [
      ('Salma Ansari', '07/07/1997'),
      ('Zoya Ansari', '15/10/2023'),
    ], enrol: true);
    addFamily('TIWARI', 'DEVGAON', 7, [
      ('Ramesh Tiwari', '09/09/1980'),
      ('Chhotu Tiwari', '18/07/2024'),
    ], enrol: true);
  }

  String nameOf(String id) {
    for (final person in people) {
      if (person.clientReferenceId == id) return person.name?.givenName ?? id;
    }
    for (final member in members) {
      if (member.householdClientReferenceId == id &&
          member.isHeadOfHousehold) {
        return '${nameOf(member.individualClientReferenceId ?? '')} family';
      }
    }

    return id;
  }

  void addFamily(
    String id,
    String village,
    int memberCount,
    List<(String, String?)> family, {
    bool enrol = false,
  }) {
    final householdId = 'HH-$id';
    households.add(HouseholdModel(
      clientReferenceId: householdId,
      memberCount: memberCount,
      tenantId: 'demo',
      address: AddressModel(
        relatedClientReferenceId: householdId,
        locality: LocalityModel(code: village, name: _villages[village]),
      ),
    ));
    for (var i = 0; i < family.length; i++) {
      final personId = 'IND-$id-$i';
      people.add(IndividualModel(
        clientReferenceId: personId,
        tenantId: 'demo',
        dateOfBirth: family[i].$2,
        name: NameModel(
          individualClientReferenceId: personId,
          givenName: family[i].$1,
        ),
      ));
      members.add(HouseholdMemberModel(
        clientReferenceId: 'MEM-$personId',
        householdClientReferenceId: householdId,
        individualClientReferenceId: personId,
        isHeadOfHousehold: i == 0,
      ));
      if (enrol) {
        enrolmentRecords.add(ProjectBeneficiaryModel(
          clientReferenceId: 'ENR-$personId',
          projectId: 'DEMO-PROJECT',
          beneficiaryClientReferenceId: personId,
          dateOfRegistration: 0,
        ));
      }
    }
  }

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
          .where((m) => ids.contains(m.householdClientReferenceId))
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
          .where((e) => beneficiaryIds.contains(e.beneficiaryClientReferenceId))
          .toList();

  @override
  Future<List<TaskModel>> tasks(
    String projectId,
    List<String> enrolmentIds,
  ) async =>
      taskRecords
          .where((t) =>
              enrolmentIds.contains(t.projectBeneficiaryClientReferenceId))
          .toList();

  @override
  Future<void> createEnrolment(ProjectBeneficiaryModel enrolment) async =>
      enrolmentRecords.add(enrolment);

  @override
  Future<void> createTask(TaskModel task) async => taskRecords.add(task);
}
