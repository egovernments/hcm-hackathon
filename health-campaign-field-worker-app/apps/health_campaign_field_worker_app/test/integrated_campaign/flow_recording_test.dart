// Records the demo videos that start at login: one per village, one on the
// output of the backend's campaign merge, one that shows everything, and one
// where the app merges two campaigns of the same locality on the phone. Does nothing in a normal test
// run. To record, from the app folder:
//   test/integrated_campaign/record_flow_videos.sh
//
// Real in these videos: the integrated-visit screens, the download and
// storage of the project's list, planning and saving of deliveries.
// Stand-ins: the login, project, village and home screens (`flow_shell.dart`),
// the registration form, the server (a local one) and the phone database
// (memory).
import 'dart:convert';
import 'dart:io';

import 'package:digit_data_model/data_model.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/demo/demo_main.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/demo/demo_register_page.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/pages/integrated_format.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'flow_recorder.dart';
import 'flow_shell.dart';

const _limit = Timeout(Duration(minutes: 20));
final _jan = DateTime(2027, 1, 22, 10);
final _feb = DateTime(2027, 2, 5, 10);

const rampur = FlowProject(
  id: 'PROJECT-RAMPUR',
  name: 'Integrated Campaign 2026 - Rampur',
  villageCode: 'RAMPUR',
  villageName: 'Rampur',
);
const madhopur = FlowProject(
  id: 'PROJECT-MADHOPUR',
  name: 'Integrated Campaign 2026 - Madhopur',
  villageCode: 'MADHOPUR',
  villageName: 'Madhopur',
);
const devgaon = FlowProject(
  id: 'PROJECT-DEVGAON',
  name: 'Integrated Campaign 2026 - Devgaon',
  villageCode: 'DEVGAON',
  villageName: 'Devgaon',
);
const villageProjects = [rampur, madhopur, devgaon];

/// What the server holds on each village's project.
final villageLists = <String, Object?>{
  for (final project in villageProjects)
    project.id: demoInterventionsOf(project.villageCode),
};

/// Families registered before the videos start, one per village.
void seedVillages(FlowRecorder r) {
  r.data
    ..addFamily('DEVI', rampur, 5, const [
      DemoPerson(name: 'Sunita Devi', dateOfBirth: '01/05/1996', female: true),
      DemoPerson(name: 'Ravi Devi', dateOfBirth: '30/11/2022', female: false),
    ])
    ..addFamily('VERMA', madhopur, 4, const [
      DemoPerson(name: 'Anita Verma', dateOfBirth: '11/11/1993', female: true),
      DemoPerson(name: 'Kabir Verma', dateOfBirth: '05/12/2024', female: false),
    ])
    ..addFamily('TIWARI', devgaon, 3, const [
      DemoPerson(
          name: 'Ramesh Tiwari', dateOfBirth: '09/09/1980', female: false),
      DemoPerson(
          name: 'Chhotu Tiwari', dateOfBirth: '18/07/2024', female: false),
    ]);
}

Future<void> deliver(FlowRecorder r, String code, String subject) async {
  await r.tapKey('integrated-deliver-$code-$subject');
  await r.hold(1.5);
  await r.tapKey('integrated-confirm');
}

Future<void> deliverAll(FlowRecorder r) async {
  await r.tapKey('integrated-deliver-all');
  await r.hold(2.5);
  await r.tapKey('integrated-confirm-all');
}

/// Leaves the visit, moves the phone's date on and opens the visit again.
Future<void> toDate(FlowRecorder r, DateTime date) async {
  await r.back();
  await r.back();
  await r.setDate(
    date,
    'Later. The date on the phone is now '
    '${formatDay(date.millisecondsSinceEpoch)}.\n'
    'The worker opens Register and Delivery again.',
    3.5,
  );
  await r.openVisit();
}

/// Sets the stage up, runs [script] and writes the list of pictures.
Future<void> film(
  WidgetTester tester,
  String name,
  Map<String, Object?> lists,
  Future<void> Function(FlowRecorder r) script,
) async {
  await tester.runAsync(loadAppFonts);
  debugDisableShadows = false;
  tester.view.physicalSize = const Size(420, 960);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  SharedPreferences.setMockInitialValues({});
  // A test run blocks network calls; the download goes to a local server.
  final overrides = HttpOverrides.current;
  HttpOverrides.global = null;
  final server = (await tester.runAsync(() => ProjectServer.start(lists)))!;
  final r = FlowRecorder(tester, server)..begin(name);
  try {
    await script(r);
    r.end();
  } finally {
    await tester.runAsync(server.stop);
    HttpOverrides.global = overrides;
    debugDisableShadows = true;
  }
}

// ── The merged campaigns ──

const _mergedPath = '../../../integrated-campaign-data/part2/merged.json';
const nnassanpete = FlowProject(
  id: 'MERGED-NNASSANPETE',
  name: 'Integrated Campaign - Nnassanpete',
  villageCode: 'IN_KA_020_001',
  villageName: 'Nnassanpete',
  district: 'Karnataka',
  block: 'IN_KA_020',
  villageLabel: 'Ward',
);
const garma = FlowProject(
  id: 'MERGED-GARMA',
  name: 'Integrated Campaign - Garma',
  villageCode: 'IN_KA_002_002',
  villageName: 'Garma',
  district: 'Karnataka',
  block: 'IN_KA_002',
  villageLabel: 'Ward',
);

TextStyle _slideText(double size,
        {Color color = const Color(0xFF363636),
        FontWeight weight = FontWeight.w400}) =>
    TextStyle(
      fontFamily: 'Roboto',
      fontSize: size,
      height: 1.3,
      color: color,
      fontWeight: weight,
      decoration: TextDecoration.none,
    );

Widget _slide(String title, List<Widget> children) => Padding(
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title,
              style: _slideText(24,
                  color: const Color(0xFF0B4B66), weight: FontWeight.w700)),
          const SizedBox(height: 16),
          ...children,
        ],
      ),
    );

Widget _box(String title, String line1, String line2, Color color) => Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border(left: BorderSide(color: color, width: 6)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title,
              style: _slideText(19, color: color, weight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text(line1, style: _slideText(15)),
          Text(line2, style: _slideText(14, color: const Color(0xFF787878))),
        ],
      ),
    );

