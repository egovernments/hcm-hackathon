// Records the demo video of two hackathon campaigns merged into one visit.
// Does nothing in a normal test run; see record.sh.
//
// The village and family screens, download, planning and delivery are the
// field app's own code. Stand-ins: the registration form (the branch's
// preview form), the server (a local one) and the phone database (memory).
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:digit_data_model/data_model.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/condition_evaluator.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/demo/demo_register_page.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config_store.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_service.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/pages/integrated_format.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/pages/integrated_village_page.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'fake_data_source.dart';

const navy = Color(0xFF0B4B66), orange = Color(0xFFC84C0E);
const ink = Color(0xFF22323A), soft = Color(0xFF5B6B73);
const polioColor = Color(0xFF1565C0), netColor = Color(0xFF2E7D32);
final numbers = {
  'POLIO': 'CMP-2026-12-22-000675',
  'Bednet': 'CMP-2026-12-22-000674',
};
final colors = {'POLIO': polioColor, 'Bednet': netColor};

/// Two wards of the synthetic data. The nets-only ward has no Bed nets project in the
/// database yet (that campaign is a draft), so its project id is made up.
class Ward {
  const Ward(this.code, this.name, this.projectId, this.list);
  final String code, name, projectId, list;
}

const both = Ward('IN_KA_020_001', 'Nnassanpete',
    '904fb571-2bf2-455d-a04c-3012218e3028', 'POLIO+Bednet.json');
const netsOnly =
    Ward('IN_KA_004_001', 'Dushinakoppa', 'DEMO-NETS-PROJECT', 'Bednet.json');

TextStyle text(double size,
        {Color color = ink, FontWeight weight = FontWeight.w400}) =>
    TextStyle(
        fontFamily: 'Roboto',
        fontSize: size,
        height: 1.35,
        color: color,
        fontWeight: weight,
        decoration: TextDecoration.none);

Future<void> loadFonts() async {
  final dir =
      '${Platform.environment['FLUTTER_ROOT']}/bin/cache/artifacts/material_fonts';
  Future<ByteData> read(String name) async =>
      ByteData.view(File('$dir/$name').readAsBytesSync().buffer);
  final roboto = FontLoader('Roboto');
  for (final w in ['Regular', 'Medium', 'Bold']) {
    roboto.addFont(read('Roboto-$w.ttf'));
  }
  await roboto.load();
  await (FontLoader('MaterialIcons')
        ..addFont(read('MaterialIcons-Regular.otf')))
      .load();
}

/// What the left side says while the phone is used.
class Note {
  const Note(this.step, this.title, this.body);
  final String step, title, body;
}

class Stage {
  Stage(this.tester);
  final WidgetTester tester;
  final root = GlobalKey();
  final note = ValueNotifier(const Note('', '', ''));
  final slide = ValueNotifier<Widget?>(null);
  final phone = ValueNotifier<Widget>(const SizedBox());
  final finger = ValueNotifier<Offset?>(null);
  final today = ValueNotifier(DateTime(2026, 12, 22, 10));
  final config = ValueNotifier<IntegratedCampaignConfig?>(null);
  final place = ValueNotifier('');
  final out = Directory('build/campaign_video');
  final list = StringBuffer();
  int frames = 0;
  late String last;

  Future<void> capture(double seconds) async {
    final boundary =
        root.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    last = 'f${(++frames).toString().padLeft(4, '0')}.png';
    await tester.runAsync(() async {
      final image = await boundary.toImage(pixelRatio: 1.5);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      image.dispose();
      File('${out.path}/$last').writeAsBytesSync(data!.buffer.asUint8List());
    });
    list.writeln("file '$last'\nduration $seconds");
  }

  Future<void> hold(double seconds) async {
    await tester.pumpAndSettle();
    await capture(seconds);
    await tester.pump(Duration(milliseconds: (seconds * 1000).round()));
  }

  Future<void> say(Note value, double seconds) async {
    note.value = value;
    await tester.pump();
    await hold(seconds);
  }

  Future<void> show(Widget value, double seconds) async {
    slide.value = value;
    await hold(seconds);
  }

