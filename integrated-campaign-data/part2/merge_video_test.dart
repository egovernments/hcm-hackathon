// Records part 2 of the demo: project-factory merges three campaigns itself.
// Does nothing in a normal test run; see record.sh.
//
// Every setting shown comes from merged.json, written by project-factory's own
// code (merge.mjs). The screens, planning and delivery are the field app's own.
// Stand-ins: the phone database (memory), and projects with made-up ids.
import 'dart:convert';
import 'dart:io';

import 'package:digit_data_model/data_model.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_service.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/pages/integrated_format.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/pages/integrated_village_page.dart';

import 'campaign_video_test.dart'
    show
        Note,
        Stage,
        colors,
        heading,
        ink,
        loadFonts,
        navy,
        netColor,
        numbers,
        orange,
        polioColor,
        soft,
        text;
import 'fake_data_source.dart';

const smcColor = Color(0xFF6A1B9A);

Widget panel(List<Widget> children, {Color color = Colors.white}) => Container(
      width: double.infinity,
      color: color,
      padding: const EdgeInsets.all(24),
      child: Column(
          crossAxisAlignment: CrossAxisAlignment.start, children: children),
    );

Widget code(String value, {double size = 18}) => Container(
      width: double.infinity,
      color: const Color(0xFF16252C),
      padding: const EdgeInsets.all(24),
      child: Text(value,
          style: text(size,
              color: const Color(0xFFE3EDF1), weight: FontWeight.w500)),
    );

Widget tile(String name, Color color, String right) => Container(
      margin: const EdgeInsets.only(top: 12),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: BoxDecoration(
          color: color.withOpacity(0.10),
          border: Border(left: BorderSide(color: color, width: 6))),
      child: Row(children: [
        Text(name, style: text(21, color: color, weight: FontWeight.w700)),
        const SizedBox(width: 16),
        Expanded(
            child: Text(right,
                textAlign: TextAlign.right, style: text(18, color: ink))),
      ]),
    );

Widget page(String title, String body, Widget child) =>
    Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      heading(title, body),
      const SizedBox(height: 28),
      child,
    ]);

