// Records one walk-through per village of the integrated-visit screens,
// using the sample data of the preview app. Does nothing in a normal test
// run. To record, from the app folder:
//   test/integrated_campaign/record_videos.sh
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/demo/demo_main.dart';

const _frame = Duration(milliseconds: 40);
const _jan = '22 Jan 2027';
const _feb = '5 Feb 2027';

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

/// Drives the preview and writes what is on screen as numbered pictures.
class _Recorder {
  _Recorder(this.tester);

  final WidgetTester tester;
  final rootKey = GlobalKey();
  final caption = ValueNotifier<String>('');
  final finger = ValueNotifier<Offset?>(null);
  late Directory _out;
  late StringBuffer _list;
  int _frames = 0;
  String? _lastFile;

  void begin(String name) {
    _out = Directory('build/integrated_recording/$name');
    if (_out.existsSync()) _out.deleteSync(recursive: true);
    _out.createSync(recursive: true);
    _list = StringBuffer();
    _frames = 0;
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
    // Only the screens' own lists, which carry a key; cards scroll too.
    final list = find.byWidgetPredicate((w) =>
        (w is ListView || w is SingleChildScrollView) &&
        w.key is ValueKey<String>);
    for (var i = 0; i < 8 && finder.evaluate().isEmpty; i++) {
      await tester.drag(list.last, const Offset(0, -220));
      await play(5);
    }
    await tester.ensureVisible(finder);
    await tester.pumpAndSettle();
  }

  Future<void> tap(Finder finder) async {
    await reveal(finder);
    finger.value = tester.getCenter(finder);
    await tester.pump();
    await capture(0.5);
    await tester.tap(finder);
    finger.value = null;
    await play(12);
    await tester.pumpAndSettle();
  }

  Future<void> tapKey(String key) => tap(find.byKey(Key(key)));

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

  Future<void> pickDate(String label) async {
    await tapKey('demo-date');
    await hold(0.8);
    await tap(find.text(label).last);
    await hold(1.2);
  }

  Future<void> openVisit() => tapKey('demo-open');

  Future<void> start(String village) async {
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
                      height: 100,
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
                    child: DemoApp(key: UniqueKey(), village: village),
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
      ),
    );
    await tester.pumpAndSettle();
  }
}

