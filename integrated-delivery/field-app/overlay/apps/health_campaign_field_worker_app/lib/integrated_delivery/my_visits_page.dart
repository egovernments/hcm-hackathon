import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';

import 'visit_plan.dart';
import 'visit_plan_api.dart';
import 'visit_plan_store.dart';

/// One list of the worker's planned visits across every programme, from the
/// integrated-delivery service. The plan is kept on the phone, so the list
/// opens without a connection; results recorded without one wait on the phone
/// and are sent when the service can be reached again.
class MyVisitsPage extends StatefulWidget {
  const MyVisitsPage({super.key, this.api, this.store});

  final VisitPlanApi? api;
  final VisitPlanStore? store;

  @override
  State<MyVisitsPage> createState() => _MyVisitsPageState();
}

class _MyVisitsPageState extends State<MyVisitsPage> {
  late final VisitPlanApi _api = widget.api ?? VisitPlanApi();
  late final VisitPlanStore _store = widget.store ?? VisitPlanStore();

  Json? _plan;
  List<PendingOutcome> _queue = [];
  String? _worker;
  String? _day;
  bool _busy = true;
  String? _notice;

  @override
  void initState() {
    super.initState();
    _start();
  }

  Future<void> _start() async {
    _plan = await _store.readPlan();
    _queue = await _store.readQueue();
    _worker = await _store.worker;
    _day = await _store.day;
    if (mounted) setState(() {});
    await _refresh();
  }

  Future<bool> _online() async {
    final result = await Connectivity().checkConnectivity();
    return !result.contains(ConnectivityResult.none);
  }

