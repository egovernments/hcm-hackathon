// Renders the integrated-visit screens to pictures, using the sample data of
// the preview app. Does nothing in a normal test run. To (re)create the
// pictures in test/integrated_campaign/screenshots/:
//   flutter test --update-goldens test/integrated_campaign/screenshots_test.dart
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/demo/demo_main.dart';

Future<void> _loadFonts() async {
  final flutterRoot = Platform.environment['FLUTTER_ROOT'] ??
      File(Platform.resolvedExecutable).parent.parent.parent.parent.parent.path;
  final dir = '$flutterRoot/bin/cache/artifacts/material_fonts';
  Future<ByteData> read(String name) async =>
      ByteData.view(File('$dir/$name').readAsBytesSync().buffer);
  final roboto = FontLoader('Roboto')
    ..addFont(read('Roboto-Regular.ttf'))
    ..addFont(read('Roboto-Medium.ttf'))
    ..addFont(read('Roboto-Bold.ttf'));
  await roboto.load();
  final icons = FontLoader('MaterialIcons')
    ..addFont(read('MaterialIcons-Regular.otf'));
  await icons.load();
}

void main() {
  testWidgets('screenshot tour', (tester) async {
    if (!autoUpdateGoldenFiles) return;
    await tester.runAsync(_loadFonts);
    // Tests draw shadows as black outlines unless told otherwise.
    debugDisableShadows = false;
    tester.view.physicalSize = const Size(840, 1700);
    tester.view.devicePixelRatio = 2.0;
    addTearDown(tester.view.reset);

    var step = 0;
    Future<void> shot(String name) async {
      await tester.pumpAndSettle();
      step++;
      await expectLater(
        find.byType(MaterialApp),
        matchesGoldenFile(
            'screenshots/${step.toString().padLeft(2, '0')}_$name.png'),
      );
    }

    Future<void> start(String village, int dateIndex) async {
      await tester.pumpWidget(DemoApp(
        key: UniqueKey(),
        village: village,
        dateLabel: demoDateLabels[dateIndex],
      ));
      await tester.pumpAndSettle();
    }

    Future<void> tapKey(String key) async {
      await tester.tap(find.byKey(Key(key)));
      await tester.pumpAndSettle();
    }

    // Rampur, 22 Dec: Polio + Bed nets deliver, SMC register only.
    await start('RAMPUR', 0);
    await shot('start_rampur_22_dec');
    await tester.tap(find.text('Open Integrated Visit'));
    await shot('rampur_village');
    await tapKey('integrated-household-HH-DEVI');
    await shot('devi_family_before');
    await tapKey('integrated-deliver-BEDNET-HH-DEVI');
    await shot('deliver_bed_nets_sheet');
    await tapKey('integrated-confirm');
    await shot('devi_family_nets_delivered');
    await tapKey('integrated-deliver-all');
    await shot('deliver_all_confirm');
    await tapKey('integrated-confirm-all');
    await shot('devi_family_after');
    await tester.pageBack();
    await tester.pumpAndSettle();
    await shot('rampur_village_after');
    await tapKey('integrated-household-HH-YADAV');
    await shot('yadav_family_missing_birth_date');
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tapKey('integrated-register-new');
    await shot('rampur_new_family_registered');

    // Other villages, same day: different combinations.
    await start('SITAPUR', 0);
    await tester.tap(find.text('Open Integrated Visit'));
    await shot('sitapur_village');
    await tapKey('integrated-household-HH-SINGH');
    await shot('singh_family_sitapur');
    await start('DEVGAON', 0);
    await tester.tap(find.text('Open Integrated Visit'));
    await shot('devgaon_village');

    // Rampur a month later: SMC opens by itself.
    await start('RAMPUR', 1);
    await tester.tap(find.text('Open Integrated Visit'));
    await shot('rampur_village_22_jan');
    await tester.enterText(
        find.byKey(const Key('integrated-search')), 'sunita');
    await tester.pumpAndSettle();
    await tapKey('integrated-household-HH-DEVI');
    await shot('devi_family_22_jan_smc_open');
    await tapKey('integrated-deliver-all');
    await tapKey('integrated-confirm-all');
    await shot('devi_family_22_jan_all_done');
    await start('RAMPUR', 1);
    await shot('records_saved');
    debugDisableShadows = true;
  });
}