void main() {
  final record = Platform.environment['RECORD_INTEGRATED'] == '1';

  testWidgets('recording: one video per village', (tester) async {
    await tester.runAsync(_loadFonts);
    debugDisableShadows = false;
    tester.view.physicalSize = const Size(420, 960);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    final r = _Recorder(tester);

    Future<void> deliver(String code, String subject) async {
      await r.tapKey('integrated-deliver-$code-$subject');
      await r.hold(1.5);
      await r.tapKey('integrated-confirm');
    }

    Future<void> deliverAll() async {
      await r.tapKey('integrated-deliver-all');
      await r.hold(2.5);
      await r.tapKey('integrated-confirm-all');
    }

    Future<void> toDate(String label) async {
      await r.back();
      await r.back();
      await r.say('Change the date on the phone to $label', 1.5);
      await r.pickDate(label);
      await r.openVisit();
    }

    // ════════ 1. RAMPUR: Polio 22 Dec, SMC 22 Jan, Bed nets 5 Feb ════════
    r.begin('1_rampur');
    r.caption.value = 'Village 1 of 3 · Rampur\n'
        'Rampur has its own project. Its list:\n'
        'Polio, SMC, Bed nets, each with its own dates.';
    await r.start('RAMPUR');
    await r.hold(4.5);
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
    await r.tapKey('integrated-household-HH-NEW-4');
    await r.say(
      'Registered for all three at once.\n'
      'Only Polio has a Deliver button today.\n'
      'SMC and Bed nets show their start date.',
      6.5,
    );
    await deliver('POLIO', 'IND-NEW-4-1');
    await r.say('Polio is marked delivered: green tick.', 4);

    // Next date.
    await toDate(_jan);
    await r.say('22 Jan. SMC has started: it is live now.', 4.5);
    await r.tapKey('integrated-household-HH-NEW-4');
    await r.say(
      'SMC had no button before. Now it has one.\n'
      'Polio from December is still green.',
      5.5,
    );
    await deliver('SMC', 'IND-NEW-4-1');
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
    await deliverAll();
    await r.say('Two deliveries, one visit, both green.', 4);

    // Third date.
    await toDate(_feb);
    await r.say('5 Feb. Bed nets have started: all three are live.', 4.5);
    await r.tapKey('integrated-household-HH-NEW-4');
    await r.say('Bed nets now have a Deliver button: 4 members, 2 nets.', 4);
    await deliver('BEDNET', 'HH-NEW-4');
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
    await r.tapKey('integrated-household-HH-NEW-5');
    await r.say(
      'Registered and delivered in the same visit:\n'
      'Polio, SMC and Bed nets are all due now.',
      5.5,
    );
    await deliverAll();
    await r.say('Registration and three deliveries in one visit.', 4.5);
    await r.back();
    await r.say('Rampur totals for each delivery.', 5);
    r.end();

    // ══════ 2. MADHOPUR: Vitamin A 22 Dec, Polio 22 Jan, Iron 5 Feb ══════
    r.begin('2_madhopur');
    r.caption.value = 'Village 2 of 3 · Madhopur\n'
        'Same campaign, its own project. Its list:\n'
        'Vitamin A, Polio, Iron tablets.';
    await r.start('MADHOPUR');
    await r.hold(4.5);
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

    await r.tapKey('integrated-household-HH-NEW-6');
    await r.say(
      'Rekha is pregnant: Iron tablets, from 5 Feb.\n'
      'Munna: Vitamin A today, Polio from 22 Jan.',
      6,
    );
    await r.reveal(find.byKey(const Key('integrated-line-POLIO-IND-NEW-6-2')));
    await r.say(
      'Chhoti is 3 months old: registered for Polio only.\n'
      'Too young for Vitamin A (from 6 months), so no line.',
      5.5,
    );
    await deliver('VITA', 'IND-NEW-6-1');
    await r.say('Vitamin A is marked delivered: green tick.', 4);

    await toDate(_jan);
    await r.say('22 Jan. Polio has started in Madhopur.', 4.5);
    await r.tapKey('integrated-household-HH-NEW-6');
    await r.say(
      'Polio had no button before. Now both children have one.\n'
      'Vitamin A from December is still green.',
      5.5,
    );
    await deliverAll();
    await r.say('Polio is marked delivered for both.', 4);

    await r.back();
    await r.say('OVERLAP: the Verma family was not visited in December.', 2.5);
    await r.tapKey('integrated-household-HH-VERMA');
    await r.say(
      'Kabir: Vitamin A and Polio are both live today.\n'
      'Anita is not pregnant: no Iron tablets line.',
      6,
    );
    await deliverAll();
    await r.say('Both given in one visit.', 3.5);

    await toDate(_feb);
    await r.say('5 Feb. Iron tablets have started.', 4);
    await r.tapKey('integrated-household-HH-NEW-6');
    await r.say('Rekha now has a Deliver button: 30 tablets.', 4);
    await deliver('IFA', 'IND-NEW-6-0');
    await r.say(
      'Every delivery of this family is green:\n'
      '22 Dec, 22 Jan and 5 Feb.',
      5.5,
    );
    await r.back();
    await r.say('Madhopur totals for each delivery.', 5);
    r.end();

    // ═ 3. DEVGAON: Bed nets 22 Dec–31 Jan, Vitamin A 22 Jan, SMC 5 Feb ═
    r.begin('3_devgaon');
    r.caption.value = 'Village 3 of 3 · Devgaon\n'
        'Its list: Bed nets, Vitamin A, SMC.\n'
        'Here Bed nets end early, on 31 Jan.';
    await r.start('DEVGAON');
    await r.hold(4.5);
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

    await r.tapKey('integrated-household-HH-NEW-7');
    await r.say(
      '7 members, so 4 nets, live today.\n'
      'Bittu is registered for Vitamin A and SMC,\n'
      'which start later.',
      6.5,
    );
    await r.tapKey('integrated-deliver-BEDNET-HH-NEW-7');
    await r.say('Only 3 nets are left: lower the quantity', 2);
    await r.tapKey('integrated-minus-PVAR-NET');
    await r.hold(1);
    await r.type('integrated-comment', 'Only 3 nets left');
    await r.tapKey('integrated-confirm');
    await r.say('Marked delivered with what was really given.', 4);

    await toDate(_jan);
    await r.say(
      '22 Jan. Vitamin A has started.\n'
      'OVERLAP: Bed nets are still live until 31 Jan.',
      5.5,
    );
    await r.tapKey('integrated-household-HH-NEW-7');
    await r.say(
      'Vitamin A had no button before. Now it has one.\n'
      'Bed nets from December are still green.',
      5.5,
    );
    await deliver('VITA', 'IND-NEW-7-1');
    await r.say('Vitamin A is marked delivered. SMC still waits.', 4);
    await r.back();
    await r.say('The Tiwari family was not visited in December.', 2.5);
    await r.tapKey('integrated-household-HH-TIWARI');
    await r.say(
      'Bed nets and Vitamin A are both live today:\n'
      'both in one visit.',
      5,
    );
    await deliverAll();
    await r.say('Both green. SMC starts 5 Feb.', 3.5);

    await toDate(_feb);
    await r.say(
      '5 Feb. SMC has started.\n'
      'OVERLAP: Bed nets closed on 31 Jan,\n'
      'Vitamin A and SMC are live.',
      6.5,
    );
    await r.tapKey('integrated-household-HH-NEW-7');
    await r.say('SMC had no button before. Now it has one.', 4);
    await deliver('SMC', 'IND-NEW-7-1');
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
    await r.tapKey('integrated-household-HH-NEW-8');
    await r.say(
      'Bed nets: closed, no button (end date passed).\n'
      'Vitamin A and SMC are live: both can be given.',
      6.5,
    );
    await deliverAll();
    await r.say(
      'Two delivered. Bed nets stay closed:\n'
      'the dates alone decide.',
      5,
    );
    await r.back();
    await r.say('Devgaon totals for each delivery.', 5);
    await r.back();
    await r.say(
      'Every delivery from the three villages is saved\n'
      'with its type.',
      7,
    );
    r.end();

    debugDisableShadows = true;
  }, skip: !record);
}