  /// Sends what is waiting, then loads the plan again. Without a connection
  /// the saved copy stays on screen.
  Future<void> _refresh() async {
    if (mounted) setState(() => _busy = true);
    String? notice;
    try {
      if (!await _online()) {
        notice = _plan == null
            ? 'No connection, and no plan is saved on this phone yet.'
            : null;
      } else {
        final dropped = await _sendWaiting();
        final programmes = await _api.programmes();
        final workers = await _api.workers();
        final pick =
            pickWorkerDay(workers, _worker, _day, isoDay(DateTime.now()));
        final id = pick.me?['id'] as String?;
        final visits = id == null ? <Json>[] : await _api.visits(id);
        _plan = {
          'fetched_at': DateTime.now().toIso8601String(),
          'worker_id': id,
          'programmes': programmes,
          'workers': workers,
          'visits': visits,
        };
        await _store.writePlan(_plan!);
        if (dropped > 0) {
          notice =
              '${plural(dropped, 'result')} could not be recorded: the plan changed. Check the list.';
        }
      }
    } on VisitPlanError catch (e) {
      notice = e.message;
    } catch (_) {
      notice = _plan == null
          ? 'Cannot reach the service. Try again when you have a connection.'
          : 'Cannot reach the service. Showing the plan saved on this phone.';
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _notice = notice;
      });
    }
  }

  /// Returns how many waiting results the service refused for good.
  Future<int> _sendWaiting() async {
    var dropped = 0;
    for (final o in List<PendingOutcome>.from(_queue)) {
      final result = classifySend(await _api.sendOutcome(o));
      if (result == SendResult.retryLater) break;
      if (result == SendResult.refused) dropped++;
      _queue = _queue.where((q) => q.taskId != o.taskId).toList();
      await _store.writeQueue(_queue);
    }
    return dropped;
  }

  Future<void> _record(Json task, String status, String day) async {
    final before = _queue.length;
    _queue = enqueue(
      _queue,
      PendingOutcome(taskId: task['id'] as String, status: status, date: day),
    );
    if (_queue.length == before) return;
    await _store.writeQueue(_queue);
    if (mounted) setState(() {});
    await _refresh();
    if (!mounted) return;
    final waiting = _queue.any((q) => q.taskId == task['id']);
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(waiting
          ? 'Saved on this phone. It will be sent when there is a connection.'
          : 'Recorded: ${task['product']} × ${task['quantity']}.'),
    ));
  }

  List<Json> _maps(String key) => ((_plan?[key] as List?) ?? const [])
      .map((e) => Map<String, dynamic>.from(e as Map))
      .toList();

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final workers = _maps('workers');
    final programmes = {for (final p in _maps('programmes')) p['id']: p};
    final pick = pickWorkerDay(workers, _worker, _day, isoDay(DateTime.now()));
    final me = pick.me;
    final savedFor = _plan?['worker_id'];
    final all = me != null && me['id'] == savedFor ? _maps('visits') : <Json>[];
    final list = applyPending(visitsOn(all, pick.on), _queue);
    final progress = visitProgress(list);
    final fetched = DateTime.tryParse('${_plan?['fetched_at']}');

    return Scaffold(
      appBar: AppBar(
        title: const Text('My visits'),
        actions: [
          IconButton(
            tooltip: 'Send results and load the plan again',
            onPressed: _busy ? null : _refresh,
            icon: const Icon(Icons.sync),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: ListView(
          padding: const EdgeInsets.all(12),
          children: [
            if (_busy) const LinearProgressIndicator(),
            if (_notice != null)
              _Banner(text: _notice!, color: theme.colorScheme.error),
            if (_queue.isNotEmpty)
              _Banner(
                text:
                    '${plural(_queue.length, 'result')} waiting to be sent. They are kept on this phone.',
                color: Colors.orange.shade800,
              ),
            if (me != null) ...[
              DropdownButtonFormField<String>(
                value: me['id'] as String,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Worker'),
                items: [
                  for (final w in workers)
                    DropdownMenuItem(
                      value: w['id'] as String,
                      child: Text(
                        '${shortId(w['id'] as String)} · ${words('${w['role']}')}',
                      ),
                    ),
                ],
                onChanged: (v) async {
                  await _store.setWorker(v);
                  await _store.setDay(null);
                  setState(() {
                    _worker = v;
                    _day = null;
                  });
                  await _refresh();
                },
              ),
              if (pick.days.isNotEmpty)
                DropdownButtonFormField<String>(
                  value: pick.on,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Day'),
                  items: [
                    for (final d in pick.days)
                      DropdownMenuItem(
                        value: d,
                        child: Text(
                          '$d · ${plural((me['visits_by_day'] as Map)[d] as int, 'visit')}',
                        ),
                      ),
                  ],
                  onChanged: (v) async {
                    await _store.setDay(v);
                    setState(() => _day = v);
                  },
                ),
              const SizedBox(height: 12),
            ],
            if (list.isNotEmpty)
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${progress.done} of ${plural(progress.total, 'task')} recorded · ${plural(list.length, 'visit')}'
                        '${progress.programmes > 1 ? ' · ${progress.programmes} programmes in one list' : ''}',
                        style: theme.textTheme.titleSmall,
                      ),
                      const SizedBox(height: 8),
                      LinearProgressIndicator(
                        value: progress.total == 0
                            ? 0
                            : progress.done / progress.total,
                      ),
                      if (fetched != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Text(
                            'Plan saved on this phone at ${TimeOfDay.fromDateTime(fetched).format(context)}, ${isoDay(fetched)}.',
                            style: theme.textTheme.bodySmall,
                          ),
                        ),
                    ],
                  ),
                ),
              )
            else if (!_busy && _plan != null)
              const Padding(
                padding: EdgeInsets.all(24),
                child: Text(
                  'No visits planned for this worker. Visits appear here once programmes post delivery requests.',
                  textAlign: TextAlign.center,
                ),
              ),
            for (final v in list)
              _VisitCard(
                visit: v,
                isNext: identical(v, progress.next),
                programmes: programmes,
                onRecord: (task, status) =>
                    _record(task, status, v['date'] as String),
              ),
          ],
        ),
      ),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({required this.text, required this.color});

  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        width: double.infinity,
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          border: Border.all(color: color),
          borderRadius: BorderRadius.circular(4),
        ),
        child: Text(text, style: TextStyle(color: color)),
      );
}