  Future<void> play(int count) async {
    for (var i = 0; i < count; i++) {
      await tester.pump(const Duration(milliseconds: 50));
      await capture(0.05);
    }
  }

  Future<void> tap(String key) => tapOn(find.byKey(Key(key)));

  Future<void> tapOn(Finder target) async {
    await tester.pumpAndSettle();
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    finger.value = tester.getCenter(target);
    await tester.pump();
    await capture(0.6);
    await tester.tap(target);
    finger.value = null;
    await play(7);
    await tester.pumpAndSettle();
  }

  Future<void> type(String key, String value) async {
    final field = find.byKey(Key(key));
    await tester.ensureVisible(field);
    await tester.pumpAndSettle();
    for (final part in {(value.length / 2).ceil(), value.length}) {
      await tester.enterText(field, value.substring(0, part));
      await tester.pumpAndSettle(); // let the label move out of the way
      await capture(0.25);
    }
    await hold(0.4);
  }

  Widget build() => RepaintBoundary(
        key: root,
        child: Directionality(
          textDirection: TextDirection.ltr,
          child: ListenableBuilder(
            listenable: Listenable.merge(
                [note, slide, phone, finger, today, config, place]),
            builder: (_, __) => Stack(children: [
              const Positioned.fill(
                  child: ColoredBox(color: Color(0xFFF3F6F7))),
              Positioned(
                  left: 56, top: 44, width: 720, bottom: 40, child: side()),
              Positioned(
                  right: 56, top: 14, width: 396, bottom: 14, child: device()),
              if (finger.value != null)
                Positioned(
                  left: finger.value!.dx - 22,
                  top: finger.value!.dy - 22,
                  child: IgnorePointer(
                    child: Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: Colors.black.withOpacity(0.28),
                          border: Border.all(color: Colors.white, width: 3)),
                    ),
                  ),
                ),
              if (slide.value != null)
                Positioned.fill(
                  child: ColoredBox(
                    color: const Color(0xFFF3F6F7),
                    child: Padding(
                        padding: const EdgeInsets.fromLTRB(72, 52, 72, 40),
                        child: slide.value),
                  ),
                ),
            ]),
          ),
        ),
      );

  Widget side() => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(note.value.step,
              style: text(18, color: orange, weight: FontWeight.w700)),
          const SizedBox(height: 10),
          Text(note.value.title,
              style: text(36, color: navy, weight: FontWeight.w700)),
          const SizedBox(height: 16),
          Text(note.value.body, style: text(22)),
          const Spacer(),
          Text(
              'Campaigns in ${place.value}, ${formatDay(today.value.millisecondsSinceEpoch)}',
              style: text(16, color: soft, weight: FontWeight.w500)),
          const SizedBox(height: 10),
          for (final i in config.value?.interventions ?? <Intervention>[])
            phaseRow(i),
        ],
      );

  Widget phaseRow(Intervention i) {
    final label = switch (i.phaseAt(today.value.millisecondsSinceEpoch)) {
      InterventionPhase.upcoming => 'Starts ${formatDay(i.startDate!)}',
      InterventionPhase.live => 'Live until ${formatDay(i.endDate!)}',
      InterventionPhase.closed => 'Closed on ${formatDay(i.endDate!)}',
    };

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      decoration: BoxDecoration(
          color: Colors.white,
          border: Border(left: BorderSide(color: colors[i.code]!, width: 6))),
      child: Row(children: [
        SizedBox(
            width: 110,
            child: Text(i.name,
                style:
                    text(19, color: colors[i.code]!, weight: FontWeight.w700))),
        Expanded(child: Text(numbers[i.code]!, style: text(16, color: soft))),
        Text(label, style: text(17, weight: FontWeight.w500)),
      ]),
    );
  }

  Widget device() => Container(
        padding: const EdgeInsets.all(9),
        decoration: BoxDecoration(
            color: const Color(0xFF1B1F22),
            borderRadius: BorderRadius.circular(34)),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(26),
          child: Column(children: [
            Container(
              height: 30,
              color: navy,
              padding: const EdgeInsets.symmetric(horizontal: 18),
              child: Row(children: [
                Text(formatDay(today.value.millisecondsSinceEpoch),
                    style:
                        text(14, color: Colors.white, weight: FontWeight.w500)),
                const Spacer(),
                Text('10:00', style: text(14, color: Colors.white)),
              ]),
            ),
            Expanded(
              child: ClipRect(
                child: LayoutBuilder(
                  builder: (_, box) => MediaQuery(
                    data: MediaQueryData(size: box.biggest),
                    child: phone.value,
                  ),
                ),
              ),
            ),
          ]),
        ),
      );
}

