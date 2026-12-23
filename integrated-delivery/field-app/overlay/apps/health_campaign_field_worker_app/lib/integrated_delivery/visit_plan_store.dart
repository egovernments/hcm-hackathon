import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import 'visit_plan.dart';

/// The copy of the visit plan kept on the phone, the worker's choices and the
/// results still waiting to be sent. It holds what the list shows: household
/// ids, grid cells and member counts. No coordinates are kept.
class VisitPlanStore {
  static const _planKey = 'idel_visit_plan';
  static const _queueKey = 'idel_pending_outcomes';
  static const _workerKey = 'idel_worker';
  static const _dayKey = 'idel_day';

  Future<SharedPreferences> get _prefs => SharedPreferences.getInstance();

  /// `{fetched_at, worker_id, programmes, workers, visits}` or null.
  Future<Json?> readPlan() async {
    final raw = (await _prefs).getString(_planKey);
    if (raw == null) return null;
    try {
      return Map<String, dynamic>.from(json.decode(raw) as Map);
    } catch (_) {
      return null;
    }
  }

  Future<void> writePlan(Json plan) async =>
      (await _prefs).setString(_planKey, json.encode(plan));

  Future<List<PendingOutcome>> readQueue() async {
    final raw = (await _prefs).getString(_queueKey);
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
      (await _prefs).setString(
        _queueKey,
        json.encode(queue.map((q) => q.toJson()).toList()),
      );

  Future<String?> get worker async => (await _prefs).getString(_workerKey);
  Future<String?> get day async => (await _prefs).getString(_dayKey);

  Future<void> setWorker(String? id) async => id == null
      ? (await _prefs).remove(_workerKey)
      : (await _prefs).setString(_workerKey, id);

  Future<void> setDay(String? day) async => day == null
      ? (await _prefs).remove(_dayKey)
      : (await _prefs).setString(_dayKey, day);
}
