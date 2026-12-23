import 'package:flutter/material.dart';

import '../integrated_config.dart';
import '../integrated_service.dart';
import '../integrated_strings.dart';
import '../visit_planner.dart';
import 'integrated_format.dart';
import 'integrated_visit_page.dart';

/// The village screen: which interventions run here and how, how far the
/// village has got, and the families to visit.
class IntegratedVillagePage extends StatefulWidget {
  const IntegratedVillagePage({
    super.key,
    required this.service,
    this.strings = const IntegratedStrings(),
    this.settingsSavedAt,
    this.onRegisterNew,
  });

  final IntegratedVisitService service;
  final IntegratedStrings strings;

  /// When the settings were downloaded, shown so a supervisor can tell a
  /// stale device at a glance.
  final int? settingsSavedAt;

  /// Opens the app's registration form. The list is reloaded on return.
  final Future<void> Function(BuildContext context)? onRegisterNew;

  @override
  State<IntegratedVillagePage> createState() => _IntegratedVillagePageState();
}

class _IntegratedVillagePageState extends State<IntegratedVillagePage> {
  List<HouseholdVisit>? _visits;
  Object? _error;
  String _query = '';
  bool _dueOnly = false;

  IntegratedStrings get t => widget.strings;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final visits = await widget.service.loadVillage();
      if (!mounted) return;
      setState(() {
        _visits = visits;
        _error = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = error);
    }
  }

  Future<void> _openVisit(HouseholdVisit visit) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => IntegratedVisitPage(
          service: widget.service,
          householdId: visit.householdId,
          strings: t,
        ),
      ),
    );
    await _load();
  }

  Future<void> _registerNew() async {
    await widget.onRegisterNew?.call(context);
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final service = widget.service;
    final village =
        service.context.boundaryName ?? service.context.boundaryCode;
    final visits = _visits;

    return Scaffold(
      appBar: AppBar(
        title: Text('${t('INTEGRATED_VISIT_TITLE')} · $village'),
      ),
      floatingActionButton: widget.onRegisterNew == null
          ? null
          : FloatingActionButton.extended(
              key: const Key('integrated-register-new'),
              onPressed: _registerNew,
              icon: const Icon(Icons.person_add_alt_1),
              label: Text(t('INTEGRATED_REGISTER_NEW')),
            ),
      body: _error != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text('$_error', textAlign: TextAlign.center),
              ),
            )
          : visits == null
              ? const Center(child: CircularProgressIndicator())
              : RefreshIndicator(
                  onRefresh: _load,
                  child: _content(context, visits),
                ),
    );
  }

  Widget _content(BuildContext context, List<HouseholdVisit> visits) {
    final theme = Theme.of(context);
    final service = widget.service;
    final summary = service.summarise(visits);
    final dueCount = visits.where((v) => v.hasDue).length;
    final shown = IntegratedVisitService.filterByName(visits, _query)
        .where((v) => !_dueOnly || v.hasDue)
        .toList();
    final savedAt = widget.settingsSavedAt;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
      children: [
        Card(
          margin: EdgeInsets.zero,
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  t('INTEGRATED_TODAY_IN_VILLAGE'),
                  style: theme.textTheme.titleMedium,
                ),
                const SizedBox(height: 8),
                if (summary.tallies.isEmpty)
                  Text(t('INTEGRATED_NOTHING_ACTIVE'))
                else
                  for (final tally in summary.tallies)
                    _InterventionRow(
                      tally: tally,
                      strings: t,
                      now: service.now.millisecondsSinceEpoch,
                    ),
                if (summary.combinedDeliverable > 0) ...[
                  const SizedBox(height: 8),
                  LinearProgressIndicator(
                    value: summary.combinedCoverage,
                    minHeight: 6,
                  ),
                  const SizedBox(height: 4),
                  Text(
                    t('INTEGRATED_COVERAGE', {
                      'done': summary.combinedDelivered,
                      'total': summary.combinedDeliverable,
                    }),
                    key: const Key('integrated-coverage'),
                    style: theme.textTheme.bodySmall,
                  ),
                ],
                if (savedAt != null && savedAt > 0) ...[
                  const SizedBox(height: 8),
                  Text(
                    t('INTEGRATED_SETTINGS_FROM', {'date': formatDay(savedAt)}),
                    style: theme.textTheme.bodySmall
                        ?.copyWith(color: theme.hintColor),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        TextField(
          key: const Key('integrated-search'),
          decoration: InputDecoration(
            prefixIcon: const Icon(Icons.search),
            hintText: t('INTEGRATED_SEARCH'),
            border: const OutlineInputBorder(),
            isDense: true,
          ),
          onChanged: (value) => setState(() => _query = value),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          children: [
            ChoiceChip(
              key: const Key('integrated-filter-all'),
              label: Text(t('INTEGRATED_FILTER_ALL', {'n': visits.length})),
              selected: !_dueOnly,
              onSelected: (_) => setState(() => _dueOnly = false),
            ),
            ChoiceChip(
              key: const Key('integrated-filter-due'),
              label: Text(t('INTEGRATED_FILTER_DUE', {'n': dueCount})),
              selected: _dueOnly,
              onSelected: (_) => setState(() => _dueOnly = true),
            ),
          ],
        ),
        const SizedBox(height: 8),
        if (visits.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 32),
            child: Text(
              t('INTEGRATED_NO_HOUSEHOLDS'),
              textAlign: TextAlign.center,
            ),
          )
        else if (shown.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 32),
            child: Text(t('INTEGRATED_NO_MATCH'), textAlign: TextAlign.center),
          )
        else
          for (final visit in shown)
            _HouseholdTile(
              key: Key('integrated-household-${visit.householdId}'),
              visit: visit,
              strings: t,
              onTap: () => _openVisit(visit),
            ),
      ],
    );
  }
}

