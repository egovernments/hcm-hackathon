import 'package:flutter/material.dart';

import '../integrated_service.dart';
import '../integrated_strings.dart';
import '../visit_planner.dart';
import 'integrated_format.dart';

/// One family's visit: every member, every intervention that applies in this
/// village, and a Deliver button only where delivery is open today.
class IntegratedVisitPage extends StatefulWidget {
  const IntegratedVisitPage({
    super.key,
    required this.service,
    required this.householdId,
    this.strings = const IntegratedStrings(),
  });

  final IntegratedVisitService service;
  final String householdId;
  final IntegratedStrings strings;

  @override
  State<IntegratedVisitPage> createState() => _IntegratedVisitPageState();
}

class _IntegratedVisitPageState extends State<IntegratedVisitPage> {
  HouseholdVisit? _visit;
  bool _loading = true;
  bool _busy = false;

  IntegratedStrings get t => widget.strings;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    HouseholdVisit? visit;
    try {
      visit = await widget.service.loadHousehold(widget.householdId);
    } catch (error) {
      _say('$error');
    }
    if (!mounted) return;
    setState(() {
      _visit = visit;
      _loading = false;
    });
  }

  void _say(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  /// Runs [work] with the buttons disabled, so a double tap cannot start the
  /// same save twice.
  Future<void> _guarded(Future<String?> Function() work) async {
    if (_busy) return;
    setState(() => _busy = true);
    String? message;
    try {
      message = await work();
    } on IntegratedDeliveryException catch (error) {
      message = error.message;
    } catch (error) {
      message = '$error';
    }
    await _load();
    if (!mounted) return;
    setState(() => _busy = false);
    if (message != null) _say(message);
  }

  Future<void> _enrol(HouseholdVisit visit) => _guarded(() async {
        await widget.service.ensureEnrolled(visit);

        return t('INTEGRATED_ENROLLED');
      });

  Future<void> _deliver(HouseholdVisit visit, VisitLine line) async {
    final entry = await showModalBottomSheet<DeliveryEntry>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _DeliverySheet(line: line, strings: t),
    );
    if (entry == null) return;
    await _guarded(() async {
      await widget.service.recordDelivery(visit, line, entry);

      return t('INTEGRATED_SAVED');
    });
  }

  Future<void> _deliverAll(HouseholdVisit visit, List<VisitLine> due) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(t('INTEGRATED_DELIVER_ALL_CONFIRM')),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final line in due)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Text(
                    '${line.subjectName}: ${line.intervention.name} '
                    '(${describeProducts(line)})',
                  ),
                ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(t('INTEGRATED_CANCEL')),
          ),
          FilledButton(
            key: const Key('integrated-confirm-all'),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(t('INTEGRATED_CONFIRM')),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    await _guarded(() async {
      var saved = 0;
      for (final line in due) {
        await widget.service.recordDelivery(
          visit,
          line,
          DeliveryEntry(quantities: {
            for (final product in line.products)
              product.productVariantId: product.quantity,
          }),
        );
        saved++;
      }

      return t('INTEGRATED_SAVED_MANY', {'n': saved});
    });
  }

  @override
  Widget build(BuildContext context) {
    final visit = _visit;

    return Scaffold(
      appBar: AppBar(title: Text(visit?.title ?? t('INTEGRATED_VISIT_TITLE'))),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : visit == null
              ? Center(child: Text(t('INTEGRATED_HOUSEHOLD_GONE')))
              : _content(context, visit),
      bottomNavigationBar: visit == null ? null : _bottomBar(visit),
    );
  }

  Widget? _bottomBar(HouseholdVisit visit) {
    final enrolled = visit.unenrolledSubjectIds.isEmpty;
    final due =
        visit.lines.where((l) => l.status == VisitLineStatus.due).toList();
    if (!enrolled || due.length < 2) return null;

    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: FilledButton(
          key: const Key('integrated-deliver-all'),
          onPressed: _busy ? null : () => _deliverAll(visit, due),
          child: Text(t('INTEGRATED_DELIVER_ALL', {'n': due.length})),
        ),
      ),
    );
  }

  Widget _content(BuildContext context, HouseholdVisit visit) {
    final theme = Theme.of(context);
    final lines = visit.visibleLines;
    final enrolled = visit.unenrolledSubjectIds.isEmpty;
    final householdLines = lines.where((l) => l.isHouseholdLevel).toList();
    final now = widget.service.now;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (!enrolled)
          Card(
            color: Colors.orange.shade50,
            margin: const EdgeInsets.only(bottom: 12),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(t('INTEGRATED_ENROL_BANNER',
                      {'n': visit.unenrolledSubjectIds.length})),
                  const SizedBox(height: 8),
                  FilledButton(
                    key: const Key('integrated-enrol'),
                    onPressed: _busy ? null : () => _enrol(visit),
                    child: Text(t('INTEGRATED_ENROL')),
                  ),
                ],
              ),
            ),
          ),
        if (lines.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 32),
            child: Text(
              t('INTEGRATED_NOTHING_FOR_HOUSEHOLD'),
              textAlign: TextAlign.center,
            ),
          ),
        if (householdLines.isNotEmpty)
          _SubjectCard(
            title: t('INTEGRATED_HOUSEHOLD'),
            subtitle: t('INTEGRATED_MEMBERS',
                {'n': visit.planned.effectiveMemberCount}),
            children: [
              for (final line in householdLines)
                _line(theme, visit, line, enrolled),
            ],
          ),
        for (final person in visit.planned.members)
          if (lines.any((l) => l.subjectId == person.id && !l.isHouseholdLevel))
            _SubjectCard(
              title: person.name,
              subtitle: describeAge(t, person, now),
              children: [
                for (final line in lines.where(
                    (l) => l.subjectId == person.id && !l.isHouseholdLevel))
                  _line(theme, visit, line, enrolled),
              ],
            ),
      ],
    );
  }

  Widget _line(
    ThemeData theme,
    HouseholdVisit visit,
    VisitLine line,
    bool enrolled,
  ) {
    final id = '${line.intervention.code}-${line.subjectId}';
    final due = line.status == VisitLineStatus.due;
    final done = line.status == VisitLineStatus.done;

    return Padding(
      key: Key('integrated-line-$id'),
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          Icon(
            done
                ? Icons.check_circle
                : due
                    ? Icons.medical_services_outlined
                    : line.status == VisitLineStatus.needsInfo
                        ? Icons.help_outline
                        : line.status == VisitLineStatus.closed
                            ? Icons.lock_outline
                            : Icons.schedule,
            color: done
                ? Colors.green.shade700
                : due
                    ? theme.colorScheme.primary
                    : line.status == VisitLineStatus.closed
                        ? Colors.grey.shade700
                        : Colors.orange.shade800,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(line.intervention.name, style: theme.textTheme.titleSmall),
                Text(describeLine(t, line)),
                if (line.products.isNotEmpty && !done)
                  Text(
                    describeProducts(line),
                    style: theme.textTheme.bodySmall,
                  ),
              ],
            ),
          ),
          if (due)
            FilledButton.tonal(
              key: Key('integrated-deliver-$id'),
              onPressed:
                  (_busy || !enrolled) ? null : () => _deliver(visit, line),
              child: Text(t('INTEGRATED_DELIVER')),
            ),
        ],
      ),
    );
  }
}