void main() {
  testWidgets('merge video', (tester) async {
    await tester.runAsync(loadFonts);
    debugDisableShadows = false;
    tester.view.physicalSize = const Size(1280, 720);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final merged = jsonDecode(
        File('test/integrated_campaign/merged.json').readAsStringSync()) as Map;
    final tasks = {
      for (final t in merged['tasks'] as List) (t as Map)['code'] as String: t
    };
    final wards = merged['wards'] as Map;
    IntegratedCampaignConfig configOf(String key) {
      final result =
          IntegratedCampaignConfig.parse((merged['interventions'] as Map)[key]);
      expect(result.problems, isEmpty);

      return result.config!;
    }

    final typeColors = {
      'POLIO': polioColor,
      'Bednet': netColor,
      'MR-DN': smcColor
    };
    for (final i in configOf('Bednet+MR-DN').interventions.skip(1)) {
      colors[i.code] = smcColor;
      numbers[i.code] = tasks['MR-DN']!['campaignNumber'] as String;
    }
    String dates(Map t) =>
        '${formatDay(t['startDate'] as int)} to ${formatDay(t['endDate'] as int)}';
    Widget taskTile(String type, String right) =>
        tile(tasks[type]!['name'] as String, typeColors[type]!, right);

    const garma = 'IN_KA_002_002', nnassanpete = 'IN_KA_020_001';
    expect(wards['Bednet+MR-DN'], [garma]);
    expect(wards['POLIO+Bednet'], contains(nnassanpete));
    final data = FakeIntegratedDataSource()
      ..addHousehold('HH-RAO', village: garma, memberCount: 4, people: [
        (id: 'R0', name: 'Latha Rao', dob: '02/06/1995', gender: Gender.female),
        (id: 'R1', name: 'Vikram Rao', dob: '15/08/2024', gender: Gender.male),
      ])
      ..addHousehold('HH-PATIL', village: nnassanpete, memberCount: 4, people: [
        (
          id: 'P0',
          name: 'Kavya Patil',
          dob: '14/03/1994',
          gender: Gender.female
        ),
        (id: 'P1', name: 'Arjun Patil', dob: '01/11/2022', gender: Gender.male),
      ]);

    final s = Stage(tester);
    if (s.out.existsSync()) s.out.deleteSync(recursive: true);
    s.out.createSync(recursive: true);

    Future<void> open(
        String key, String ward, String name, DateTime now) async {
      s.today.value = now;
      s.config.value = configOf(key);
      s.place.value = name;
      final service = IntegratedVisitService(
        config: configOf(key),
        data: data,
        context: IntegratedContext(
          projectId: 'DEMO-$ward',
          tenantId: 'kb',
          userUuid: 'DEMO-WORKER',
          beneficiaryType: BeneficiaryType.individual,
          boundaryCode: ward,
          boundaryName: name,
        ),
        clock: () => s.today.value,
        idGenerator: () => 'ID-${UniqueKey()}',
      );
      for (final v in await service.loadVillage()) {
        await service.ensureEnrolled(v);
      }
      s.phone.value = MaterialApp(
        key: UniqueKey(),
        debugShowCheckedModeBanner: false,
        theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: orange)),
        home: IntegratedVillagePage(
            service: service, onRegisterNew: (_) async {}),
      );
      await tester.pumpAndSettle();
    }

    Future<void> deliver(String id) async {
      await s.tap('integrated-deliver-$id');
      await s.hold(1.5);
      await s.tap('integrated-confirm');
    }

    // ── What project-factory does ──
    s.slide.value = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Text('Integrated Health Campaigns · Part 2',
            style: text(22, color: orange, weight: FontWeight.w700)),
        const SizedBox(height: 12),
        Text('Project-factory merges the campaigns itself',
            style: text(52, color: navy, weight: FontWeight.w700)),
        const SizedBox(height: 20),
        Text(
            'In part 1 a separate script combined two campaigns.\n'
            'Now you name the campaigns, and project-factory does the rest.',
            style: text(26)),
        const SizedBox(height: 72),
        Text(
            'Campaign data: hackathon HCM database (synthetic). Families are made up.\n'
            'Recorded on a laptop with project-factory\'s merge code and the field app\'s own screens. Not yet run on a DIGIT server.',
            style: text(17, color: soft)),
      ],
    );
    await tester.pumpWidget(s.build());
    await s.hold(7);

    final numbersOf =
        ((merged['request'] as Map)['sourceCampaigns'] as List).cast<String>();
    await s.show(
      page(
        'Step 1: name the campaigns',
        'Three separate campaigns, each with its own type, dates and wards.',
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: panel([
              Text('Already in HCM',
                  style: text(24, color: navy, weight: FontWeight.w700)),
              taskTile('POLIO', '10 wards · ends in …675'),
              taskTile('Bednet', '216 wards · ends in …674'),
              taskTile('MR-DN', '1 ward, 4 rounds · ends in …683'),
            ]),
          ),
          const SizedBox(width: 32),
          Expanded(
            child: code('"additionalDetails": {\n'
                '  "integratedCampaign": {\n'
                '    "sourceCampaigns": [\n'
                '${numbersOf.map((n) => '      "$n"').join(',\n')}\n'
                '    ]\n'
                '  }\n'
                '}'),
          ),
        ]),
      ),
      10,
    );

    await s.show(
      page(
        'Step 2: project-factory fills in the rest',
        'One campaign, ${formatDay(merged['startDate'] as int)} to ${formatDay(merged['endDate'] as int)}. The three originals are only read.',
        panel([
          for (final t in tasks.values)
            taskTile(
                t['code'] as String, '${t['campaignNumber']}    ${dates(t)}'),
          const SizedBox(height: 22),
          Text('It also says what it had to decide',
              style: text(20, color: navy, weight: FontWeight.w700)),
          for (final n in merged['notes'] as List)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text('•  $n', style: text(17)),
            ),
        ]),
      ),
      10,
    );

    Widget group(String key) => Expanded(
          child: panel([
            Text('${(wards[key] as List).length}',
                style: text(52, color: navy, weight: FontWeight.w700)),
            Text((wards[key] as List).length == 1 ? 'ward gets' : 'wards get',
                style: text(20, color: soft)),
            const SizedBox(height: 8),
            for (final type in key.split('+')) taskTile(type, ''),
          ]),
        );
    await s.show(
      page(
        'Step 3: every ward gets its own mix',
        'A ward gets the tasks of exactly the campaigns that selected it.',
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          group('POLIO+Bednet'),
          const SizedBox(width: 24),
          group('Bednet'),
          const SizedBox(width: 24),
          group('Bednet+MR-DN'),
        ]),
      ),
      8,
    );

    final round =
        ((merged['interventions'] as Map)['Bednet+MR-DN'] as List)[1] as Map;
    final dose = (round['doseCriteria'] as List).first as Map;
    await s.show(
      page(
        'Step 4: the project carries what the app reads',
        'One of the 5 entries in additionalDetails.interventions for the ward Garma.',
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            flex: 6,
            child: code(
                '{\n  "code": "${round['code']}",\n  "name": "${round['name']}",\n'
                '  "beneficiaryType": "${round['beneficiaryType']}",\n'
                '  "startDate": ${round['startDate']},\n  "endDate": ${round['endDate']},\n'
                '  "campaignNumber": "${round['campaignNumber']}",\n'
                '  "doseCriteria": [{\n    "condition": "${dose['condition']}",\n'
                '    "ProductVariants": [ ${((dose['ProductVariants'] as List).first as Map)['name']} ]\n  }, … ]\n}',
                size: 17),
          ),
          const SizedBox(width: 32),
          Expanded(
            flex: 5,
            child: panel([
              Text('Nothing to convert by hand',
                  style: text(24, color: navy, weight: FontWeight.w700)),
              const SizedBox(height: 14),
              Text(
                  'Each SMC round becomes its own task with its own dates.\n\n'
                  'Age rules are rewritten so that the app understands them.\n\n'
                  'The source campaign stays on every task.',
                  style: text(20)),
            ]),
          ),
        ]),
      ),
      9,
    );

    // ── The same app on that output ──
    await open(
        'POLIO+Bednet', nnassanpete, 'Nnassanpete', DateTime(2026, 12, 24, 10));
    s.slide.value = null;
    await s.tap('integrated-household-HH-PATIL');
    expect(find.text('Deliver all due (2)'), findsOneWidget);
    await s.say(
        const Note('IN THE APP · NNASSANPETE', 'Polio and nets, as in part 1',
            'The list now comes straight from project-factory.\nPolio for Arjun (4 years), 2 nets for the household of 4.'),
        6);
    await s.tap('integrated-deliver-all');
    await s.hold(1.5);
    await s.tap('integrated-confirm-all');
    expect(data.taskRecords, hasLength(2));
    await s.hold(2.5);

    await open('Bednet+MR-DN', garma, 'Garma', DateTime(2026, 12, 24, 10));
    expect(
        find.byKey(const Key('integrated-intervention-POLIO')), findsNothing);
    await s.say(
        const Note('IN THE APP · GARMA', 'Another ward, another mix',
            'Garma was in the SMC and Bed nets campaigns. Nets are live today, and the four SMC rounds are waiting for their dates.'),
        6.5);
    await s.tap('integrated-household-HH-RAO');
    await deliver('Bednet-HH-RAO');
    expect(data.taskRecords, hasLength(3));
    await s.say(
        const Note('IN THE APP · GARMA', 'Nets given, SMC still to come',
            'Vikram is 2 years old. He is already registered for all four SMC rounds.'),
        5);

    await open('Bednet+MR-DN', garma, 'Garma', DateTime(2027, 1, 6, 10));
    await s.tap('integrated-household-HH-RAO');
    await s.say(
        const Note(
            'IN THE APP · GARMA',
            '6 January: SMC round 1 opens by itself',
            'No new registration and no new campaign for the worker. Only round 1 can be delivered.'),
        5.5);
    await deliver('MR-DN-C1-R1');
    expect(data.taskRecords, hasLength(4));
    await s.hold(2.5);

    await open('Bednet+MR-DN', garma, 'Garma', DateTime(2027, 1, 13, 10));
    await s.tap('integrated-household-HH-RAO');
    await s.say(
        const Note('IN THE APP · GARMA', '13 January: round 2',
            'Round 1 stays done, round 2 is due. Each round is recorded separately.'),
        5.5);
    await deliver('MR-DN-C2-R1');
    expect(data.taskRecords, hasLength(5));
    await s.hold(3);

    // ── Safety and limits ──
    final refusals = merged['refusals'] as Map;
    await s.show(
      page(
        'It refuses instead of guessing',
        'Real answers from the merge, returned as a 400 error.',
        Column(children: [
          for (final (label, key) in [
            ('Two campaigns of the same type', 'sameType'),
            ('A campaign that does not exist', 'missing')
          ])
            Padding(
              padding: const EdgeInsets.only(bottom: 20),
              child: panel([
                Text(label,
                    style: text(22, color: navy, weight: FontWeight.w700)),
                const SizedBox(height: 8),
                Text((refusals[key] as Map)['description'] as String,
                    style: text(19, color: orange, weight: FontWeight.w500)),
              ]),
            ),
        ]),
      ),
      8,
    );
    await s.show(
      Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text('Name the campaigns. Get one visit list per ward.',
                style: text(46, color: navy, weight: FontWeight.w700)),
            const SizedBox(height: 28),
            Text('Still open',
                style: text(24, color: orange, weight: FontWeight.w700)),
            const SizedBox(height: 8),
            Text(
                '•  Try it on a DIGIT test server\n'
                '•  SMC follow-up doses: the app takes only the first dose of each round\n'
                '•  A console screen: today the request goes through the API',
                style: text(24)),
          ]),
      8,
    );
    s.list.writeln("file '${s.last}'");
    File('${s.out.path}/frames.txt').writeAsStringSync(s.list.toString());
    debugDisableShadows = true;
  },
      skip: Platform.environment['RECORD_CAMPAIGN'] != '1',
      timeout: const Timeout(Duration(minutes: 8)));
}