class _InterventionRow extends StatelessWidget {
  const _InterventionRow({
    required this.tally,
    required this.strings,
    required this.now,
  });

  final InterventionTally tally;
  final IntegratedStrings strings;
  final int now;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final phase = tally.intervention.phaseAt(now);
    final open = phase == InterventionPhase.live;
    final closed = phase == InterventionPhase.closed;

    return Padding(
      key: Key('integrated-intervention-${tally.intervention.code}'),
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            open
                ? Icons.check_circle
                : closed
                    ? Icons.lock_outline
                    : Icons.schedule,
            size: 20,
            color: open
                ? Colors.green.shade700
                : closed
                    ? Colors.grey.shade700
                    : Colors.orange.shade800,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  tally.intervention.name,
                  style: theme.textTheme.titleSmall,
                ),
                Text(describeWindow(strings, tally.intervention, now)),
                Text(
                  closed
                      ? strings('INTEGRATED_TALLY_CLOSED', {
                          'delivered': tally.delivered,
                          'missed': tally.missed,
                        })
                      : strings('INTEGRATED_TALLY', {
                          'delivered': tally.delivered,
                          'due': tally.due,
                          'waiting': tally.waiting,
                        }),
                  style: theme.textTheme.bodySmall,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _HouseholdTile extends StatelessWidget {
  const _HouseholdTile({
    super.key,
    required this.visit,
    required this.strings,
    required this.onTap,
  });

  final HouseholdVisit visit;
  final IntegratedStrings strings;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final due = visit.countOf(VisitLineStatus.due);
    final waiting = visit.countOf(VisitLineStatus.registeredOnly);
    final done = visit.countOf(VisitLineStatus.done);
    final needsInfo = visit.countOf(VisitLineStatus.needsInfo);
    final missed = visit.countOf(VisitLineStatus.closed);

    return Card(
      margin: const EdgeInsets.symmetric(vertical: 4),
      child: ListTile(
        onTap: onTap,
        title: Text(visit.title),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(strings('INTEGRATED_MEMBERS',
                {'n': visit.planned.effectiveMemberCount})),
            const SizedBox(height: 4),
            Wrap(
              spacing: 6,
              runSpacing: 4,
              children: [
                if (visit.unenrolledSubjectIds.isNotEmpty)
                  _Pill(
                    strings('INTEGRATED_CHIP_NOT_ENROLLED'),
                    Colors.red.shade700,
                  ),
                if (due > 0)
                  _Pill(
                    strings('INTEGRATED_CHIP_DUE', {'n': due}),
                    Colors.blue.shade800,
                  ),
                if (waiting > 0)
                  _Pill(
                    strings('INTEGRATED_CHIP_WAITING', {'n': waiting}),
                    Colors.orange.shade900,
                  ),
                if (done > 0)
                  _Pill(
                    strings('INTEGRATED_CHIP_DONE', {'n': done}),
                    Colors.green.shade800,
                  ),
                if (missed > 0)
                  _Pill(
                    strings('INTEGRATED_CHIP_MISSED', {'n': missed}),
                    Colors.grey.shade700,
                  ),
                if (needsInfo > 0)
                  _Pill(
                    strings('INTEGRATED_CHIP_NEEDS_INFO', {'n': needsInfo}),
                    Colors.red.shade700,
                  ),
              ],
            ),
          ],
        ),
        trailing: const Icon(Icons.chevron_right),
      ),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill(this.text, this.color);

  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: color.withOpacity(0.1),
        border: Border.all(color: color),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Text(text, style: TextStyle(color: color, fontSize: 12)),
    );
  }
}