Widget heading(String title, String body) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: text(40, color: navy, weight: FontWeight.w700)),
        const SizedBox(height: 10),
        Text(body, style: text(22, color: soft)),
      ],
    );

Widget campaignCard(Intervention i, String who, String what, String where) {
  Widget row(String label, String value) => Padding(
        padding: const EdgeInsets.only(top: 14),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 92, child: Text(label, style: text(18, color: soft))),
          Expanded(
              child: Text(value, style: text(20, weight: FontWeight.w500))),
        ]),
      );

  return Container(
    padding: const EdgeInsets.all(26),
    decoration: BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: colors[i.code]!, width: 8))),
    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(i.name,
          style: text(30, color: colors[i.code]!, weight: FontWeight.w700)),
      Text(numbers[i.code]!, style: text(18, color: soft)),
      row('For', who),
      row('Gives', what),
      row('Dates', '${formatDay(i.startDate!)} to ${formatDay(i.endDate!)}'),
      row('Where', where),
    ]),
  );
}

void main() {
  testWidgets('campaign video', (tester) async {
    await tester.runAsync(loadFonts);
    debugDisableShadows = false;
    tester.view.physicalSize = const Size(1280, 720);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    SharedPreferences.setMockInitialValues({});

    // The app's own download, from a local server holding the two projects.
    await tester.runAsync(() async {
      final overrides = HttpOverrides.current;
      HttpOverrides.global = null;
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((request) async {
        final body = jsonDecode(await utf8.decoder.bind(request).join()) as Map;
        final id = ((body['Projects'] as List).first as Map)['id'];
        final ward = [both, netsOnly].firstWhere((w) => w.projectId == id);
        request.response.headers.contentType = ContentType.json;
        request.response.write(jsonEncode({
          'Project': [
            {
              'id': id,
              'additionalDetails': {
                'interventions': jsonDecode(
                    File('test/integrated_campaign/lists/${ward.list}')
                        .readAsStringSync()),
              },
            }
          ],
        }));
        await request.response.close();
      });
      for (final ward in [both, netsOnly]) {
        final outcome = await IntegratedConfigStore.refresh(
          projectId: ward.projectId,
          fetchProject: () => IntegratedConfigStore.fetchProjectJson(
            dio: Dio(BaseOptions(baseUrl: 'http://127.0.0.1:${server.port}')),
            searchPath: '/project/v1/_search',
            projectId: ward.projectId,
            tenantId: 'kb',
          ),
        );
        expect(outcome, IntegratedRefreshOutcome.updated);
      }
      await server.close(force: true);
      HttpOverrides.global = overrides;
    });
    IntegratedCampaignConfig configOf(Ward w) =>
        IntegratedConfigStore.cached(w.projectId)!.config;

    final data = FakeIntegratedDataSource()
      ..addHousehold('HH-GOWDA', village: both.code, memberCount: 4, people: [
        (
          id: 'G0',
          name: 'Basava Gowda',
          dob: '09/09/1988',
          gender: Gender.male
        ),
        (
          id: 'G1',
          name: 'Nila Gowda',
          dob: '18/07/2024',
          gender: Gender.female
        ),
      ])
      ..addHousehold('HH-NAIK',
          village: netsOnly.code,
          memberCount: 5,
          people: [
            (
              id: 'N0',
              name: 'Shanta Naik',
              dob: '11/11/1993',
              gender: Gender.female
            ),
            (
              id: 'N1',
              name: 'Rohan Naik',
              dob: '05/12/2024',
              gender: Gender.male
            ),
          ]);

    final s = Stage(tester);
    if (s.out.existsSync()) s.out.deleteSync(recursive: true);
    s.out.createSync(recursive: true);

    IntegratedVisitService serviceFor(Ward w) => IntegratedVisitService(
          config: configOf(w),
          data: data,
          context: IntegratedContext(
            projectId: w.projectId,
            tenantId: 'kb',
            userUuid: 'DEMO-WORKER',
            beneficiaryType: BeneficiaryType.individual,
            boundaryCode: w.code,
            boundaryName: w.name,
          ),
          clock: () => s.today.value,
          idGenerator: () => 'ID-${UniqueKey()}',
        );
    for (final w in [both, netsOnly]) {
      final service = serviceFor(w);
      for (final v in await service.loadVillage()) {
        await service.ensureEnrolled(v);
      }
    }

    List<String> uses(Ward w, Set<String> names) => [
          for (final i in configOf(w).interventions)
            if (i.criteria.any((c) =>
                ConditionEvaluator.variablesIn(c.condition)
                    .any(names.contains)))
              i.name,
        ];

    Future<void> open(Ward w, DateTime now) async {
      s.today.value = now;
      s.config.value = configOf(w);
      s.place.value = w.name;
      final service = serviceFor(w);
      s.phone.value = MaterialApp(
        key: UniqueKey(),
        debugShowCheckedModeBanner: false,
        theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: orange)),
        home: IntegratedVillagePage(
          service: service,
          onRegisterNew: (context) async {
            final family = await Navigator.of(context).push<DemoFamily>(
              MaterialPageRoute(
                builder: (_) => DemoRegisterPage(
                  village: w.name,
                  use: DemoQuestionUse(
                    dateOfBirth: uses(w, {'age'}),
                    memberCount: uses(w, {'memberCount'}),
                    gender: uses(w, {'gender'}),
                    pregnant: uses(w, {'pregnant'}),
                  ),
                ),
              ),
            );
            if (family == null) return;
            data.addHousehold('HH-NEW',
                village: w.code,
                memberCount: family.memberCount,
                people: [
                  for (final (n, p) in family.people.indexed)
                    (
                      id: 'NEW$n',
                      name: p.name,
                      dob: p.dateOfBirth,
                      gender: p.female == true ? Gender.female : Gender.male
                    ),
                ]);
            await service
                .ensureEnrolled((await service.loadHousehold('HH-NEW'))!);
          },
        ),
      );
      await tester.pumpAndSettle();
    }

    final polio = configOf(both).intervention('POLIO')!;
    final nets = configOf(both).intervention('Bednet')!;

    // ── The idea ──
    s.slide.value = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Text('Integrated Health Campaigns',
            style: text(22, color: orange, weight: FontWeight.w700)),
        const SizedBox(height: 12),
        Text('Two campaigns, one family visit',
            style: text(58, color: navy, weight: FontWeight.w700)),
        const SizedBox(height: 20),
        Text(
            'Polio and Bed nets were set up as two separate HCM campaigns.\n'
            'The health worker sees them as one list.',
            style: text(26)),
        const SizedBox(height: 72),
        Text(
            'Campaign data: hackathon HCM database (synthetic). Families are made up.\n'
            'The visit screens are the field app\'s own. The registration form, server and phone storage are demo stand-ins.',
            style: text(17, color: soft)),
      ],
    );
    await tester.pumpWidget(s.build());
    await s.hold(6);

    await s.show(
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        heading('Today: two separate campaigns',
            'Each has its own rules, products, dates and wards.'),
        const SizedBox(height: 30),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
              child: campaignCard(polio, 'Each child up to 59 months',
                  'nOPV2, mOPV2, bOPV', '10 wards')),
          const SizedBox(width: 32),
          Expanded(
              child: campaignCard(nets, 'Each household',
                  '1 net per 2 members, up to 3', '216 wards')),
        ]),
      ]),
      8,
    );

    Widget wardCard(Ward w, String count, List<Intervention> items) =>
        Container(
          color: Colors.white,
          padding: const EdgeInsets.all(26),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(count, style: text(30, color: navy, weight: FontWeight.w700)),
            Text('for example ${w.name} (${w.code})',
                style: text(18, color: soft)),
            const SizedBox(height: 18),
            for (final i in items)
              Container(
                width: double.infinity,
                margin: const EdgeInsets.only(bottom: 12),
                padding: const EdgeInsets.all(16),
                color: colors[i.code]!.withOpacity(0.10),
                child: Text(i.name,
                    style: text(24,
                        color: colors[i.code]!, weight: FontWeight.w700)),
              ),
          ]),
        );
    await s.show(
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        heading('Merged: one list on each ward\'s project',
            'Stored in the project\'s additionalDetails.interventions. No backend code change.'),
        const SizedBox(height: 30),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: wardCard(both, '10 wards get both', [polio, nets])),
          const SizedBox(width: 32),
          Expanded(
              child: wardCard(netsOnly, '206 wards get nets only', [nets])),
        ]),
      ]),
      8,
    );

    // ── Before the start: register once ──
    await open(both, DateTime(2026, 12, 22, 10));
    s.slide.value = null;
    await s.say(
        const Note('STEP 1 · REGISTER', 'Both campaigns on one screen',
            'It is 22 Dec in Nnassanpete. Delivery opens on 23 Dec, so the worker can register families now but not deliver.'),
        6);
    await s.tap('integrated-register-new');
    await s.say(
        const Note('STEP 1 · REGISTER', 'One registration for both',
            'The family is asked once. Each question shows which campaign uses the answer.'),
        4);
    await s.type('reg-members', '5');
    await s.type('reg-name-0', 'Kavya Patil');
    await s.type('reg-dob-0', '14/03/1994');
    await s.tap('reg-female-0');
    await s.tap('reg-add');
    await s.type('reg-name-1', 'Arjun Patil');
    await s.type('reg-dob-1', '01/11/2022');
    await s.tap('reg-male-1');
    await s.tap('reg-add');
    await s.type('reg-name-2', 'Meera Patil');
    await s.type('reg-dob-2', '10/05/2026');
    await s.tap('reg-female-2');
    await s.tap('reg-save');
    await s.tap('integrated-household-HH-NEW');
    expect(find.byKey(const Key('integrated-deliver-all')), findsNothing);
    await s.say(
        const Note(
            'STEP 1 · REGISTER',
            'Registered for both, nothing to give yet',
            'Every line shows its start date. There is no Deliver button before the campaign opens.'),
        5.5);

    // ── Both live ──
    await open(both, DateTime(2026, 12, 24, 10));
    await s.say(
        const Note('STEP 2 · DELIVER', 'Two days later, both are live',
            'Nothing was changed by hand. The campaign dates opened delivery, and the counts show what is due.'),
        5.5);
    await s.tap('integrated-household-HH-NEW');
    expect(find.text('Deliver all due (3)'), findsOneWidget);
    await s.say(
        const Note('STEP 2 · DELIVER', 'One list for the whole family',
            'Bed nets for the household: 5 members, 3 nets.\nPolio for Arjun (4 years) and Meera (7 months).\nKavya is an adult, so no polio for her.'),
        7);
    await s.tap('integrated-deliver-all');
    await s.say(
        const Note('STEP 2 · DELIVER', 'Deliver both in one action',
            'The worker checks the list and confirms once.'),
        4);
    await s.tap('integrated-confirm-all');
    expect(data.taskRecords, hasLength(3));
    await s.say(
        const Note('STEP 2 · DELIVER', 'Two campaigns done in one visit',
            'All three deliveries are recorded, each under its own campaign type.'),
        5);
    await s.tapOn(find.byTooltip('Back'));
    await s.say(
        const Note('STEP 2 · DELIVER', 'Progress for each campaign',
            'The ward screen counts Polio and Bed nets separately. The Gowda family is still to be visited.'),
        5);

    // ── Another ward ──
    await open(netsOnly, DateTime(2026, 12, 24, 10));
    expect(
        find.byKey(const Key('integrated-intervention-POLIO')), findsNothing);
    await s.say(
        const Note(
            'STEP 3 · ANOTHER WARD',
            'Each ward shows only its own campaigns',
            'Same app, same day, in Dushinakoppa. This ward is only in the Bed nets campaign, so Polio does not appear.'),
        6);
    await s.tap('integrated-household-HH-NAIK');
    await s.say(
        const Note('STEP 3 · ANOTHER WARD', 'Only nets are offered here',
            'Rohan is 2 years old, but Polio is not planned in this ward.'),
        5);
    await s.tap('integrated-deliver-Bednet-HH-NAIK');
    await s.hold(1.5);
    await s.tap('integrated-confirm');
    await s.hold(2.5);

    // ── One closes, the other continues ──
    await open(both, DateTime(2027, 1, 1, 10));
    await s.say(
        const Note('STEP 4 · DATES', 'Each campaign keeps its own dates',
            'It is 1 Jan in Nnassanpete. Polio closed on 31 Dec. Bed nets are open for one more day.'),
        6);
    await s.tap('integrated-household-HH-GOWDA');
    await s.say(
        const Note('STEP 4 · DATES', 'Late visit: nets yes, polio closed',
            'The Gowda family was missed in December. The worker can still give nets, and the missed polio dose stays visible.'),
        6.5);
    await s.tap('integrated-deliver-Bednet-HH-GOWDA');
    await s.hold(1.5);
    await s.tap('integrated-confirm');
    await s.hold(3);

    // ── What was saved: read back from the stored records ──
    String field(TaskModel t, String key) => t.additionalFields!.fields
        .firstWhere((f) => f.key == key)
        .value
        .toString();
    String subject(String id) {
      for (final p in data.people) {
        if (p.clientReferenceId == id) return p.name!.givenName!;
      }
      final head = data.members.firstWhere(
          (m) => m.householdClientReferenceId == id && m.isHeadOfHousehold);

      return '${subject(head.individualClientReferenceId!)} (household)';
    }

    final productNames = {
      for (final i in [polio, nets])
        for (final c in i.criteria)
          for (final p in c.products) p.productVariantId: p.name,
    };
    expect(data.taskRecords, hasLength(5));
    Widget cells(List<String> values, {bool head = false, Color? tint}) =>
        Container(
          color: head ? navy : Colors.white,
          margin: const EdgeInsets.only(bottom: 3),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          child: Row(children: [
            for (final (n, v) in values.indexed)
              Expanded(
                flex: const [3, 2, 4, 5, 3][n],
                child: Text(v,
                    style: text(18,
                        color: head
                            ? Colors.white
                            : n == 1
                                ? tint!
                                : ink,
                        weight: head || n == 1
                            ? FontWeight.w700
                            : FontWeight.w400)),
              ),
          ]),
        );
    await s.show(
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        heading('What the app saved',
            'Ordinary HCM task records, each tagged with its campaign type for reporting.'),
        const SizedBox(height: 26),
        cells(['Ward', 'Type', 'Given to', 'Products', 'Date'], head: true),
        for (final t in data.taskRecords)
          cells([
            t.address!.locality!.name!,
            field(t, 'interventionName'),
            subject(field(t, 'integratedSubjectId')),
            t.resources!
                .map((r) =>
                    '${r.quantity} × ${productNames[r.productVariantId]}')
                .join(', '),
            formatDay(t.createdDate!),
          ], tint: colors[field(t, 'interventionCode')]),
      ]),
      8,
    );
    await s.show(
      Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text('One registration. One visit. Two campaigns.',
                style: text(48, color: navy, weight: FontWeight.w700)),
            const SizedBox(height: 24),
            Text(
                'Each ward gets its own mix, each campaign keeps its own dates,\n'
                'and every delivery can be reported separately.',
                style: text(26)),
          ]),
      5,
    );
    s.list.writeln("file '${s.last}'");
    File('${s.out.path}/frames.txt').writeAsStringSync(s.list.toString());
    debugDisableShadows = true;
  },
      skip: Platform.environment['RECORD_CAMPAIGN'] != '1',
      timeout: const Timeout(Duration(minutes: 8)));
}