void main() {
  final record = Platform.environment['RECORD_INTEGRATED_FLOW'] == '1';

  // One campaign in Rampur, start to end. Without [boundary] the village
  // screen is left out.
  Future<void> rampurFlow(
    WidgetTester tester,
    String name, {
    required String intro,
    bool boundary = true,
  }) =>
      film(tester, name, villageLists, (r) async {
        seedVillages(r);
        r.caption.value = intro;
        await r.start(villageProjects, boundary: boundary);
        await r.hold(4);
        await r.loginAndSelect(
          rampur,
          boundary: boundary,
          user: 'worker.rampur',
          projectsCaption: 'The projects assigned to this worker.\n'
              'Each village has its own project.',
          downloadCaption: 'Online once: the Rampur project is downloaded\n'
              'with its own list of tasks:\n'
              'Polio, SMC, Bed nets.',
          homeCaption: 'Home. The project came with a list of tasks,\n'
              'so the Register and Delivery tile is shown.\n'
              'From here everything works offline.',
        );
        await r.enrolExisting(rampur);
        await r.openVisit();
        await r.say(
          '22 Dec. Polio has started: delivery is live.\n'
          'SMC starts 22 Jan and Bed nets 5 Feb:\n'
          'registration is on, delivery is not.',
          6.5,
        );

        // Register.
        await r.tapKey('integrated-register-new');
        await r.say(
          'REGISTER. One registration covers all three.\n'
          'Each question shows which delivery it decides.',
          5,
        );
        await r.say('Number of members decides Bed nets', 1.5);
        await r.type('reg-members', '4');
        await r.type('reg-name-0', 'Farida Sheikh');
        await r.say('Date of birth decides Polio and SMC', 1.5);
        await r.type('reg-dob-0', '14/03/1998');
        await r.tapKey('reg-female-0');
        await r.say('Add her child, 18 months old', 1.5);
        await r.tapKey('reg-add');
        await r.type('reg-name-1', 'Ayaan Sheikh');
        await r.type('reg-dob-1', '10/06/2025');
        await r.tapKey('reg-male-1');
        await r.tapKey('reg-save');
        await r.say('Registered. The family is in the list.', 2.5);

        // Deliver what is live.
        await r.tapKey('integrated-household-HH-NEW1');
        await r.say(
          'Registered for all three at once.\n'
          'Only Polio has a Deliver button today.\n'
          'SMC and Bed nets show their start date.',
          6.5,
        );
        await deliver(r, 'POLIO', 'IND-NEW1-1');
        await r.say('Polio is marked delivered: green tick.', 4);

        // Next date.
        await toDate(r, _jan);
        await r.say('22 Jan. SMC has started: it is live now.', 4.5);
        await r.tapKey('integrated-household-HH-NEW1');
        await r.say(
          'SMC had no button before. Now it has one.\n'
          'Polio from December is still green.',
          5.5,
        );
        await deliver(r, 'SMC', 'IND-NEW1-1');
        await r.say('SMC is marked delivered. Bed nets still wait.', 4);

        // Overlap: two live at once for a family not yet visited.
        await r.back();
        await r.say(
          'OVERLAP: the Devi family was not visited in December.',
          2.5,
        );
        await r.tapKey('integrated-household-HH-DEVI');
        await r.say(
          'Polio and SMC are both live on the same day.\n'
          'Both can be given in one visit.',
          5.5,
        );
        await deliverAll(r);
        await r.say('Two deliveries, one visit, both green.', 4);

        // Third date.
        await toDate(r, _feb);
        await r.say('5 Feb. Bed nets have started: all three are live.', 4.5);
        await r.tapKey('integrated-household-HH-NEW1');
        await r.say(
            'Bed nets now have a Deliver button: 4 members, 2 nets.', 4);
        await deliver(r, 'BEDNET', 'HH-NEW1');
        await r.say(
          'All three green: given on 22 Dec, 22 Jan and 5 Feb.\n'
          'Registered once.',
          5.5,
        );

        // Overlap: a family that registers late gets everything at once.
        await r.back();
        await r.say(
          'OVERLAP: a new family arrives on 5 Feb,\n'
          'when all three deliveries are live.',
          3.5,
        );
        await r.tapKey('integrated-register-new');
        await r.type('reg-members', '3');
        await r.type('reg-name-0', 'Meera Joshi');
        await r.type('reg-dob-0', '08/08/1995');
        await r.tapKey('reg-female-0');
        await r.tapKey('reg-add');
        await r.type('reg-name-1', 'Anu Joshi');
        await r.type('reg-dob-1', '20/05/2026');
        await r.tapKey('reg-female-1');
        await r.tapKey('reg-save');
        await r.hold(1.5);
        await r.tapKey('integrated-household-HH-NEW2');
        await r.say(
          'Registered and delivered in the same visit:\n'
          'Polio, SMC and Bed nets are all due now.',
          5.5,
        );
        await deliverAll(r);
        await r.say('Registration and three deliveries in one visit.', 4.5);
        await r.back();
        await r.say('Rampur totals for each delivery.', 5);
        await r.back();
        await r.say(
          'Back on the home screen. ${r.data.taskRecords.length} deliveries are saved\n'
          'on the phone, each with its type.\n'
          'Sync Data sends them when the phone is online.',
          6,
        );
      });

  testWidgets(
    'flow video: 4_login_rampur',
    (tester) => rampurFlow(
      tester,
      '4_login_rampur',
      intro: 'Village 1 of 3 · Rampur\n'
          'The complete flow: login, project, village,\n'
          'then the integrated visit.',
    ),
    skip: !record,
    timeout: _limit,
  );

  testWidgets(
    'flow video: 10_final_normal_flow',
    (tester) => rampurFlow(
      tester,
      '10_final_normal_flow',
      boundary: false,
      intro: 'Case 1 · One campaign, no merging\n'
          'Login, project, then register and deliver\n'
          'each task when its dates open.',
    ),
    skip: !record,
    timeout: _limit,
  );

  testWidgets('flow video: 5_login_madhopur', (tester) async {
    await film(tester, '5_login_madhopur', villageLists, (r) async {
      seedVillages(r);
      r.caption.value = 'Village 2 of 3 · Madhopur\n'
          'The complete flow: login, project, village,\n'
          'then the integrated visit.';
      await r.start(villageProjects);
      await r.hold(4);
      await r.loginAndSelect(
        madhopur,
        user: 'worker.madhopur',
        projectsCaption: 'The projects assigned to this worker.\n'
            'Each village has its own project.',
        downloadCaption: 'Online once: the Madhopur project is downloaded\n'
            'with its own list of tasks:\n'
            'Vitamin A, Polio, Iron tablets.',
        homeCaption: 'Home. The project came with a list of tasks,\n'
            'so the Register and Delivery tile is shown.\n'
            'From here everything works offline.',
      );
      await r.enrolExisting(madhopur);
      await r.openVisit();
      await r.say(
        '22 Dec. Vitamin A is live.\n'
        'Polio starts 22 Jan (in Rampur it was live already).\n'
        'Iron tablets start 5 Feb. No SMC, no Bed nets.',
        7,
      );

      await r.tapKey('integrated-register-new');
      await r.say(
        'REGISTER. Same form, but here the questions\n'
        'decide other deliveries. Members: not used.',
        5,
      );
      await r.type('reg-members', '3');
      await r.type('reg-name-0', 'Rekha Kumari');
      await r.say('Date of birth decides Vitamin A and Polio', 1.5);
      await r.type('reg-dob-0', '02/09/2000');
      await r.say('Gender and pregnancy decide Iron tablets', 1.5);
      await r.tapKey('reg-female-0');
      await r.tapKey('reg-pregnant-0');
      await r.hold(2.5);
      await r.say('Two children: 2 years 9 months, and 3 months', 1.5);
      await r.tapKey('reg-add');
      await r.type('reg-name-1', 'Munna Kumar');
      await r.type('reg-dob-1', '01/03/2024');
      await r.tapKey('reg-male-1');
      await r.tapKey('reg-add');
      await r.type('reg-name-2', 'Chhoti Kumari');
      await r.type('reg-dob-2', '15/09/2026');
      await r.tapKey('reg-female-2');
      await r.tapKey('reg-save');
      await r.say('Registered. The family is in the list.', 2.5);

      await r.tapKey('integrated-household-HH-NEW1');
      await r.say(
        'Rekha is pregnant: Iron tablets, from 5 Feb.\n'
        'Munna: Vitamin A today, Polio from 22 Jan.',
        6,
      );
      await r.reveal(find.byKey(const Key('integrated-line-POLIO-IND-NEW1-2')));
      await r.say(
        'Chhoti is 3 months old: registered for Polio only.\n'
        'Too young for Vitamin A (from 6 months), so no line.',
        5.5,
      );
      await deliver(r, 'VITA', 'IND-NEW1-1');
      await r.say('Vitamin A is marked delivered: green tick.', 4);

      await toDate(r, _jan);
      await r.say('22 Jan. Polio has started in Madhopur.', 4.5);
      await r.tapKey('integrated-household-HH-NEW1');
      await r.say(
        'Polio had no button before. Now both children have one.\n'
        'Vitamin A from December is still green.',
        5.5,
      );
      await deliverAll(r);
      await r.say('Polio is marked delivered for both.', 4);

      await r.back();
      await r.say(
          'OVERLAP: the Verma family was not visited in December.', 2.5);
      await r.tapKey('integrated-household-HH-VERMA');
      await r.say(
        'Kabir: Vitamin A and Polio are both live today.\n'
        'Anita is not pregnant: no Iron tablets line.',
        6,
      );
      await deliverAll(r);
      await r.say('Both given in one visit.', 3.5);

      await toDate(r, _feb);
      await r.say('5 Feb. Iron tablets have started.', 4);
      await r.tapKey('integrated-household-HH-NEW1');
      await r.say('Rekha now has a Deliver button: 30 tablets.', 4);
      await deliver(r, 'IFA', 'IND-NEW1-0');
      await r.say(
        'Every delivery of this family is green:\n'
        '22 Dec, 22 Jan and 5 Feb.',
        5.5,
      );
      await r.back();
      await r.say('Madhopur totals for each delivery.', 5);
      await r.back();
      await r.say(
        'Back on the home screen. ${r.data.taskRecords.length} deliveries are saved\n'
        'on the phone, each with its type.\n'
        'Sync Data sends them when the phone is online.',
        6,
      );
    });
  }, skip: !record, timeout: _limit);

  testWidgets('flow video: 6_login_devgaon', (tester) async {
    await film(tester, '6_login_devgaon', villageLists, (r) async {
      seedVillages(r);
      r.caption.value = 'Village 3 of 3 · Devgaon\n'
          'The complete flow: login, project, village,\n'
          'then the integrated visit.';
      await r.start(villageProjects);
      await r.hold(4);
      await r.loginAndSelect(
        devgaon,
        user: 'worker.devgaon',
        projectsCaption: 'The projects assigned to this worker.\n'
            'Each village has its own project.',
        downloadCaption: 'Online once: the Devgaon project is downloaded\n'
            'with its own list of tasks:\n'
            'Bed nets, Vitamin A, SMC.',
        homeCaption: 'Home. The project came with a list of tasks,\n'
            'so the Register and Delivery tile is shown.\n'
            'From here everything works offline.',
      );
      await r.enrolExisting(devgaon);
      await r.openVisit();
      await r.say(
        '22 Dec. Bed nets are live, until 31 Jan.\n'
        'Vitamin A starts 22 Jan, SMC starts 5 Feb.\n'
        'No Polio in this village.',
        7,
      );

      await r.tapKey('integrated-register-new');
      await r.say(
        'REGISTER a family of 7.\n'
        'Members decide the number of nets.',
        4,
      );
      await r.type('reg-members', '7');
      await r.type('reg-name-0', 'Lakshmi Gond');
      await r.type('reg-dob-0', '12/02/1990');
      await r.tapKey('reg-female-0');
      await r.tapKey('reg-add');
      await r.type('reg-name-1', 'Bittu Gond');
      await r.say('Date of birth decides Vitamin A and SMC', 1.5);
      await r.type('reg-dob-1', '10/08/2024');
      await r.tapKey('reg-male-1');
      await r.tapKey('reg-save');
      await r.say('Registered. The family is in the list.', 2.5);

      await r.tapKey('integrated-household-HH-NEW1');
      await r.say(
        '7 members, so 4 nets, live today.\n'
        'Bittu is registered for Vitamin A and SMC,\n'
        'which start later.',
        6.5,
      );
      await r.tapKey('integrated-deliver-BEDNET-HH-NEW1');
      await r.say('Only 3 nets are left: lower the quantity', 2);
      await r.tapKey('integrated-minus-PVAR-NET');
      await r.hold(1);
      await r.type('integrated-comment', 'Only 3 nets left');
      await r.tapKey('integrated-confirm');
      await r.say('Marked delivered with what was really given.', 4);

      await toDate(r, _jan);
      await r.say(
        '22 Jan. Vitamin A has started.\n'
        'OVERLAP: Bed nets are still live until 31 Jan.',
        5.5,
      );
      await r.tapKey('integrated-household-HH-NEW1');
      await r.say(
        'Vitamin A had no button before. Now it has one.\n'
        'Bed nets from December are still green.',
        5.5,
      );
      await deliver(r, 'VITA', 'IND-NEW1-1');
      await r.say('Vitamin A is marked delivered. SMC still waits.', 4);
      await r.back();
      await r.say('The Tiwari family was not visited in December.', 2.5);
      await r.tapKey('integrated-household-HH-TIWARI');
      await r.say(
        'Bed nets and Vitamin A are both live today:\n'
        'both in one visit.',
        5,
      );
      await deliverAll(r);
      await r.say('Both green. SMC starts 5 Feb.', 3.5);

      await toDate(r, _feb);
      await r.say(
        '5 Feb. SMC has started.\n'
        'OVERLAP: Bed nets closed on 31 Jan,\n'
        'Vitamin A and SMC are live.',
        6.5,
      );
      await r.tapKey('integrated-household-HH-NEW1');
      await r.say('SMC had no button before. Now it has one.', 4);
      await deliver(r, 'SMC', 'IND-NEW1-1');
      await r.say('All three green for this family.', 4.5);

      await r.back();
      await r.say(
        'A new family arrives on 5 Feb,\n'
        'after Bed nets have closed.',
        3.5,
      );
      await r.tapKey('integrated-register-new');
      await r.type('reg-members', '4');
      await r.type('reg-name-0', 'Asha Bai');
      await r.type('reg-dob-0', '03/03/1992');
      await r.tapKey('reg-female-0');
      await r.tapKey('reg-add');
      await r.type('reg-name-1', 'Guddi Bai');
      await r.type('reg-dob-1', '01/01/2025');
      await r.tapKey('reg-female-1');
      await r.tapKey('reg-save');
      await r.hold(1.5);
      await r.tapKey('integrated-household-HH-NEW2');
      await r.say(
        'Bed nets: closed, no button (end date passed).\n'
        'Vitamin A and SMC are live: both can be given.',
        6.5,
      );
      await deliverAll(r);
      await r.say(
        'Two delivered. Bed nets stay closed:\n'
        'the dates alone decide.',
        5,
      );
      await r.back();
      await r.say('Devgaon totals for each delivery.', 5);
      await r.back();
      await r.say(
        'Back on the home screen. ${r.data.taskRecords.length} deliveries are saved\n'
        'on the phone, each with its type.\n'
        'Sync Data sends them when the phone is online.',
        6,
      );
    });
  }, skip: !record, timeout: _limit);

  testWidgets('flow video: 7_merged_campaigns', (tester) async {
    final merged = jsonDecode(File(_mergedPath).readAsStringSync())
        as Map<String, dynamic>;
    final lists = merged['interventions'] as Map<String, dynamic>;
    final wards = merged['wards'] as Map<String, dynamic>;
    expect(wards['POLIO+Bednet'], contains(nnassanpete.villageCode));
    expect(wards['Bednet+MR-DN'], [garma.villageCode]);
    final tasks = {
      for (final t in merged['tasks'] as List) (t as Map)['code'] as String: t,
    };
    String dates(String code) =>
        '${formatDay(tasks[code]!['startDate'] as int)} to '
        '${formatDay(tasks[code]!['endDate'] as int)}';
    String number(String code) => tasks[code]!['campaignNumber'] as String;
    const polioColor = Color(0xFF1565C0);
    const netColor = Color(0xFF2E7D32);
    const smcColor = Color(0xFF6A1B9A);

    await film(tester, '7_merged_campaigns', {
      nnassanpete.id: lists['POLIO+Bednet'],
      garma.id: lists['Bednet+MR-DN'],
    }, (r) async {
      r.data
        ..addFamily('GOWDA', nnassanpete, 4, const [
          DemoPerson(
              name: 'Basava Gowda', dateOfBirth: '09/09/1988', female: false),
          DemoPerson(
              name: 'Nila Gowda', dateOfBirth: '18/07/2024', female: true),
        ])
        ..addFamily('RAO', garma, 4, const [
          DemoPerson(
              name: 'Latha Rao', dateOfBirth: '02/06/1995', female: true),
          DemoPerson(
              name: 'Vikram Rao', dateOfBirth: '15/08/2024', female: false),
        ]);

      // ── What the backend did ──
      r.caption.value = 'Several campaigns merged into one\n'
          'Three campaigns were created separately in HCM.';
      r.slide.value = _slide('Three separate campaigns', [
        _box('Polio', '${(wards['POLIO+Bednet'] as List).length} wards',
            '${number('POLIO')} · ${dates('POLIO')}', polioColor),
        _box(
            'Bed nets',
            '${wards.values.fold<int>(0, (n, w) => n + (w as List).length)} wards',
            '${number('Bednet')} · ${dates('Bednet')}',
            netColor),
        _box('SMC', '1 ward, 4 rounds',
            '${number('MR-DN')} · ${dates('MR-DN')}', smcColor),
      ]);
      await r.start(const [nnassanpete, garma]);
      await r.hold(7);
      r.slide.value = _slide('One integrated campaign', [
        Text(
          'The backend (project-factory) merged them. '
          'Each ward\'s project now carries the combined list '
          'of the campaigns that chose that ward.',
          style: _slideText(16),
        ),
        const SizedBox(height: 16),
        _box('${(wards['POLIO+Bednet'] as List).length} wards',
            'Polio + Bed nets', 'for example Nnassanpete', polioColor),
        _box('${(wards['Bednet'] as List).length} wards', 'Bed nets only',
            'no other campaign chose them', netColor),
        _box('${(wards['Bednet+MR-DN'] as List).length} ward',
            'Bed nets + SMC (4 rounds)', 'Garma', smcColor),
      ]);
      await r.say(
        'The merge is done once, on the server.\n'
        'The app only downloads the combined list.',
        8,
      );
      r.slide.value = null;

      // ── Nnassanpete: Polio and Bed nets from two campaigns ──
      await r.say(
        'Ward 1 · Nnassanpete\n'
        'It was in the Polio and the Bed nets campaign.',
        3.5,
      );
      await r.loginAndSelect(
        nnassanpete,
        user: 'worker.nnassanpete',
        projectsCaption: 'The worker\'s projects of the merged campaign,\n'
            'one for each ward.',
        downloadCaption: 'The Nnassanpete project is downloaded.\n'
            'Its list holds deliveries from two campaigns:\n'
            'Polio and Bed nets.',
        homeCaption: 'Home. The same Register and Delivery tile\n'
            'as for a single campaign.',
      );
      await r.enrolExisting(nnassanpete);
      await r.openVisit();
      await r.say(
        'One list, two campaigns. Each keeps its own dates.\n'
        'It is 22 Dec. Both open on 23 Dec:\n'
        'registration is on, delivery is not.',
        7,
      );
      await r.tapKey('integrated-register-new');
      await r.say(
        'REGISTER once for both campaigns.\n'
        'Members decide Bed nets, date of birth decides Polio.',
        4.5,
      );
      await r.type('reg-members', '5');
      await r.type('reg-name-0', 'Kavya Patil');
      await r.type('reg-dob-0', '14/03/1994');
      await r.tapKey('reg-female-0');
      await r.tapKey('reg-add');
      await r.type('reg-name-1', 'Arjun Patil');
      await r.type('reg-dob-1', '01/11/2022');
      await r.tapKey('reg-male-1');
      await r.tapKey('reg-save');
      await r.say('Registered. The family is in the list.', 2.5);
      await r.tapKey('integrated-household-HH-NEW1');
      await r.say(
        'Registered for both campaigns.\n'
        'No Deliver button yet: both show their start date.',
        6,
      );

      await toDate(r, DateTime(2026, 12, 24, 10));
      await r.say(
        '24 Dec. Both campaigns are live.\n'
        'Nobody changed anything on the phone:\n'
        'the dates opened delivery.',
        6,
      );
      await r.tapKey('integrated-household-HH-NEW1');
      await r.say(
        'Bed nets for the family: 5 members, 3 nets.\n'
        'Polio for Arjun, 4 years old.\n'
        'Kavya is an adult: no Polio line.',
        6.5,
      );
      await deliverAll(r);
      await r.say(
        'Two campaigns delivered in one visit.\n'
        'Each is saved under its own type.',
        5,
      );

      await toDate(r, DateTime(2027, 1, 1, 10));
      await r.say(
        '1 Jan. Polio closed on 31 Dec.\n'
        'Bed nets are live for one more day.\n'
        'Each campaign keeps its own end date.',
        6.5,
      );
      await r.tapKey('integrated-household-HH-GOWDA');
      await r.say(
        'The Gowda family was not visited in December.\n'
        'Bed nets: Deliver button. Polio: closed, no button.',
        6,
      );
      await deliver(r, 'Bednet', 'HH-GOWDA');
      await r.say('Bed nets delivered. Polio stays closed.', 4);
      await r.back();
      await r.say('Nnassanpete totals, one row for each campaign.', 5);

      // ── Garma: Bed nets and four SMC rounds ──
      r.today.value = DateTime(2026, 12, 24, 10);
      r.caption.value = 'Ward 2 · Garma, on 24 Dec\n'
          'It was in the Bed nets and the SMC campaign.\n'
          'Another worker logs in.';
      await r.start(const [nnassanpete, garma]);
      await r.hold(5);
      await r.loginAndSelect(
        garma,
        user: 'worker.garma',
        projectsCaption: 'The same merged campaign, another ward.',
        downloadCaption: 'The Garma project is downloaded.\n'
            'Its list: Bed nets, and SMC as four rounds,\n'
            'each round with its own dates.',
        homeCaption: 'Home, with the Register and Delivery tile.',
      );
      await r.enrolExisting(garma);
      await r.openVisit();
      await r.say(
        'No Polio here: that campaign did not choose Garma.\n'
        'Bed nets are live. The four SMC rounds wait\n'
        'for their dates.',
        7,
      );
      await r.tapKey('integrated-household-HH-RAO');
      await r.say(
        'Bed nets can be given today.\n'
        'Vikram, 2 years old, is registered\n'
        'for all four SMC rounds.',
        6,
      );
      await deliver(r, 'Bednet', 'HH-RAO');
      await r.say('Bed nets delivered: green tick.', 3.5);

      await toDate(r, DateTime(2027, 1, 6, 10));
      await r.say('6 Jan. SMC round 1 has opened by itself.', 4.5);
      await r.tapKey('integrated-household-HH-RAO');
      await r.say(
        'Round 1 had no button before. Now it has one.\n'
        'Bed nets from December are still green.',
        5.5,
      );
      await deliver(r, 'MR-DN-C1', 'IND-RAO-1');
      await r.say('Round 1 delivered. Rounds 2 to 4 still wait.', 4);

      await toDate(r, DateTime(2027, 1, 13, 10));
      await r.say('13 Jan. SMC round 2 is live.', 4);
      await r.tapKey('integrated-household-HH-RAO');
      await r.say(
        'Round 1 stays green, round 2 can be given.\n'
        'Each round is recorded separately.',
        5.5,
      );
      await deliver(r, 'MR-DN-C2', 'IND-RAO-1');
      await r.say('Round 2 delivered.', 3.5);
      await r.back();
      await r.back();
      await r.say(
        'Merged campaigns work like a single campaign\n'
        'in the app: same screens, same flow.\n'
        '${r.data.taskRecords.length} deliveries saved, each with its type.',
        7,
      );
    });
  }, skip: !record, timeout: _limit);

  // One video with everything, for a worker who appears in no other video.
  testWidgets('flow video: 8_full_showcase', (tester) async {
    final merged = jsonDecode(File(_mergedPath).readAsStringSync())
        as Map<String, dynamic>;
    final lists = merged['interventions'] as Map<String, dynamic>;
    final wards = merged['wards'] as Map<String, dynamic>;
    final sources = (merged['request'] as Map)['sourceCampaigns'] as List;
    const user = 'worker.kiran';
    const polioColor = Color(0xFF1565C0);
    const netColor = Color(0xFF2E7D32);
    const smcColor = Color(0xFF6A1B9A);

    await film(tester, '8_full_showcase', {
      rampur.id: villageLists[rampur.id],
      nnassanpete.id: lists['POLIO+Bednet'],
      garma.id: lists['Bednet+MR-DN'],
    }, (r) async {
      r.data
        ..addFamily('DEVI', rampur, 5, const [
          DemoPerson(
              name: 'Sunita Devi', dateOfBirth: '01/05/1996', female: true),
          DemoPerson(
              name: 'Ravi Devi', dateOfBirth: '30/11/2022', female: false),
        ])
        ..addFamily('GOWDA', nnassanpete, 4, const [
          DemoPerson(
              name: 'Basava Gowda', dateOfBirth: '09/09/1988', female: false),
          DemoPerson(
              name: 'Nila Gowda', dateOfBirth: '18/07/2024', female: true),
        ])
        ..addFamily('RAO', garma, 4, const [
          DemoPerson(
              name: 'Latha Rao', dateOfBirth: '02/06/1995', female: true),
          DemoPerson(
              name: 'Vikram Rao', dateOfBirth: '15/08/2024', female: false),
        ]);

      // ── Opening ──
      r.caption.value = 'Integrated Health Campaigns\n'
          'One visit, many deliveries.';
      r.slide.value = _slide('In this video', [
        _box(
            'Part 1 · One campaign, many tasks',
            'Register once, deliver each task',
            'when its dates open',
            polioColor),
        _box(
            'Part 2 · Campaigns merged into one',
            'All their tasks in one merged campaign',
            'same screens, same flow',
            smcColor),
        const SizedBox(height: 8),
        Text(
          'One field worker does all of it, on one phone, '
          'offline after the first download.',
          style: _slideText(16),
        ),
      ]);
      await r.start(const [rampur]);
      await r.hold(7);
      r.slide.value = null;

      // ── Part 1: one campaign, three tasks ──
      await r.say(
        'PART 1 · One campaign, many tasks\n'
        'Village: Rampur.',
        3.5,
      );
      await r.loginAndSelect(
        rampur,
        user: user,
        projectsCaption: 'The project assigned to this worker:\n'
            'one integrated campaign, in Rampur.',
        downloadCaption: 'Online once: the project is downloaded\n'
            'with its list of tasks:\n'
            'Polio, SMC, Bed nets.',
        homeCaption: 'Home. The project came with a list of tasks,\n'
            'so the Register and Delivery tile is shown.\n'
            'From here everything works offline.',
      );
      await r.enrolExisting(rampur);
      await r.openVisit();
      await r.say(
        '22 Dec. Each task has its own dates.\n'
        'Polio is live. SMC starts 22 Jan, Bed nets 5 Feb:\n'
        'registration is on, delivery is not.',
        7,
      );

      await r.tapKey('integrated-register-new');
      await r.say(
        'REGISTER. One registration covers all three tasks.\n'
        'Each question shows which task it decides.',
        5,
      );
      await r.say('Number of members decides Bed nets', 1.5);
      await r.type('reg-members', '6');
      await r.type('reg-name-0', 'Salma Khan');
      await r.say('Date of birth decides Polio and SMC', 1.5);
      await r.type('reg-dob-0', '21/07/1997');
      await r.tapKey('reg-female-0');
      await r.say('Add her child, 2 years old', 1.5);
      await r.tapKey('reg-add');
      await r.type('reg-name-1', 'Imran Khan');
      await r.type('reg-dob-1', '05/10/2024');
      await r.tapKey('reg-male-1');
      await r.tapKey('reg-save');
      await r.say('Registered. The family is in the list.', 2.5);

      await r.tapKey('integrated-household-HH-NEW1');
      await r.say(
        'BEFORE THE DATE: SMC and Bed nets show their\n'
        'start date and have no Deliver button.\n'
        'Only Polio can be given today.',
        7,
      );
      await deliver(r, 'POLIO', 'IND-NEW1-1');
      await r.say('DELIVER. Polio is marked delivered: green tick.', 4);

      await toDate(r, _feb);
      await r.say(
        '5 Feb. SMC and Bed nets have started.\n'
        'Nobody changed anything on the phone:\n'
        'the dates opened delivery.',
        6,
      );
      await r.tapKey('integrated-household-HH-NEW1');
      await r.say(
        'AFTER THE DATE: SMC and Bed nets now have\n'
        'a Deliver button. 6 members, 3 nets.\n'
        'Polio from December is still green.',
        7,
      );
      await deliverAll(r);
      await r.say('Two tasks delivered in one visit. All three green.', 4.5);

      await r.back();
      await r.say(
        'ONE VISIT INSTEAD OF THREE:\n'
        'the Devi family has not been visited yet.',
        3.5,
      );
      await r.tapKey('integrated-household-HH-DEVI');
      await r.say(
        'Polio, SMC and Bed nets are all live today.\n'
        'All three can be given at the same door,\n'
        'in the same visit.',
        6.5,
      );
      await deliverAll(r);
      await r.say('Three tasks, one visit, one worker.', 4.5);
      await r.back();
      await r.say('Rampur totals for each task.', 5);
      await r.back();
      final single = r.data.taskRecords.length;
      await r.say(
        'End of part 1. $single deliveries are saved on the phone,\n'
        'each with its task. Sync Data sends them\n'
        'when the phone is online.',
        6,
      );

      // ── Part 2: merged campaigns ──
      r.today.value = DateTime(2026, 12, 22, 10);
      r.caption.value = 'PART 2 · Campaigns merged into one\n'
          '${sources.length} campaigns were set up in HCM.\n'
          '(The phone\'s date is back on 22 Dec for this part.)';
      r.slide.value = _slide('Before the merge', [
        _box('Polio', '${(wards['POLIO+Bednet'] as List).length} wards',
            'its own campaign, its own dates', polioColor),
        _box(
            'Bed nets',
            '${wards.values.fold<int>(0, (n, w) => n + (w as List).length)} wards',
            'its own campaign, its own dates',
            netColor),
        _box('SMC', '1 ward, 4 rounds', 'its own campaign, its own dates',
            smcColor),
      ]);
      await r.start(const [nnassanpete, garma]);
      await r.hold(7);
      r.slide.value = _slide('After the merge', [
        Text(
          'One merged campaign holds all the tasks. '
          'Each ward\'s project lists the tasks that apply to that ward.',
          style: _slideText(16),
        ),
        const SizedBox(height: 16),
        _box('${(wards['POLIO+Bednet'] as List).length} wards',
            'Polio + Bed nets', 'for example Nnassanpete', polioColor),
        _box('${(wards['Bednet'] as List).length} wards', 'Bed nets only',
            'no other task applies there', netColor),
        _box('${(wards['Bednet+MR-DN'] as List).length} ward',
            'Bed nets + SMC (4 rounds)', 'Garma', smcColor),
      ]);
      await r.say(
        'The merge is done once, on the server.\n'
        'The app only downloads each ward\'s list of tasks.',
        8,
      );
      r.slide.value = null;

      await r.say(
        'The same worker logs in to the merged campaign.\n'
        'Ward: Nnassanpete.',
        3.5,
      );
      await r.loginAndSelect(
        nnassanpete,
        user: user,
        projectsCaption: 'The worker\'s projects of the merged campaign,\n'
            'one for each ward.',
        downloadCaption: 'The Nnassanpete project is downloaded.\n'
            'Its list holds the tasks that were merged\n'
            'for this ward: Polio and Bed nets.',
        homeCaption: 'Home. The same Register and Delivery tile\n'
            'as in part 1.',
      );
      await r.enrolExisting(nnassanpete);
      await r.openVisit();
      await r.say(
        'One list of tasks. Each keeps its own dates.\n'
        'It is 22 Dec. Both open on 23 Dec:\n'
        'registration is on, delivery is not.',
        7,
      );
      await r.tapKey('integrated-register-new');
      await r.say(
        'REGISTER once for both tasks.\n'
        'Members decide Bed nets, date of birth decides Polio.',
        4.5,
      );
      await r.type('reg-members', '5');
      await r.type('reg-name-0', 'Kavya Patil');
      await r.type('reg-dob-0', '14/03/1994');
      await r.tapKey('reg-female-0');
      await r.tapKey('reg-add');
      await r.type('reg-name-1', 'Arjun Patil');
      await r.type('reg-dob-1', '01/11/2022');
      await r.tapKey('reg-male-1');
      await r.tapKey('reg-save');
      await r.say('Registered. The family is in the list.', 2.5);
      await r.tapKey('integrated-household-HH-NEW2');
      await r.say(
        'Registered for both tasks.\n'
        'No Deliver button yet: both show their start date.',
        6,
      );

      await toDate(r, DateTime(2026, 12, 24, 10));
      await r.say('24 Dec. Both tasks are live.', 4);
      await r.tapKey('integrated-household-HH-NEW2');
      await r.say(
        'Bed nets for the family: 5 members, 3 nets.\n'
        'Polio for Arjun, 4 years old.\n'
        'Kavya is an adult: no Polio line.',
        6.5,
      );
      await deliverAll(r);
      await r.say(
        'Both tasks delivered in one visit.\n'
        'Each is saved under its own type.',
        5,
      );

      await toDate(r, DateTime(2027, 1, 1, 10));
      await r.say(
        '1 Jan. Polio closed on 31 Dec.\n'
        'Bed nets are live for one more day.\n'
        'Each task keeps its own end date.',
        6.5,
      );
      await r.tapKey('integrated-household-HH-GOWDA');
      await r.say(
        'The Gowda family was not visited in December.\n'
        'Bed nets: Deliver button. Polio: closed, no button.',
        6,
      );
      await deliver(r, 'Bednet', 'HH-GOWDA');
      await r.say('Bed nets delivered. Polio stays closed.', 4);
      await r.back();
      await r.say('Nnassanpete totals, one row for each task.', 5);

      // ── Garma: Bed nets and the SMC rounds ──
      r.caption.value = 'Still 1 Jan. The same worker moves to\n'
          'another ward of the merged campaign: Garma.';
      await r.start(const [nnassanpete, garma]);
      await r.hold(4.5);
      await r.loginAndSelect(
        garma,
        user: user,
        projectsCaption: 'The same merged campaign, another ward.',
        downloadCaption: 'The Garma project is downloaded.\n'
            'Its list: Bed nets, and SMC as four rounds,\n'
            'each round with its own dates.',
        homeCaption: 'Home, with the Register and Delivery tile.',
      );
      await r.enrolExisting(garma);
      await r.openVisit();
      await r.say(
        'No Polio here: it does not apply to Garma.\n'
        'Bed nets are live. The four SMC rounds wait\n'
        'for their dates.',
        7,
      );
      await r.tapKey('integrated-household-HH-RAO');
      await r.say(
        'Bed nets can be given today.\n'
        'Vikram, 2 years old, is registered\n'
        'for all four SMC rounds.',
        6,
      );
      await deliver(r, 'Bednet', 'HH-RAO');
      await r.say('Bed nets delivered: green tick.', 3.5);

      await toDate(r, DateTime(2027, 1, 6, 10));
      await r.say('6 Jan. SMC round 1 has opened by itself.', 4.5);
      await r.tapKey('integrated-household-HH-RAO');
      await r.say(
        'Round 1 had no button before. Now it has one.\n'
        'Bed nets are still green.',
        5.5,
      );
      await deliver(r, 'MR-DN-C1', 'IND-RAO-1');
      await r.say('Round 1 delivered. Rounds 2 to 4 still wait.', 4);
      await r.back();
      await r.back();
      await r.say(
        'One worker, one phone, one flow:\n'
        'a single campaign and a merged campaign work the same.\n'
        '${r.data.taskRecords.length} deliveries saved in this video.',
        8,
      );
    });
  }, skip: !record, timeout: _limit);

  // Two campaigns of the same locality, merged by the app on the phone.
  Future<void> mergeFlow(
    WidgetTester tester,
    String name, {
    required String title,
    bool boundary = true,
  }) async {
    const childHealth = FlowProject(
      id: 'PROJECT-CHILD-HEALTH-RAMPUR',
      name: 'Child Health Campaign 2026',
      villageCode: 'RAMPUR',
      villageName: 'Rampur',
    );
    const malariaCampaign = FlowProject(
      id: 'PROJECT-MALARIA-RAMPUR',
      name: 'Malaria Campaign 2026',
      villageCode: 'RAMPUR',
      villageName: 'Rampur',
    );
    const nutrition = FlowProject(
      id: 'PROJECT-NUTRITION-MADHOPUR',
      name: 'Nutrition Campaign 2026',
      villageCode: 'MADHOPUR',
      villageName: 'Madhopur',
    );
    const polioDrive = FlowProject(
      id: 'PROJECT-POLIO-DEVGAON',
      name: 'Polio Drive 2026',
      villageCode: 'DEVGAON',
      villageName: 'Devgaon',
    );
    const netDrive = FlowProject(
      id: 'PROJECT-NETS-KHERI',
      name: 'Bed Net Drive 2026',
      villageCode: 'KHERI',
      villageName: 'Kheri',
    );
    const campaigns = [
      childHealth,
      malariaCampaign,
      nutrition,
      polioDrive,
      netDrive,
    ];
    Map<String, Object?> task(
      String code,
      String name,
      String start,
      String condition,
      String productId,
      String product, {
      bool household = false,
    }) =>
        {
          'code': code,
          'name': name,
          'beneficiaryType': household ? 'HOUSEHOLD' : 'INDIVIDUAL',
          'startDate': start,
          'endDate': '2027-03-31',
          'doseCriteria': [
            {
              'condition': condition,
              if (household) 'perMembers': 2,
              'ProductVariants': [
                {'productVariantId': productId, 'name': product, 'quantity': 1},
              ],
            },
          ],
        };
    final polio =
        task('POLIO', 'Polio', '2026-12-01', 'age<60', 'PVAR-OPV', 'OPV');
    final vitaminA = task('VITA', 'Vitamin A', '2027-01-22', 'age>=6 && age<60',
        'PVAR-VITA', 'Vitamin A capsule');
    final nets = task(
        'BEDNET', 'Bed nets', '2026-12-01', 'memberCount>=1', 'PVAR-NET', 'Net',
        household: true);
    final smc = task(
        'SMC', 'SMC', '2027-01-22', '3<=age<60', 'PVAR-SPAQ-150', 'SPAQ 150mg');
    const blue = Color(0xFF1565C0);
    const green = Color(0xFF2E7D32);
    const purple = Color(0xFF6A1B9A);

    await film(tester, name, {
      childHealth.id: [polio, vitaminA],
      malariaCampaign.id: [nets, smc],
      nutrition.id: [vitaminA],
      polioDrive.id: [polio],
      netDrive.id: [nets],
    }, (r) async {
      r.data.addFamily('DEVI', childHealth, 5, const [
        DemoPerson(
            name: 'Sunita Devi', dateOfBirth: '01/05/1996', female: true),
        DemoPerson(name: 'Ravi Devi', dateOfBirth: '30/11/2022', female: false),
      ]);

      r.caption.value = '$title\n'
          'A worker has five campaigns.\n'
          'Two of them are in the same locality.';
      r.slide.value = _slide('In this video', [
        _box('1 · The list', 'Campaigns of the same locality are',
            'also shown merged, by the app itself', blue),
        _box('2 · Open it', 'The phone downloads both and puts',
            'their tasks into one list', purple),
        _box('3 · One visit', 'All tasks at the same door; each delivery',
            'is saved under its own campaign', green),
      ]);
      await r.start(campaigns, merging: true, boundary: boundary);
      await r.hold(8);
      r.slide.value = null;

      // ── Login and the list of campaigns ──
      await r.say('The worker logs in, online.', 2.5);
      await r.type('login-user', 'worker.meena');
      await r.type('login-password', 'eGov@1234');
      await r.tapKey('login-submit', settle: false);
      await r.play(28);
      await r.say(
        'Five campaigns are assigned to this worker,\n'
        'each shown with its locality.\n'
        'Two are in Rampur: Child Health and Malaria.',
        7,
      );
      await r.say(
        'The app found the two Rampur campaigns and added\n'
        'a sixth entry by itself: both of them, merged.\n'
        'No button, nothing for the worker to set up.',
        8,
      );
      await r.say(
        'The two campaigns are still listed separately,\n'
        'and can be opened one at a time as before.\n'
        'The other localities have one campaign: no merged entry.',
        7,
      );

      // ── Opening the merged entry ──
      await r.tapKey('project-merged-RAMPUR', settle: false);
      r.caption.value = 'The worker opens the merged entry.\n'
          'The phone downloads both campaigns and puts\n'
          'their tasks into one list, on the phone itself.';
      await r.play(40);
      await r.capture(3.5);
      final merged = await r.finishMerge();
      await r.play(10);
      if (boundary) {
        await r.say('The worker chooses the village to work in.', 2.5);
        await r.tapKey('village-pick');
        await r.hold(0.8);
        await r.tapKey('village-submit');
      }
      await r.say(
        'Home. The merged list is on the phone,\n'
        'so the Register and Delivery tile is shown.\n'
        'From here everything works offline.',
        6,
      );
      await r.enrolExisting(merged);
      await r.openVisit();
      await r.say(
        'One list, four tasks, from two campaigns.\n'
        'Each task shows its campaign and keeps its own dates.\n'
        '22 Dec: Polio and Bed nets are live.',
        8,
      );

      // ── Register once ──
      await r.tapKey('integrated-register-new');
      await r.say(
        'REGISTER. One registration covers\n'
        'the tasks of both campaigns.',
        4.5,
      );
      await r.type('reg-members', '4');
      await r.type('reg-name-0', 'Shabnam Ali');
      await r.type('reg-dob-0', '12/04/1998');
      await r.tapKey('reg-female-0');
      await r.say('Add her child, 2 years old', 1.5);
      await r.tapKey('reg-add');
      await r.type('reg-name-1', 'Zoya Ali');
      await r.type('reg-dob-1', '05/10/2024');
      await r.tapKey('reg-female-1');
      await r.tapKey('reg-save');
      await r.say('Registered. The family is in the list.', 2.5);

      // ── Deliver across the two campaigns ──
      await r.tapKey('integrated-household-HH-NEW1');
      await r.say(
        'Bed nets come from the Malaria campaign,\n'
        'Polio from the Child Health campaign.\n'
        'Both can be given today. Vitamin A and SMC wait.',
        7.5,
      );
      await deliverAll(r);
      await r.say(
        'Two campaigns served in one visit.\n'
        'Without the merge: two visits to this door.',
        5.5,
      );

      await toDate(r, _jan);
      await r.say(
        '22 Jan. Vitamin A and SMC have opened,\n'
        'one from each campaign.',
        5,
      );
      await r.tapKey('integrated-household-HH-NEW1');
      await r.say(
        'Vitamin A and SMC now have a Deliver button.\n'
        'Polio and Bed nets from December are still green.',
        6.5,
      );
      await deliverAll(r);
      await r.say('All four tasks of both campaigns are green.', 4.5);
      await r.back();
      await r.say('Rampur totals, one row for each task.', 5);
      await r.back();

      // ── What was saved ──
      String field(TaskModel t, String key) =>
          t.additionalFields!.fields.firstWhere((f) => f.key == key).value
              as String;
      List<String> savedUnder(FlowProject project) => [
            for (final t in r.data.taskRecords)
              if (t.projectId == project.id) field(t, 'interventionName'),
          ];
      expect(savedUnder(childHealth), ['Polio', 'Vitamin A']);
      expect(savedUnder(malariaCampaign), ['Bed nets', 'SMC']);
      expect(r.data.taskRecords, hasLength(4));
      r.slide.value = _slide('Saved on the phone', [
        Text(
          'The merge is only for the worker\'s visit. '
          'Every delivery is saved under the campaign it belongs to.',
          style: _slideText(16),
        ),
        const SizedBox(height: 16),
        _box(childHealth.name, '${savedUnder(childHealth).length} deliveries',
            savedUnder(childHealth).join(', '), blue),
        _box(
            malariaCampaign.name,
            '${savedUnder(malariaCampaign).length} deliveries',
            savedUnder(malariaCampaign).join(', '),
            green),
      ]);
      await r.say(
        'Each campaign gets its own records,\n'
        'so the server and its reports need no change.\n'
        'Sync Data sends them when the phone is online.',
        9,
      );
      r.slide.value = null;
    });
  }

  testWidgets(
    'flow video: 9_merge_in_app',
    (tester) => mergeFlow(tester, '9_merge_in_app',
        title: 'Campaigns merged by the app'),
    skip: !record,
    timeout: _limit,
  );

  testWidgets(
    'flow video: 11_final_merged_flow',
    (tester) => mergeFlow(
      tester,
      '11_final_merged_flow',
      title: 'Case 2 · Campaigns merged by the app',
      boundary: false,
    ),
    skip: !record,
    timeout: _limit,
  );
}
