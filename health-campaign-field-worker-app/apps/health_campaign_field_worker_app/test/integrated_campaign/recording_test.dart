// Records a walk through the integrated-visit screens as video frames, using
// the sample data of the preview app. Does nothing in a normal test run.
// To record, from the app folder:
//   RECORD_INTEGRATED=1 flutter test test/integrated_campaign/recording_test.dart
// then join the frames with the ffmpeg command printed at the end.
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/demo/demo_main.dart';

const _frame = Duration(milliseconds: 40);
const _captionHeight = 96.0;

Future<void> _loadFonts() async {
  final flutterRoot = Platform.environment['FLUTTER_ROOT'] ??
      File(Platform.resolvedExecutable).parent.parent.parent.parent.parent.path;
  final dir = '$flutterRoot/bin/cache/artifacts/material_fonts';
  Future<ByteData> read(String name) async =>
      ByteData.view(File('$dir/$name').readAsBytesSync().buffer);
  await (FontLoader('Roboto')
        ..addFont(read('Roboto-Regular.ttf'))
        ..addFont(read('Roboto-Medium.ttf'))
        ..addFont(read('Roboto-Bold.ttf')))
      .load();
  await (FontLoader('MaterialIcons')
        ..addFont(read('MaterialIcons-Regular.otf')))
      .load();
}

void main() {
  final record = Platform.environment['RECORD_INTEGRATED'] == '1';

  testWidgets('recording: two villages of one campaign', (tester) async {
    if (!record) return;
    await tester.runAsync(_loadFonts);
    debugDisableShadows = false;
    tester.view.physicalSize = const Size(420, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final out = Directory('build/integrated_recording')
      ..createSync(recursive: true);
    for (final old in out.listSync()) {
      old.deleteSync();
    }
    final list = StringBuffer();
    final rootKey = GlobalKey();
    final caption = ValueNotifier<String>('');
    final finger = ValueNotifier<Offset?>(null);
    var frames = 0;
    String? lastFile;

    Future<void> capture([double seconds = 0.04]) async {
      final boundary =
          rootKey.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final bytes = await tester.runAsync(() async {
        final image = await boundary.toImage(pixelRatio: 1.5);
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        image.dispose();

        return data!.buffer.asUint8List();
      });
      final name = 'f${(++frames).toString().padLeft(4, '0')}.png';
      File('${out.path}/$name').writeAsBytesSync(bytes!);
      list
        ..writeln("file '$name'")
        ..writeln('duration $seconds');
      lastFile = name;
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
    }

    Future<void> say(String text, [double seconds = 2.5]) async {
      caption.value = text;
      await tester.pump();
      await hold(seconds);
    }

    Future<void> tap(Finder finder) async {
      await tester.pumpAndSettle();
      finger.value = tester.getCenter(finder);
      await tester.pump();
      await capture(0.5);
      await tester.tap(finder);
      finger.value = null;
      await play(12);
      await tester.pumpAndSettle();
    }

    Future<void> tapKey(String key) => tap(find.byKey(Key(key)));

    Future<void> start(String village, int dateIndex) async {
      await tester.pumpWidget(
        RepaintBoundary(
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
                        height: _captionHeight,
                        width: double.infinity,
                        color: const Color(0xFF0B4B66),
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
                    Expanded(
                      child: DemoApp(
                        key: UniqueKey(),
                        village: village,
                        dateLabel: demoDateLabels[dateIndex],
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
                                border:
                                    Border.all(color: Colors.white, width: 3),
                              ),
                            ),
                          ),
                        ),
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    // ── Rampur ──────────────────────────────────────────────────────────
    caption.value = 'One campaign, four deliveries:\n'
        'Polio, SMC, Bed nets, Vitamin A.\nSample data, no server.';
    await start('RAMPUR', 0);
    await hold(3);
    await say('Village 1: Rampur, 22 Dec 2026', 1.5);
    await tap(find.text('Open Integrated Visit'));
    await say(
      'Rampur: Polio and Bed nets are delivered today.\n'
      'SMC is register only until 22 Jan. Vitamin A is off.',
      4.5,
    );
    await say('Find a family by name', 1);
    await tap(find.byKey(const Key('integrated-search')));
    for (final typed in ['s', 'su', 'sun', 'suni']) {
      await tester.enterText(
          find.byKey(const Key('integrated-search')), typed);
      await tester.pump();
      await capture(0.25);
    }
    await hold(1);
    await tapKey('integrated-household-HH-DEVI');
    await say(
      'Devi family: Deliver buttons on Polio and Bed nets.\n'
      'SMC is registered, no button until 22 Jan.',
      4.5,
    );
    await say('Deliver Polio to the baby', 1);
    await tapKey('integrated-deliver-POLIO-IND-DEVI-1');
    await hold(1.5);
    await tapKey('integrated-confirm');
    await say('Saved. Only that line is marked delivered.', 2.5);
    await say('Deliver bed nets: 5 members, so 3 nets', 1);
    await tapKey('integrated-deliver-BEDNET-HH-DEVI');
    await hold(1.5);
    await tapKey('integrated-confirm');
    await hold(2);
    await tap(find.byTooltip('Back'));
    await say('Rampur counts are updated.', 3);

    // ── Madhopur ────────────────────────────────────────────────────────
    caption.value = 'Village 2: Madhopur, same campaign, same day.\n'
        'Different settings.';
    await start('MADHOPUR', 0);
    await hold(3);
    await tap(find.text('Open Integrated Visit'));
    await say(
      'Madhopur: Polio (same as Rampur) and Vitamin A.\n'
      'No SMC and no Bed nets here.',
      4.5,
    );
    await tapKey('integrated-household-HH-VERMA');
    await say(
      'Verma family: Kabir (2 years) gets Polio and Vitamin A.\n'
      'Tara (4 months) gets Polio only: too young for Vitamin A.',
      5,
    );
    await say('Deliver Vitamin A to Kabir', 1);
    await tapKey('integrated-deliver-VITA-IND-VERMA-1');
    await hold(1.5);
    await tapKey('integrated-confirm');
    await say('Saved as a Vitamin A delivery.', 2.5);
    await say('Deliver everything else that is due, in one step', 1.5);
    await tapKey('integrated-deliver-all');
    await hold(2.5);
    await tapKey('integrated-confirm-all');
    await say('All due deliveries for this family are recorded.', 3);
    await tap(find.byTooltip('Back'));
    await say('Madhopur counts. The Ansari family is still due.', 3.5);

    // ── What was saved ──────────────────────────────────────────────────
    caption.value = 'Every delivery is saved with its type,\n'
        'under the one campaign.';
    await start('MADHOPUR', 0);
    await hold(5);

    // The concat format needs the last file named once more.
    list.writeln("file '$lastFile'");
    File('${out.path}/frames.txt').writeAsStringSync(list.toString());
    debugDisableShadows = true;
    // ignore: avoid_print
    print('Recorded $frames frames in ${out.path}. Join them with:\n'
        'ffmpeg -y -f concat -safe 0 -i ${out.path}/frames.txt '
        '-vf fps=25,format=yuv420p -c:v libx264 -crf 20 '
        'test/integrated_campaign/recording/integrated_visit_two_villages.mp4');
  });
}
