// Shared by the flow recordings: draws the caption, the phone's date bar and
// the app, drives the screens and writes what is shown as numbered pictures.
import 'dart:async';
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
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_merge.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_service.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/pages/integrated_format.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/pages/integrated_village_page.dart';

import 'fake_data_source.dart';
import 'flow_shell.dart';

const _frame = Duration(milliseconds: 40);
const _navy = Color(0xFF0B4B66);

/// Loads the fonts the app's theme names; a test run has none by default.
Future<void> loadAppFonts() async {
  final flutterRoot = Platform.environment['FLUTTER_ROOT'] ??
      File(Platform.resolvedExecutable).parent.parent.parent.parent.parent.path;
  final material = '$flutterRoot/bin/cache/artifacts/material_fonts';
  Future<ByteData> read(String path) async =>
      ByteData.view(File(path).readAsBytesSync().buffer);

  await (FontLoader('Roboto')
        ..addFont(read('$material/Roboto-Regular.ttf'))
        ..addFont(read('$material/Roboto-Medium.ttf'))
        ..addFont(read('$material/Roboto-Bold.ttf')))
      .load();
  await (FontLoader('Roboto-bold')..addFont(read('$material/Roboto-Bold.ttf')))
      .load();
  await (FontLoader('MaterialIcons')
        ..addFont(read('$material/MaterialIcons-Regular.otf')))
      .load();

  // The heading font ships inside the app's component library.
  final packages =
      jsonDecode(File('.dart_tool/package_config.json').readAsStringSync())
          as Map;
  final library = (packages['packages'] as List)
      .cast<Map>()
      .firstWhere((p) => p['name'] == 'digit_ui_components');
  final condensed = File(
    '${Uri.parse(library['rootUri'] as String).toFilePath()}'
    '/assets/fonts/Roboto/RobotoCondensed-Regular.ttf',
  );
  if (condensed.existsSync()) {
    await (FontLoader('Roboto Condensed')..addFont(read(condensed.path)))
        .load();
  }
}

/// The phone database, in memory, with the family shapes of the demo form.
class FlowData extends FakeIntegratedDataSource {
  int _newFamilies = 0;

