/// Visit plan logic for the "My visits" screen. Plain Dart with no Flutter or
/// network imports, so it can be tested on its own.
library;

typedef Json = Map<String, dynamic>;

/// Results a worker can record when a delivery did not happen, with the text
/// shown for each. The codes are HCM's task statuses.
const notDeliveredReasons = <String, String>{
  'BENEFICIARY_ABSENT': 'Not at home',
  'BENEFICIARY_REFUSED': 'Refused',
  'CLOSED_HOUSEHOLD': 'House closed',
  'INELIGIBLE': 'Not eligible',
  'BENEFICIARY_REFERRED': 'Referred to facility',
  'ADMINISTRATION_FAILED': 'Could not be given',
};

bool isDelivered(String? status) =>
    status == 'DELIVERED' || status == 'ADMINISTRATION_SUCCESS';

/// The status that means "delivered": household-level programmes and
/// person-level programmes use different codes in HCM.
String deliveredStatus({required bool householdLevel}) =>
    householdLevel ? 'DELIVERED' : 'ADMINISTRATION_SUCCESS';

String shortId(String id) => id.length > 8 ? id.substring(0, 8) : id;

String plural(int n, String word) => '$n $word${n == 1 ? '' : 's'}';

String isoDay(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// "BENEFICIARY_ABSENT" -> "Beneficiary absent".
String words(String code) {
  final text = code.replaceAll('_', ' ').toLowerCase();
  return text.isEmpty ? text : text[0].toUpperCase() + text.substring(1);
}

class WorkerDay {
  const WorkerDay({this.me, this.days = const [], this.on});

  final Json? me;
  final List<String> days;
  final String? on;
}

Map<String, dynamic> _visitsByDay(Json worker) =>
    Map<String, dynamic>.from(worker['visits_by_day'] as Map? ?? const {});

/// Which worker and day to show: the remembered ones when they still exist,
/// otherwise the first worker with work and the first day from today on.
WorkerDay pickWorkerDay(
  List<Json> workers,
  String? worker,
  String? day,
  String today,
) {
  if (workers.isEmpty) return const WorkerDay();
  final withWork = workers.where((w) => _visitsByDay(w).isNotEmpty);
  final me = workers.where((w) => w['id'] == worker).firstOrNull ??
      withWork.firstOrNull ??
      workers.first;
  final days = _visitsByDay(me).keys.toList()..sort();
  final on = days.contains(day)
      ? day
      : days.where((d) => d.compareTo(today) >= 0).firstOrNull ??
          days.firstOrNull;
  return WorkerDay(me: me, days: days, on: on);
}

List<Json> tasksOf(Json visit) => (visit['tasks'] as List? ?? const [])
    .map((t) => Map<String, dynamic>.from(t as Map))
    .toList();

bool visitFinished(Json visit) =>
    tasksOf(visit).every((t) => t['state'] == 'DONE');

class VisitProgress {
  const VisitProgress(this.total, this.done, this.next, this.programmes);

  final int total;
  final int done;

  /// The first visit that still has a task without a result.
  final Json? next;
  final int programmes;
}

VisitProgress visitProgress(List<Json> visits) {
  final all = visits.expand(tasksOf).toList();
  return VisitProgress(
    all.length,
    all.where((t) => t['state'] == 'DONE').length,
    visits.where((v) => !visitFinished(v)).firstOrNull,
    all.map((t) => t['programme_id']).toSet().length,
  );
}

/// A result recorded on the phone that the service has not confirmed yet.
class PendingOutcome {
  const PendingOutcome({
    required this.taskId,
    required this.status,
    required this.date,
  });

  factory PendingOutcome.fromJson(Json j) => PendingOutcome(
        taskId: j['task_id'] as String,
        status: j['status'] as String,
        date: j['date'] as String,
      );

  final String taskId;
  final String status;
  final String date;

  Json toJson() => {'task_id': taskId, 'status': status, 'date': date};
}

/// Adds a result to the queue. A task holds one result: a second one for the
/// same task is ignored, as the service would refuse it.
List<PendingOutcome> enqueue(List<PendingOutcome> queue, PendingOutcome o) =>
    queue.any((q) => q.taskId == o.taskId) ? queue : [...queue, o];

/// The saved visits with waiting results laid over them, so the list shows
/// what the worker recorded before the service has confirmed it. A task the
/// service already reports as done is left as the service has it.
List<Json> applyPending(List<Json> visits, List<PendingOutcome> queue) {
  if (queue.isEmpty) return visits;
  final byTask = {for (final q in queue) q.taskId: q};
  return visits.map((v) {
    final tasks = tasksOf(v).map((t) {
      final waiting = byTask[t['id']];
      if (waiting == null || t['state'] == 'DONE') return t;
      return {
        ...t,
        'state': 'DONE',
        'hcm_status': waiting.status,
        'waiting': true,
      };
    }).toList();
    return {...v, 'tasks': tasks};
  }).toList();
}

/// What to do with a waiting result after the service answered.
enum SendResult { sent, alreadyRecorded, refused, retryLater }

/// 409 means the task already holds a result (for example this same one,
/// sent before the answer was lost), so the queued copy can go. 404 and 400
/// will never succeed, so they are dropped and reported. Anything else is
/// kept for the next attempt.
SendResult classifySend(int? httpStatus) {
  if (httpStatus == null) return SendResult.retryLater;
  if (httpStatus >= 200 && httpStatus < 300) return SendResult.sent;
  if (httpStatus == 409) return SendResult.alreadyRecorded;
  if (httpStatus == 400 || httpStatus == 404 || httpStatus == 422) {
    return SendResult.refused;
  }
  return SendResult.retryLater;
}

/// The visits of one day, in visiting order.
List<Json> visitsOn(List<Json> visits, String? day) {
  final list = visits.where((v) => day == null || v['date'] == day).toList()
    ..sort((a, b) {
      final byDate = (a['date'] as String).compareTo(b['date'] as String);
      return byDate != 0
          ? byDate
          : (a['order'] as num).compareTo(b['order'] as num);
    });
  return list;
}

/// Service address from configuration, without a trailing slash. Null when it
/// is not set or is not an http(s) address: the screen is then not offered.
String? serviceAddress(String? configured) {
  final value = configured?.trim() ?? '';
  final uri = Uri.tryParse(value);
  if (uri == null || !uri.hasAuthority) return null;
  if (uri.scheme != 'https' && uri.scheme != 'http') return null;
  return value.replaceAll(RegExp(r'/+$'), '');
}
