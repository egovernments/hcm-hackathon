// A stand-alone preview of the integrated-visit screens with sample data.
// No login, no server, no phone database: everything lives in memory and is
// lost when the preview is closed. On a phone or emulator:
//   flutter run -t lib/integrated_campaign/demo/demo_main.dart
// It cannot run in a browser (the app's database library is phone-only).
// `test/integrated_campaign/recording_test.dart` records it as videos.
import 'package:digit_data_model/data_model.dart';
import 'package:flutter/material.dart';

import '../condition_evaluator.dart';
import '../integrated_config.dart';
import '../integrated_data.dart';
import '../integrated_service.dart';
import '../pages/integrated_village_page.dart';
import 'demo_register_page.dart';

void main() => runApp(const DemoApp());

const _villages = {
  'RAMPUR': 'Rampur',
  'MADHOPUR': 'Madhopur',
  'DEVGAON': 'Devgaon',
};

final _dates = {
  '22 Dec 2026': DateTime(2026, 12, 22, 10),
  '22 Jan 2027': DateTime(2027, 1, 22, 10),
  '5 Feb 2027': DateTime(2027, 2, 5, 10),
  '5 Apr 2027': DateTime(2027, 4, 5, 10),
};

final _dec22 = DateTime(2026, 12, 22).millisecondsSinceEpoch;
final _jan22 = DateTime(2027, 1, 22).millisecondsSinceEpoch;
final _feb5 = DateTime(2027, 2, 5).millisecondsSinceEpoch;
final _jan31 = DateTime(2027, 1, 31, 23, 59, 59).millisecondsSinceEpoch;
final _mar31 = DateTime(2027, 3, 31, 23, 59, 59).millisecondsSinceEpoch;

Map<String, Object?> _rule(
  String condition,
  String id,
  String name, {
  int quantity = 1,
  int? perMembers,
}) =>
    {
      'condition': condition,
      if (perMembers != null) 'perMembers': perMembers,
      'ProductVariants': [
        {'productVariantId': id, 'name': name, 'quantity': quantity},
      ],
    };

Map<String, Object?> _polio(int startDate) => {
      'code': 'POLIO',
      'name': 'Polio',
      'beneficiaryType': 'INDIVIDUAL',
      'startDate': startDate,
      'endDate': _mar31,
      'doseCriteria': [_rule('age<60', 'PVAR-OPV', 'OPV')],
    };

Map<String, Object?> _smc(int startDate) => {
      'code': 'SMC',
      'name': 'SMC',
      'beneficiaryType': 'INDIVIDUAL',
      'startDate': startDate,
      'endDate': _mar31,
      'doseCriteria': [
        _rule('3<=age<12', 'PVAR-SPAQ-75', 'SPAQ 75mg'),
        _rule('12<=age<60', 'PVAR-SPAQ-150', 'SPAQ 150mg'),
      ],
    };

Map<String, Object?> _bedNets(int startDate, [int? endDate]) => {
      'code': 'BEDNET',
      'name': 'Bed nets',
      'beneficiaryType': 'HOUSEHOLD',
      'startDate': startDate,
      'endDate': endDate ?? _mar31,
      'doseCriteria': [
        _rule('memberCount>=1', 'PVAR-NET', 'Net', perMembers: 2),
      ],
    };

Map<String, Object?> _vitaminA(int startDate) => {
      'code': 'VITA',
      'name': 'Vitamin A',
      'beneficiaryType': 'INDIVIDUAL',
      'startDate': startDate,
      'endDate': _mar31,
      'doseCriteria': [
        _rule('age>=6 && age<60', 'PVAR-VITA', 'Vitamin A capsule'),
      ],
    };

Map<String, Object?> _ironTablets(int startDate) => {
      'code': 'IFA',
      'name': 'Iron tablets',
      'beneficiaryType': 'INDIVIDUAL',
      'startDate': startDate,
      'endDate': _mar31,
      'doseCriteria': [
        _rule(
          "gender=='FEMALE' && pregnant==true",
          'PVAR-IFA',
          'Iron tablet',
          quantity: 30,
        ),
      ],
    };