  /// Adds a family; ids are `HH-<id>` and `IND-<id>-<position>`.
  void addFamily(
    String id,
    FlowProject project,
    int memberCount,
    List<DemoPerson> family,
  ) {
    final householdId = 'HH-$id';
    households.add(HouseholdModel(
      clientReferenceId: householdId,
      memberCount: memberCount,
      tenantId: 'demo',
      address: AddressModel(
        relatedClientReferenceId: householdId,
        locality: LocalityModel(
          code: project.villageCode,
          name: project.villageName,
        ),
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
        // Extra registration answers travel on the individual, where the
        // real form keeps its additional fields.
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
    }
  }

  String nextNewFamilyId() => 'NEW${++_newFamilies}';
}

/// A local server that answers the app's project search with each project's
/// `additionalDetails.interventions`, so the app's own download code runs.
class ProjectServer {
  ProjectServer(this._server, this.lists);

  final HttpServer _server;

  /// Project id to the list on that project.
  final Map<String, Object?> lists;

  static Future<ProjectServer> start(Map<String, Object?> lists) async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final result = ProjectServer(server, lists);
    server.listen((request) async {
      final body = jsonDecode(await utf8.decoder.bind(request).join()) as Map;
      final id = ((body['Projects'] as List).first as Map)['id'];
      request.response.headers.contentType = ContentType.json;
      request.response.write(jsonEncode({
        'Project': [
          {
            'id': id,
            'additionalDetails': {'interventions': lists[id]},
          },
        ],
      }));
      await request.response.close();
    });

    return result;
  }

  /// The app's own download and save, as project selection runs it.
  Future<IntegratedRefreshOutcome> download(String projectId, DateTime now) =>
      IntegratedConfigStore.refresh(
        projectId: projectId,
        now: now,
        fetchProject: () => IntegratedConfigStore.fetchProjectJson(
          dio: Dio(BaseOptions(baseUrl: 'http://127.0.0.1:${_server.port}')),
          searchPath: '/project/v1/_search',
          projectId: projectId,
          tenantId: 'demo',
        ),
      );

  Future<void> stop() => _server.close(force: true);
}

/// Which deliveries of a project read each registration question.
DemoQuestionUse questionUse(IntegratedCampaignConfig config) {
  final byVariable = <String, List<String>>{};
  for (final intervention in config.interventions) {
    for (final criterion in intervention.criteria) {
      for (final name in ConditionEvaluator.variablesIn(criterion.condition)) {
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

class FlowRecorder {
  FlowRecorder(this.tester, this.server);

  final WidgetTester tester;
  final ProjectServer server;
  final rootKey = GlobalKey();
  final caption = ValueNotifier<String>('');
  final finger = ValueNotifier<Offset?>(null);
  final today = ValueNotifier(DateTime(2026, 12, 22, 10));
  final slide = ValueNotifier<Widget?>(null);
  final _app = ValueNotifier<Widget>(const SizedBox());

  FlowData data = FlowData();
  Completer<void>? _download;
  FlowProject? _downloading;
  Completer<FlowProject>? _merge;
  List<FlowProject>? _merging;
  late Directory _out;
  late StringBuffer _list;
  int _frames = 0;
  String? _lastFile;

  void begin(String name) {
    _out = Directory('build/integrated_flow_recording/$name');
    if (_out.existsSync()) _out.deleteSync(recursive: true);
    _out.createSync(recursive: true);
    _list = StringBuffer();
    _frames = 0;
    data = FlowData();
    IntegratedConfigStore.resetCache();
  }

  void end() {
    // The concat format needs the last file named once more.
    _list.writeln("file '$_lastFile'");
    File('${_out.path}/frames.txt').writeAsStringSync(_list.toString());
  }

  Future<void> capture([double seconds = 0.04]) async {
    final boundary =
        rootKey.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final bytes = await tester.runAsync(() async {
      final image = await boundary.toImage(pixelRatio: 1.5);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      image.dispose();

      return data!.buffer.asUint8List();
    });
    final name = 'f${(++_frames).toString().padLeft(4, '0')}.png';
    File('${_out.path}/$name').writeAsBytesSync(bytes!);
    _list
      ..writeln("file '$name'")
      ..writeln('duration $seconds');
    _lastFile = name;
  }

  /// Lets animations play, one captured frame at a time.
  Future<void> play(int count) async {
    for (var i = 0; i < count; i++) {
      await tester.pump(_frame);
      await capture();
    }
  }

  /// Finishes animations and stays on the result.
  Future<void> hold(double seconds) async {
    await tester.pumpAndSettle();
    await capture(seconds);
    // Let the same time pass in the app, so a "saved" message goes away
    // when it would on a phone.
    await tester.pump(Duration(milliseconds: (seconds * 1000).round()));
  }

  Future<void> say(String text, [double seconds = 3]) async {
    caption.value = text;
    await tester.pump();
    await hold(seconds);
  }

  /// Scrolls until [finder] is on screen.
  Future<void> reveal(Finder finder) async {
    await tester.pumpAndSettle();
    final list = find.byWidgetPredicate((w) =>
        (w is ListView || w is SingleChildScrollView) &&
        w.key is ValueKey<String>);
    for (var i = 0; i < 10 && finder.evaluate().isEmpty; i++) {
      await tester.drag(list.last, const Offset(0, -220));
      await play(5);
    }
    await tester.ensureVisible(finder);
    await tester.pumpAndSettle();
  }

  /// Taps with a visible finger. With [settle] false the screen is left
  /// as it is, for when a spinner keeps turning.
  Future<void> tap(Finder finder, {bool settle = true}) async {
    await reveal(finder);
    finger.value = tester.getCenter(finder);
    await tester.pump();
    await capture(0.5);
    await tester.tap(finder);
    finger.value = null;
    await play(12);
    if (settle) await tester.pumpAndSettle();
  }

  Future<void> tapKey(String key, {bool settle = true}) =>
      tap(find.byKey(Key(key)), settle: settle);

  Future<void> type(String key, String text) async {
    final field = find.byKey(Key(key));
    await tap(field);
    final step = (text.length / 4).ceil();
    for (var end = step; end < text.length + step; end += step) {
      await tester.enterText(
          field, text.substring(0, end > text.length ? text.length : end));
      await tester.pump();
      await capture(0.15);
    }
    await hold(0.5);
  }

  Future<void> back() => tap(find.byTooltip('Back').last);

  /// Changes the date of the phone, shown in the bar above the app.
  Future<void> setDate(DateTime date, String text, [double seconds = 4]) async {
    today.value = date;
    await say(text, seconds);
  }

  IntegratedVisitService serviceFor(FlowProject project) =>
      IntegratedVisitService(
        config: IntegratedConfigStore.cached(project.id)!.config,
        data: data,
        context: IntegratedContext(
          // A campaign merged on the phone works under its first campaign.
          projectId:
              project.sourceIds.isEmpty ? project.id : project.sourceIds.first,
          tenantId: 'demo',
          userUuid: 'DEMO-WORKER',
          beneficiaryType: BeneficiaryType.individual,
          boundaryCode: project.villageCode,
          boundaryName: project.villageName,
        ),
        clock: () => today.value,
      );

  /// Registers the families already on the phone for [project], as an
  /// earlier registration round would have.
  Future<void> enrolExisting(FlowProject project) async {
    final service = serviceFor(project);
    for (final visit in await service.loadVillage()) {
      await service.ensureEnrolled(visit);
    }
  }

  Future<void> _openVisit(BuildContext context, FlowProject project) async {
    final stored = IntegratedConfigStore.cached(project.id)!;
    final service = serviceFor(project);
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => IntegratedVillagePage(
          service: service,
          settingsSavedAt: stored.savedAt,
          onRegisterNew: (pageContext) async {
            // Stands in for the app's registration form.
            final family = await Navigator.of(pageContext).push<DemoFamily>(
              MaterialPageRoute(
                builder: (_) => DemoRegisterPage(
                  village: project.villageName,
                  use: questionUse(stored.config),
                ),
              ),
            );
            if (family == null) return;
            final id = data.nextNewFamilyId();
            data.addFamily(id, project, family.memberCount, family.people);
            final visit = await service.loadHousehold('HH-$id');
            if (visit != null) await service.ensureEnrolled(visit);
          },
        ),
      ),
    );
  }

  /// After the merged entry was tapped: runs the app's own download of each
  /// of its campaigns and its own merge, then lets the screen move on.
  Future<FlowProject> finishMerge() async {
    final selected = _merging!;
    for (final project in selected) {
      final outcome =
          await tester.runAsync(() => server.download(project.id, today.value));
      expect(outcome, IntegratedRefreshOutcome.updated);
    }
    final result = await tester.runAsync(() => IntegratedConfigStore.saveMerged(
          [for (final project in selected) project.asSource],
          now: today.value,
        ));
    expect(result, isNotNull);
    final first = selected.first;
    final merged = FlowProject(
      id: IntegratedMerge.mergedId(selected.map((p) => p.id)),
      name: selected.map((p) => p.name).join(' + '),
      villageCode: first.villageCode,
      villageName: first.villageName,
      district: first.district,
      block: first.block,
      villageLabel: first.villageLabel,
      sourceIds: [for (final project in selected) project.id],
    );
    _merge!.complete(merged);

    return merged;
  }

  /// Starts the app at the login screen. With [merging], campaigns of the
  /// same locality are also listed merged on the project screen.
  Future<void> start(
    List<FlowProject> projects, {
    bool merging = false,
    bool boundary = true,
  }) async {
    _app.value = FlowShell(
      key: UniqueKey(),
      projects: projects,
      onDownload: (project) {
        _downloading = project;
        _download = Completer<void>();

        return _download!.future;
      },
      onOpenVisit: _openVisit,
      showBoundary: boundary,
      onMerge: merging
          ? (selected) {
              _merging = selected;
              _merge = Completer<FlowProject>();

              return _merge!.future;
            }
          : null,
    );
    await tester.pumpWidget(_frameWidget());
    await tester.pumpAndSettle();
  }

  /// Login, project, download, village and home, up to the home screen.
  Future<void> loginAndSelect(
    FlowProject project, {
    required String user,
    required String projectsCaption,
    required String downloadCaption,
    required String homeCaption,
    bool boundary = true,
  }) async {
    await say('The worker logs in, online.', 2.5);
    await type('login-user', user);
    await type('login-password', 'eGov@1234');
    await tapKey('login-submit', settle: false);
    await play(28);
    await say(projectsCaption, 5);
    await tapKey('project-${project.id}', settle: false);
    caption.value = downloadCaption;
    await play(40);
    final outcome =
        await tester.runAsync(() => server.download(project.id, today.value));
    expect(outcome, IntegratedRefreshOutcome.updated);
    expect(_downloading, project);
    await capture(2.5);
    _download!.complete();
    await play(10);
    if (boundary) {
      await say(
        'The worker chooses the village to work in.',
        2.5,
      );
      await tapKey('village-pick');
      await hold(0.8);
      await tapKey('village-submit');
    }
    await say(homeCaption, 6);
  }

  Future<void> openVisit() => tapKey('integrated-visit-tile');

  Widget _frameWidget() => RepaintBoundary(
        key: rootKey,
        child: Directionality(
          textDirection: TextDirection.ltr,
          child: Stack(
            children: [
              Column(
                children: [
                  ValueListenableBuilder<String>(
                    valueListenable: caption,
                    builder: (_, text, __) => Container(
                      height: 100,
                      width: double.infinity,
                      color: _navy,
                      alignment: Alignment.center,
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      child: Text(
                        text,
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          fontFamily: 'Roboto',
                          color: Colors.white,
                          fontSize: 15,
                          height: 1.3,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ),
                  ),
                  // The phone's own bar: today's date on the phone.
                  ValueListenableBuilder<DateTime>(
                    valueListenable: today,
                    builder: (_, now, __) => Container(
                      height: 28,
                      color: Colors.black,
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                      child: Row(
                        children: [
                          const Icon(Icons.calendar_today,
                              size: 13, color: Colors.white),
                          const SizedBox(width: 6),
                          Text(
                            formatDay(now.millisecondsSinceEpoch),
                            style: const TextStyle(
                              fontFamily: 'Roboto',
                              color: Colors.white,
                              fontSize: 13,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const Spacer(),
                          const Icon(Icons.signal_cellular_alt,
                              size: 14, color: Colors.white),
                          const SizedBox(width: 6),
                          const Icon(Icons.battery_5_bar,
                              size: 14, color: Colors.white),
                        ],
                      ),
                    ),
                  ),
                  Expanded(
                    child: LayoutBuilder(
                      builder: (context, box) => MediaQuery(
                        data:
                            MediaQuery.of(context).copyWith(size: box.biggest),
                        child: Stack(
                          children: [
                            ValueListenableBuilder<Widget>(
                              valueListenable: _app,
                              builder: (_, app, __) => app,
                            ),
                            ValueListenableBuilder<Widget?>(
                              valueListenable: slide,
                              builder: (_, value, __) => value == null
                                  ? const SizedBox.shrink()
                                  : Positioned.fill(
                                      child: ColoredBox(
                                        color: const Color(0xFFEEEEEE),
                                        child: value,
                                      ),
                                    ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              ValueListenableBuilder<Offset?>(
                valueListenable: finger,
                builder: (_, at, __) => at == null
                    ? const SizedBox.shrink()
                    : Positioned(
                        left: at.dx - 22,
                        top: at.dy - 22,
                        child: IgnorePointer(
                          child: Container(
                            width: 44,
                            height: 44,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: Colors.black.withOpacity(0.25),
                              border: Border.all(color: Colors.white, width: 3),
                            ),
                          ),
                        ),
                      ),
              ),
            ],
          ),
        ),
      );
}
