import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:digit_ui_components/widgets/molecules/digit_card.dart';
import 'package:flutter/material.dart';

import '../integrated_config.dart';
import '../integrated_service.dart';
import '../integrated_strings.dart';
import '../visit_planner.dart';
import 'integrated_format.dart';
import 'integrated_visit_page.dart';
import 'integrated_widgets.dart';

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

    final theme = Theme.of(context);

    return Scaffold(
      backgroundColor: theme.colorTheme.generic.background,
      bottomNavigationBar: widget.onRegisterNew == null
          ? null
          : SafeArea(
              child: DigitCard(
                margin: const EdgeInsets.only(top: spacer2),
                children: [
                  DigitButton(
                    key: const Key('integrated-register-new'),
                    label: t('INTEGRATED_REGISTER_NEW'),
                    onPressed: _registerNew,
                    type: DigitButtonType.primary,
                    size: DigitButtonSize.large,
                    mainAxisSize: MainAxisSize.max,
                    capitalizeLetters: false,
                  ),
                ],
              ),
            ),
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            IntegratedBackHeader(label: t('INTEGRATED_BACK')),
            Expanded(
              child: _error != null
                  ? Center(
                      child: Padding(
                        padding: const EdgeInsets.all(spacer6),
                        child: Text('$_error', textAlign: TextAlign.center),
                      ),
                    )
                  : visits == null
                      ? const Center(child: CircularProgressIndicator())
                      : RefreshIndicator(
                          onRefresh: _load,
                          child: _content(context, visits, village),
                        ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _content(
    BuildContext context,
    List<HouseholdVisit> visits,
    String village,
  ) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final service = widget.service;
    final summary = service.summarise(visits);
    final dueCount = visits.where((v) => v.hasDue).length;
    final shown = IntegratedVisitService.filterByName(visits, _query)
        .where((v) => !_dueOnly || v.hasDue)
        .toList();
    final savedAt = widget.settingsSavedAt;

    return ListView(
      key: const Key('integrated-village-list'),
      padding: const EdgeInsets.fromLTRB(spacer2, 0, spacer2, spacer4),
      children: [
        DigitCard(
          spacing: spacer2,
          children: [
            Text(
              '${t('INTEGRATED_VISIT_TITLE')} · $village',
              style: textTheme.headingXl
                  .copyWith(color: theme.colorTheme.primary.primary2),
            ),
            Text(
              t('INTEGRATED_TODAY_IN_VILLAGE'),
              style: textTheme.headingS
                  .copyWith(color: theme.colorTheme.text.secondary),
            ),
            if (summary.tallies.isEmpty)
              Text(t('INTEGRATED_NOTHING_ACTIVE'), style: textTheme.bodyS)
            else
              for (final tally in summary.tallies)
                _InterventionRow(
                  tally: tally,
                  strings: t,
                  now: service.now.millisecondsSinceEpoch,
                ),
            if (summary.combinedDeliverable > 0)
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  LinearProgressIndicator(
                    value: summary.combinedCoverage,
                    minHeight: spacer2,
                    color: theme.colorTheme.alert.success,
                    backgroundColor: theme.colorTheme.generic.background,
                    borderRadius: BorderRadius.circular(spacer1),
                  ),
                  const SizedBox(height: spacer1),
                  Text(
                    t('INTEGRATED_COVERAGE', {
                      'done': summary.combinedDelivered,
                      'total': summary.combinedDeliverable,
                    }),
                    key: const Key('integrated-coverage'),
                    style: textTheme.bodyXS,
                  ),
                ],
              ),
            if (savedAt != null && savedAt > 0)
              Text(
                t('INTEGRATED_SETTINGS_FROM', {'date': formatDay(savedAt)}),
                style: textTheme.bodyXS
                    .copyWith(color: theme.colorTheme.text.secondary),
              ),
          ],
        ),
        const SizedBox(height: spacer4),
        TextField(
          key: const Key('integrated-search'),
          style: textTheme.bodyL,
          decoration: InputDecoration(
            prefixIcon: Icon(
              Icons.search,
              color: theme.colorTheme.text.secondary,
            ),
            hintText: t('INTEGRATED_SEARCH'),
            hintStyle:
                textTheme.bodyL.copyWith(color: theme.colorTheme.text.disabled),
            filled: true,
            fillColor: theme.colorTheme.paper.primary,
            border: OutlineInputBorder(
              borderRadius: BorderRadius.zero,
              borderSide:
                  BorderSide(color: theme.colorTheme.generic.inputBorder),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.zero,
              borderSide:
                  BorderSide(color: theme.colorTheme.generic.inputBorder),
            ),
            focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.zero,
              borderSide: BorderSide(
                color: theme.colorTheme.primary.primary1,
                width: 1.5,
              ),
            ),
            isDense: true,
          ),
          onChanged: (value) => setState(() => _query = value),
        ),
        const SizedBox(height: spacer2),
        Wrap(
          spacing: spacer2,
          children: [
            IntegratedChoice(
              key: const Key('integrated-filter-all'),
              label: t('INTEGRATED_FILTER_ALL', {'n': visits.length}),
              selected: !_dueOnly,
              onSelected: () => setState(() => _dueOnly = false),
            ),
            IntegratedChoice(
              key: const Key('integrated-filter-due'),
              label: t('INTEGRATED_FILTER_DUE', {'n': dueCount}),
              selected: _dueOnly,
              onSelected: () => setState(() => _dueOnly = true),
            ),
          ],
        ),
        const SizedBox(height: spacer2),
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
    final textTheme = theme.digitTextTheme(context);
    final phase = tally.intervention.phaseAt(now);
    final closed = phase == InterventionPhase.closed;
    final mark = switch (phase) {
      InterventionPhase.live => IntegratedMark.done,
      InterventionPhase.closed => IntegratedMark.closed,
      InterventionPhase.upcoming => IntegratedMark.waiting,
    };

    return Container(
      key: Key('integrated-intervention-${tally.intervention.code}'),
      padding: const EdgeInsets.all(spacer2),
      decoration: BoxDecoration(
        color: theme.colorTheme.paper.secondary,
        border: Border.all(color: theme.colorTheme.generic.divider),
        borderRadius: BorderRadius.circular(spacer1),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(mark.icon, size: spacer5, color: mark.color(theme)),
          const SizedBox(width: spacer2),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  tally.intervention.name,
                  style: textTheme.headingS
                      .copyWith(color: theme.colorTheme.primary.primary2),
                ),
                if (tally.intervention.projectName != null)
                  Text(
                    strings('INTEGRATED_FROM_CAMPAIGN',
                        {'campaign': tally.intervention.projectName}),
                    style: textTheme.bodyXS
                        .copyWith(color: theme.colorTheme.text.secondary),
                  ),
                Text(
                  describeWindow(strings, tally.intervention, now),
                  style: textTheme.bodyS,
                ),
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
                  style: textTheme.bodyXS
                      .copyWith(color: theme.colorTheme.text.secondary),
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

    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: spacer1),
      child: DigitCard(
        onPressed: onTap,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      visit.title,
                      style: textTheme.headingS
                          .copyWith(color: theme.colorTheme.primary.primary2),
                    ),
                    Text(
                      strings('INTEGRATED_MEMBERS',
                          {'n': visit.planned.effectiveMemberCount}),
                      style: textTheme.bodyS
                          .copyWith(color: theme.colorTheme.text.secondary),
                    ),
                    const SizedBox(height: spacer2),
                    Wrap(
                      spacing: spacer1 + 2,
                      runSpacing: spacer1,
                      children: [
                        if (visit.unenrolledSubjectIds.isNotEmpty)
                          IntegratedTag(
                            strings('INTEGRATED_CHIP_NOT_ENROLLED'),
                            theme.colorTheme.alert.error,
                          ),
                        if (due > 0)
                          IntegratedTag(
                            strings('INTEGRATED_CHIP_DUE', {'n': due}),
                            theme.colorTheme.primary.primary1,
                          ),
                        if (waiting > 0)
                          IntegratedTag(
                            strings('INTEGRATED_CHIP_WAITING', {'n': waiting}),
                            theme.colorTheme.alert.warning,
                          ),
                        if (done > 0)
                          IntegratedTag(
                            strings('INTEGRATED_CHIP_DONE', {'n': done}),
                            theme.colorTheme.alert.success,
                          ),
                        if (missed > 0)
                          IntegratedTag(
                            strings('INTEGRATED_CHIP_MISSED', {'n': missed}),
                            theme.colorTheme.text.secondary,
                          ),
                        if (needsInfo > 0)
                          IntegratedTag(
                            strings(
                                'INTEGRATED_CHIP_NEEDS_INFO', {'n': needsInfo}),
                            theme.colorTheme.alert.error,
                          ),
                      ],
                    ),
                  ],
                ),
              ),
              Icon(
                Icons.arrow_right,
                size: spacer6,
                color: theme.colorTheme.primary.primary1,
              ),
            ],
          ),
        ],
      ),
    );
  }
}