class _VisitCard extends StatelessWidget {
  const _VisitCard({
    required this.visit,
    required this.isNext,
    required this.programmes,
    required this.onRecord,
  });

  final Json visit;
  final bool isNext;
  final Map<dynamic, Json> programmes;
  final Future<void> Function(Json task, String status) onRecord;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final finished = visitFinished(visit);
    final pickUps = (visit['pick_up'] as List? ?? const [])
        .map((p) => Map<String, dynamic>.from(p as Map))
        .toList();
    return Card(
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(8),
        side: isNext
            ? BorderSide(color: theme.colorScheme.primary, width: 2)
            : BorderSide.none,
      ),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                CircleAvatar(radius: 14, child: Text('${visit['order']}')),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Household ${shortId('${visit['household_id']}')}',
                    style: theme.textTheme.titleMedium,
                  ),
                ),
                if (isNext) const Chip(label: Text('Next')),
                if (finished) const Chip(label: Text('Finished')),
              ],
            ),
            Text(
              '${plural(visit['member_count'] as int? ?? 0, 'member')} · grid cell ${visit['cell']}',
              style: theme.textTheme.bodySmall,
            ),
            if (pickUps.isNotEmpty && !finished)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  'Collect first: ${pickUps.map((p) => '${p['product']} × ${p['quantity']} at ${p['facility_name']}').join('; ')}',
                ),
              ),
            for (final t in tasksOf(visit))
              _TaskRow(
                task: t,
                programme: programmes[t['programme_id']],
                onRecord: (status) => onRecord(t, status),
              ),
          ],
        ),
      ),
    );
  }
}

class _TaskRow extends StatefulWidget {
  const _TaskRow({
    required this.task,
    required this.programme,
    required this.onRecord,
  });

  final Json task;
  final Json? programme;
  final Future<void> Function(String status) onRecord;

  @override
  State<_TaskRow> createState() => _TaskRowState();
}

class _TaskRowState extends State<_TaskRow> {
  bool _saving = false;

  Future<void> _send(String status) async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      await widget.onRecord(status);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = widget.task;
    final theme = Theme.of(context);
    final status = t['hcm_status'] as String?;
    final householdLevel = widget.programme?['beneficiary_type'] == 'HOUSEHOLD';
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${widget.programme?['name'] ?? t['programme_id']}',
            style: theme.textTheme.labelMedium,
          ),
          Text(
            '${t['product']} × ${t['quantity']}',
            style: theme.textTheme.bodyLarge,
          ),
          Text(
            t['member_id'] != null
                ? 'For one person in the household'
                : 'For the household',
            style: theme.textTheme.bodySmall,
          ),
          const SizedBox(height: 4),
          if (t['state'] == 'DONE')
            Wrap(
              spacing: 6,
              children: [
                Chip(
                  label: Text(isDelivered(status)
                      ? '✓ Delivered'
                      : 'Not delivered: ${notDeliveredReasons[status] ?? words(status ?? '')}'),
                ),
                if (t['waiting'] == true)
                  const Chip(label: Text('Waiting to send')),
                if (t['hcm_stored'] == true)
                  const Chip(label: Text('Saved in HCM')),
                if (t['hcm_stored'] == false)
                  const Chip(label: Text('Not saved in HCM')),
              ],
            )
          else
            Row(
              children: [
                FilledButton(
                  onPressed: _saving
                      ? null
                      : () => _send(
                          deliveredStatus(householdLevel: householdLevel)),
                  child: Text(_saving ? 'Saving…' : 'Delivered'),
                ),
                const SizedBox(width: 8),
                PopupMenuButton<String>(
                  enabled: !_saving,
                  tooltip: 'Reason ${t['product']} was not delivered',
                  onSelected: _send,
                  itemBuilder: (_) => [
                    for (final e in notDeliveredReasons.entries)
                      PopupMenuItem(value: e.key, child: Text(e.value)),
                  ],
                  child: const Padding(
                    padding: EdgeInsets.all(10),
                    child: Text('Not delivered…'),
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }
}
