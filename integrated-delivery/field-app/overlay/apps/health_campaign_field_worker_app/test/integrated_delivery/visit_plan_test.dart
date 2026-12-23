import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_delivery/visit_plan.dart';

// Synthetic data only.
Json task(String id, {String state = 'ASSIGNED', String programme = 'P1'}) =>
    {'id': id, 'state': state, 'programme_id': programme, 'product': 'X'};

Json visit(String id, String date, int order, List<Json> tasks) =>
    {'visit_id': id, 'date': date, 'order': order, 'tasks': tasks};

void main() {
  group('pickWorkerDay', () {
    final workers = <Json>[
      {'id': 'w-idle', 'visits_by_day': <String, dynamic>{}},
      {
        'id': 'w-busy',
        'visits_by_day': {'2030-01-03': 2, '2030-01-01': 1},
      },
    ];

    test('no workers gives nothing', () {
      final p = pickWorkerDay([], null, null, '2030-01-01');
      expect(p.me, isNull);
      expect(p.on, isNull);
    });

    test('defaults to the first worker with work and the first day from today',
        () {
      final p = pickWorkerDay(workers, null, null, '2030-01-02');
      expect(p.me!['id'], 'w-busy');
      expect(p.days, ['2030-01-01', '2030-01-03']);
      expect(p.on, '2030-01-03');
    });

    test('keeps the remembered worker and day when they exist', () {
      final p = pickWorkerDay(workers, 'w-busy', '2030-01-01', '2030-01-02');
      expect(p.on, '2030-01-01');
    });

    test('falls back to the first day when every day is past', () {
      expect(pickWorkerDay(workers, null, null, '2031-01-01').on, '2030-01-01');
    });

    test('a remembered worker without work has no day', () {
      final p = pickWorkerDay(workers, 'w-idle', '2030-01-01', '2030-01-01');
      expect(p.me!['id'], 'w-idle');
      expect(p.on, isNull);
    });
  });

  group('visits', () {
    final visits = [
      visit('b', '2030-01-01', 2, [task('t3', programme: 'P2')]),
      visit('a', '2030-01-01', 1, [task('t1', state: 'DONE'), task('t2')]),
      visit('c', '2030-01-02', 1, [task('t4')]),
    ];

    test('visitsOn keeps one day in visiting order', () {
      expect(visitsOn(visits, '2030-01-01').map((v) => v['visit_id']),
          ['a', 'b']);
    });

    test('visitProgress counts tasks, programmes and finds the next visit', () {
      final p = visitProgress(visitsOn(visits, '2030-01-01'));
      expect([p.total, p.done, p.programmes], [3, 1, 2]);
      expect(p.next!['visit_id'], 'a');
    });

    test('applyPending shows a waiting result without touching done tasks', () {
      final shown = applyPending(visits, const [
        PendingOutcome(
            taskId: 't2', status: 'BENEFICIARY_ABSENT', date: '2030-01-01'),
        PendingOutcome(taskId: 't1', status: 'DELIVERED', date: '2030-01-01'),
      ]);
      final a = tasksOf(shown.firstWhere((v) => v['visit_id'] == 'a'));
      expect(a[0]['waiting'], isNull);
      expect(a[1]['state'], 'DONE');
      expect(a[1]['hcm_status'], 'BENEFICIARY_ABSENT');
      expect(a[1]['waiting'], true);
      expect(tasksOf(visits[1])[1]['state'], 'ASSIGNED',
          reason: 'the saved plan is not changed');
    });
  });

  group('waiting results', () {
    const one = PendingOutcome(taskId: 't1', status: 'DELIVERED', date: 'd');

    test('a task is queued once', () {
      final q = enqueue(enqueue([], one), one);
      expect(q.length, 1);
    });

    test('survive a round trip through JSON', () {
      final back = PendingOutcome.fromJson(one.toJson());
      expect([back.taskId, back.status, back.date], ['t1', 'DELIVERED', 'd']);
    });

    test('classifySend', () {
      expect(classifySend(200), SendResult.sent);
      expect(classifySend(409), SendResult.alreadyRecorded);
      expect(classifySend(404), SendResult.refused);
      expect(classifySend(400), SendResult.refused);
      expect(classifySend(401), SendResult.retryLater);
      expect(classifySend(503), SendResult.retryLater);
      expect(classifySend(null), SendResult.retryLater);
    });
  });

  group('text and settings', () {
    test('delivered codes', () {
      expect(deliveredStatus(householdLevel: true), 'DELIVERED');
      expect(deliveredStatus(householdLevel: false), 'ADMINISTRATION_SUCCESS');
      expect(isDelivered('ADMINISTRATION_SUCCESS'), true);
      expect(isDelivered('BENEFICIARY_ABSENT'), false);
    });

    test('small helpers', () {
      expect(plural(1, 'visit'), '1 visit');
      expect(plural(2, 'visit'), '2 visits');
      expect(words('CLOSED_HOUSEHOLD'), 'Closed household');
      expect(shortId('0123456789'), '01234567');
      expect(isoDay(DateTime(2030, 1, 5)), '2030-01-05');
    });

    test('serviceAddress accepts only http(s) addresses', () {
      expect(serviceAddress('https://idel.example.test/'),
          'https://idel.example.test');
      expect(serviceAddress(null), isNull);
      expect(serviceAddress(''), isNull);
      expect(serviceAddress('idel.example.test'), isNull);
      expect(serviceAddress('ftp://idel.example.test'), isNull);
    });
  });
}
