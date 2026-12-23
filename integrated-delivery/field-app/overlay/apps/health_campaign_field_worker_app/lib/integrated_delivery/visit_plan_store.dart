import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../data/local_store/secure_store/secure_store.dart';
import 'visit_plan.dart';

/// The copy of the visit plan kept on the phone, the worker's choices and the
/// results still waiting to be sent.
///
/// The plan and the choices are kept in the app's encrypted store, which the
/// app empties at sign-out and reset, so they do not outlive the session. The
/// plan holds what the list shows: household ids, grid cells and member
/// counts; no coordinates.
///
/// Waiting results are kept apart, in ordinary preferences, so that signing
/// out does not lose work that has not reached the service. They hold a task
/// id, a status and a date only.
class VisitPlanStore {
  static const _planKey = 'idel_visit_plan';
  static const _queueKey = 'idel_pending_outcomes';
  static const _workerKey = 'idel_worker';
  static const _dayKey = 'idel_day';

  final _secure = LocalSecureStore.instance.storage;

  /// `{fetched_at, worker_id, programmes, workers, visits}` or null.
  Future<Json?> readPlan() async {
    final raw = await _secure.read(key: _planKey);
    if (raw == null) return null;
    try {
      return Map<String, dynamic>.from(json.decode(raw) as Map);
    } catch (_) {
      return null;
    }
  }

  Future<void> writePlan(Json plan) =>
      _secure.write(key: _planKey, value: json.encode(plan));

  Future<String?> get worker => _secure.read(key: _workerKey);
  Future<String?> get day => _secure.read(key: _dayKey);

  Future<void> setWorker(String? id) => id == null
      ? _secure.delete(key: _workerKey)
      : _secure.write(key: _workerKey, value: id);

  Future<void> setDay(String? day) => day == null
      ? _secure.delete(key: _dayKey)
      : _secure.write(key: _dayKey, value: day);

  Future<List<PendingOutcome>> readQueue() async {
    final raw = (await SharedPreferences.getInstance()).getString(_queueKey);
    if (raw == null) return [];
    try {
      return (json.decode(raw) as List)
          .map((e) => PendingOutcome.fromJson(Map<String, dynamic>.from(e)))
          .toList();
    } catch (_) {
      return [];
    }
  }

  Future<void> writeQueue(List<PendingOutcome> queue) async =>
      (await SharedPreferences.getInstance()).setString(
        _queueKey,
        json.encode(queue.map((q) => q.toJson()).toList()),
      );
}