class _SubjectCard extends StatelessWidget {
  const _SubjectCard({
    required this.title,
    required this.subtitle,
    required this.children,
  });

  final String title;
  final String subtitle;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: theme.textTheme.titleMedium),
            Text(
              subtitle,
              style:
                  theme.textTheme.bodySmall?.copyWith(color: theme.hintColor),
            ),
            const Divider(),
            ...children,
          ],
        ),
      ),
    );
  }
}

/// Asks what was actually given. Starts from the planned amounts; the worker
/// can lower them (short supply) but not give more than planned.
class _DeliverySheet extends StatefulWidget {
  const _DeliverySheet({required this.line, required this.strings});

  final VisitLine line;
  final IntegratedStrings strings;

  @override
  State<_DeliverySheet> createState() => _DeliverySheetState();
}

class _DeliverySheetState extends State<_DeliverySheet> {
  late final Map<String, int> _quantities = {
    for (final product in widget.line.products)
      product.productVariantId: product.quantity,
  };
  final _comment = TextEditingController();

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final t = widget.strings;
    final line = widget.line;

    return Padding(
      padding: EdgeInsets.fromLTRB(
        16,
        16,
        16,
        16 + MediaQuery.of(context).viewInsets.bottom,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${line.intervention.name} · ${line.subjectName}',
            style: theme.textTheme.titleMedium,
          ),
          const SizedBox(height: 4),
          Text(t('INTEGRATED_QUANTITY'), style: theme.textTheme.bodySmall),
          for (final product in line.products)
            Row(
              children: [
                Expanded(child: Text(product.name)),
                IconButton(
                  key: Key('integrated-minus-${product.productVariantId}'),
                  icon: const Icon(Icons.remove_circle_outline),
                  onPressed: _quantities[product.productVariantId]! > 1
                      ? () => setState(() =>
                          _quantities[product.productVariantId] =
                              _quantities[product.productVariantId]! - 1)
                      : null,
                ),
                Text(
                  '${_quantities[product.productVariantId]}',
                  key: Key('integrated-qty-${product.productVariantId}'),
                  style: theme.textTheme.titleMedium,
                ),
                IconButton(
                  key: Key('integrated-plus-${product.productVariantId}'),
                  icon: const Icon(Icons.add_circle_outline),
                  onPressed:
                      _quantities[product.productVariantId]! < product.quantity
                          ? () => setState(() =>
                              _quantities[product.productVariantId] =
                                  _quantities[product.productVariantId]! + 1)
                          : null,
                ),
              ],
            ),
          TextField(
            key: const Key('integrated-comment'),
            controller: _comment,
            decoration: InputDecoration(labelText: t('INTEGRATED_COMMENT')),
          ),
          const SizedBox(height: 16),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              TextButton(
                onPressed: () => Navigator.of(context).pop(),
                child: Text(t('INTEGRATED_CANCEL')),
              ),
              const SizedBox(width: 8),
              FilledButton(
                key: const Key('integrated-confirm'),
                onPressed: () => Navigator.of(context).pop(
                  DeliveryEntry(
                    quantities: Map.of(_quantities),
                    comment: _comment.text,
                  ),
                ),
                child: Text(t('INTEGRATED_CONFIRM')),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