/// One campaign, one project per village. Each project's
/// `additionalDetails.interventions` lists what runs in that village, with
/// the dates delivery is open. Every village here has one delivery live from
/// 22 Dec and two that start later, so their dates overlap. All end on
/// 31 Mar, except Devgaon's Bed nets, which end early on 31 Jan.
final _projectInterventions = <String, List<Map<String, Object?>>>{
  'RAMPUR': [_polio(_dec22), _smc(_jan22), _bedNets(_feb5)],
  'MADHOPUR': [_vitaminA(_dec22), _polio(_jan22), _ironTablets(_feb5)],
  'DEVGAON': [_bedNets(_dec22, _jan31), _vitaminA(_jan22), _smc(_feb5)],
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

  /// The settings of the selected village's own project.
  IntegratedCampaignConfig get _config =>
      IntegratedCampaignConfig.parse(_projectInterventions[_village]).config!;
  late String _village = widget.village;
  late String _date = widget.dateLabel ?? _dates.keys.first;

  /// Which deliveries of the selected village read each question.
  DemoQuestionUse _questionUse() {
    final byVariable = <String, List<String>>{};
    for (final intervention in _config.interventions) {
      for (final criterion in intervention.criteria) {
        for (final name
            in ConditionEvaluator.variablesIn(criterion.condition)) {
          final list = byVariable.putIfAbsent(name, () => []);
          if (!list.contains(intervention.name)) list.add(intervention.name);
        }
      }
    }
    List<String> of(List<String> names) => {
          for (final name in names) ...?byVariable[name],
        }.toList();

    return DemoQuestionUse(
      dateOfBirth: of(['age', 'ageInMonths', 'ageInYears']),
      memberCount: of(['memberCount']),
      gender: of(['gender']),
      pregnant: of(['pregnant']),
    );
  }

  void _open() {
    final service = IntegratedVisitService(
      config: _config,
      data: _data,
      context: IntegratedContext(
        projectId: 'PROJECT-$_village',
        tenantId: 'demo',
        userUuid: 'DEMO-WORKER',
        beneficiaryType: BeneficiaryType.individual,
        boundaryCode: _village,
        boundaryName: _villages[_village],
      ),
      clock: () => _dates[_date]!,
    );
    Navigator.of(context)
        .push(
          MaterialPageRoute<void>(
            builder: (_) => IntegratedVillagePage(
              service: service,
              settingsSavedAt: DateTime(2026, 12, 21).millisecondsSinceEpoch,
              onRegisterNew: (pageContext) async {
                // Stands in for the app's registration form.
                final family = await Navigator.of(pageContext).push<DemoFamily>(
                  MaterialPageRoute(
                    builder: (_) => DemoRegisterPage(
                      village: _villages[_village]!,
                      use: _questionUse(),
                    ),
                  ),
                );
                if (family == null) return;
                final id = 'NEW-${_data.households.length + 1}';
                _data.addFamily(
                    id, _village, family.memberCount, family.people);
                final visit = await service.loadHousehold('HH-$id');
                if (visit != null) await service.ensureEnrolled(visit);
              },
            ),
          ),
        )
        .then((_) => setState(() {}));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Integrated visit preview')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text(
            'Sample data only. One campaign; each village has its own '
            'project with its own deliveries and dates. Pick a village and '
            'a date, then open the visit.',
          ),
          const SizedBox(height: 16),
          DropdownButtonFormField<String>(
            key: const Key('demo-village'),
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
            key: const Key('demo-date'),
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
            key: const Key('demo-open'),
            onPressed: _open,
            icon: const Icon(Icons.diversity_1),
            label: const Text('Open Integrated Visit'),
          ),
          const SizedBox(height: 24),
          Text('Delivery records saved so far: ${_data.taskRecords.length}'),
          for (final task in _data.taskRecords.reversed.take(16))
            Text(
              '• ${task.address?.locality?.name ?? ''}: '
              '${_field(task, 'interventionName')} to '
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

/// The sample list on each village's project, as its
/// `additionalDetails.interventions` would hold it.
List<Map<String, Object?>> demoInterventionsOf(String village) =>
    _projectInterventions[village]!;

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
    addFamily(
        'DEVI',
        'RAMPUR',
        5,
        const [
          DemoPerson(
              name: 'Sunita Devi', dateOfBirth: '01/05/1996', female: true),
          DemoPerson(
              name: 'Ravi Devi', dateOfBirth: '30/11/2022', female: false),
        ],
        enrol: true);
    addFamily(
        'VERMA',
        'MADHOPUR',
        4,
        const [
          DemoPerson(
              name: 'Anita Verma', dateOfBirth: '11/11/1993', female: true),
          DemoPerson(
              name: 'Kabir Verma', dateOfBirth: '05/12/2024', female: false),
        ],
        enrol: true);
    addFamily(
        'TIWARI',
        'DEVGAON',
        3,
        const [
          DemoPerson(
              name: 'Ramesh Tiwari', dateOfBirth: '09/09/1980', female: false),
          DemoPerson(
              name: 'Chhotu Tiwari', dateOfBirth: '18/07/2024', female: false),
        ],
        enrol: true);
  }

  String nameOf(String id) {
    for (final person in people) {
      if (person.clientReferenceId == id) return person.name?.givenName ?? id;
    }
    for (final member in members) {
      if (member.householdClientReferenceId == id && member.isHeadOfHousehold) {
        return '${nameOf(member.individualClientReferenceId ?? '')} family';
      }
    }

    return id;
  }

  void addFamily(
    String id,
    String village,
    int memberCount,
    List<DemoPerson> family, {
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
      final person = family[i];
      final personId = 'IND-$id-$i';
      people.add(IndividualModel(
        clientReferenceId: personId,
        tenantId: 'demo',
        dateOfBirth: person.dateOfBirth,
        gender: person.female == null
            ? null
            : (person.female! ? Gender.female : Gender.male),
        name: NameModel(
          individualClientReferenceId: personId,
          givenName: person.name,
        ),
        // The extra registration answer travels on the individual, the same
        // place the real form keeps its additional fields.
        additionalFields: IndividualAdditionalFields(
          version: 1,
          fields: [AdditionalField('pregnant', person.pregnant.toString())],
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
          projectId: 'PROJECT-$village',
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
      members.where((m) => ids.contains(m.householdClientReferenceId)).toList();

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
              enrolmentIds.contains(t.projectBeneficiaryClientReferenceId))
          .toList();

  @override
  Future<void> createEnrolment(ProjectBeneficiaryModel enrolment) async =>
      enrolmentRecords.add(enrolment);

  @override
  Future<void> createTask(TaskModel task) async => taskRecords.add(task);
}
