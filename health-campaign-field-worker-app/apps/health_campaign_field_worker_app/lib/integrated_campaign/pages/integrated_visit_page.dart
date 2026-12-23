import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:digit_ui_components/widgets/molecules/digit_card.dart';
import 'package:flutter/material.dart';

import '../integrated_service.dart';
import '../integrated_strings.dart';
import '../visit_planner.dart';
import 'integrated_format.dart';
import 'integrated_widgets.dart';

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
      backgroundColor: Theme.of(context).colorTheme.paper.primary,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(spacer1)),
      ),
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
      builder: (dialogContext) {
        final theme = Theme.of(dialogContext);
        final textTheme = theme.digitTextTheme(dialogContext);

        return AlertDialog(
          backgroundColor: theme.colorTheme.paper.primary,
          surfaceTintColor: theme.colorTheme.paper.primary,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(spacer1),
          ),
          titlePadding:
              const EdgeInsets.fromLTRB(spacer4, spacer4, spacer4, spacer2),
          contentPadding: const EdgeInsets.symmetric(horizontal: spacer4),
          actionsPadding: const EdgeInsets.all(spacer4),
          title: Text(
            t('INTEGRATED_DELIVER_ALL_CONFIRM'),
            style: textTheme.headingL
                .copyWith(color: theme.colorTheme.primary.primary2),
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final line in due)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: spacer1),
                    child: Text(
                      '${line.subjectName}: ${line.intervention.name} '
                      '(${describeProducts(line)})',
                      style: textTheme.bodyS,
                    ),
                  ),
              ],
            ),
          ),
          actions: [
            Row(
              children: [
                Expanded(
                  child: DigitButton(
                    label: t('INTEGRATED_CANCEL'),
                    onPressed: () => Navigator.of(dialogContext).pop(false),
                    type: DigitButtonType.secondary,
                    size: DigitButtonSize.large,
                    mainAxisSize: MainAxisSize.max,
                    capitalizeLetters: false,
                  ),
                ),
                const SizedBox(width: spacer2),
                Expanded(
                  child: DigitButton(
                    key: const Key('integrated-confirm-all'),
                    label: t('INTEGRATED_CONFIRM'),
                    onPressed: () => Navigator.of(dialogContext).pop(true),
                    type: DigitButtonType.primary,
                    size: DigitButtonSize.large,
                    mainAxisSize: MainAxisSize.max,
                    capitalizeLetters: false,
                  ),
                ),
              ],
            ),
          ],
        );
      },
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

    final theme = Theme.of(context);

    return Scaffold(
      backgroundColor: theme.colorTheme.generic.background,
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            IntegratedBackHeader(label: t('INTEGRATED_BACK')),
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : visit == null
                      ? Center(child: Text(t('INTEGRATED_HOUSEHOLD_GONE')))
                      : _content(context, visit),
            ),
          ],
        ),
      ),
      bottomNavigationBar: visit == null ? null : _bottomBar(visit),
    );
  }

  Widget? _bottomBar(HouseholdVisit visit) {
    final enrolled = visit.unenrolledSubjectIds.isEmpty;
    final due =
        visit.lines.where((l) => l.status == VisitLineStatus.due).toList();
    if (!enrolled || due.length < 2) return null;

    return SafeArea(
      child: DigitCard(
        margin: const EdgeInsets.only(top: spacer2),
        children: [
          DigitButton(
            key: const Key('integrated-deliver-all'),
            label: t('INTEGRATED_DELIVER_ALL', {'n': due.length}),
            onPressed: () => _deliverAll(visit, due),
            isDisabled: _busy,
            type: DigitButtonType.primary,
            size: DigitButtonSize.large,
            mainAxisSize: MainAxisSize.max,
            capitalizeLetters: false,
          ),
        ],
      ),
    );
  }

  Widget _content(BuildContext context, HouseholdVisit visit) {
    final theme = Theme.of(context);
    final lines = visit.visibleLines;
    final enrolled = visit.unenrolledSubjectIds.isEmpty;
    final householdLines = lines.where((l) => l.isHouseholdLevel).toList();
    final now = widget.service.now;

    final textTheme = theme.digitTextTheme(context);

    return ListView(
      key: const Key('integrated-visit-list'),
      padding: const EdgeInsets.fromLTRB(spacer2, 0, spacer2, spacer4),
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(spacer2, 0, spacer2, spacer3),
          child: Text(
            visit.title,
            style: textTheme.headingXl
                .copyWith(color: theme.colorTheme.primary.primary2),
          ),
        ),
        if (!enrolled)
          Padding(
            padding: const EdgeInsets.only(bottom: spacer2),
            child: DigitCard(
              cardType: CardType.secondary,
              borderColor: theme.colorTheme.alert.warning,
              children: [
                Text(
                  t('INTEGRATED_ENROL_BANNER',
                      {'n': visit.unenrolledSubjectIds.length}),
                  style: textTheme.bodyS,
                ),
                DigitButton(
                  key: const Key('integrated-enrol'),
                  label: t('INTEGRATED_ENROL'),
                  onPressed: () => _enrol(visit),
                  isDisabled: _busy,
                  type: DigitButtonType.primary,
                  size: DigitButtonSize.medium,
                  capitalizeLetters: false,
                ),
              ],
            ),
          ),
        if (lines.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 32),
            child: Text(
              t('INTEGRATED_NOTHING_FOR_HOUSEHOLD'),
              textAlign: TextAlign.center,
              style: textTheme.bodyS,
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
    final textTheme = theme.digitTextTheme(context);
    final due = line.status == VisitLineStatus.due;
    final done = line.status == VisitLineStatus.done;
    final mark = switch (line.status) {
      VisitLineStatus.done => IntegratedMark.done,
      VisitLineStatus.due => IntegratedMark.live,
      VisitLineStatus.needsInfo => IntegratedMark.needsInfo,
      VisitLineStatus.closed => IntegratedMark.closed,
      _ => IntegratedMark.waiting,
    };

    return Padding(
      key: Key('integrated-line-$id'),
      padding: const EdgeInsets.symmetric(vertical: spacer1),
      child: Row(
        children: [
          Icon(mark.icon, color: mark.color(theme)),
          const SizedBox(width: spacer3),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  line.intervention.name,
                  style: textTheme.headingS
                      .copyWith(color: theme.colorTheme.text.primary),
                ),
                Text(
                  describeLine(t, line),
                  style: textTheme.bodyS.copyWith(
                    color: done
                        ? theme.colorTheme.alert.success
                        : theme.colorTheme.text.primary,
                  ),
                ),
                if (line.products.isNotEmpty && !done)
                  Text(
                    describeProducts(line),
                    style: textTheme.bodyXS
                        .copyWith(color: theme.colorTheme.text.secondary),
                  ),
              ],
            ),
          ),
          if (due) ...[
            const SizedBox(width: spacer2),
            DigitButton(
              key: Key('integrated-deliver-$id'),
              label: t('INTEGRATED_DELIVER'),
              onPressed: () => _deliver(visit, line),
              isDisabled: _busy || !enrolled,
              type: DigitButtonType.primary,
              size: DigitButtonSize.medium,
              capitalizeLetters: false,
            ),
          ],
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
    final textTheme = theme.digitTextTheme(context);

    return Padding(
      padding: const EdgeInsets.only(bottom: spacer2),
      child: DigitCard(
        spacing: spacer1,
        children: [
          Text(
            title,
            style: textTheme.headingM
                .copyWith(color: theme.colorTheme.primary.primary2),
          ),
          Text(
            subtitle,
            style: textTheme.bodyS
                .copyWith(color: theme.colorTheme.text.secondary),
          ),
          Divider(color: theme.colorTheme.generic.divider),
          ...children,
        ],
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
    final textTheme = theme.digitTextTheme(context);
    final t = widget.strings;
    final line = widget.line;
    final inputBorder = OutlineInputBorder(
      borderRadius: BorderRadius.zero,
      borderSide: BorderSide(color: theme.colorTheme.generic.inputBorder),
    );

    return Padding(
      padding: EdgeInsets.fromLTRB(
        spacer4,
        spacer4,
        spacer4,
        spacer4 + MediaQuery.of(context).viewInsets.bottom,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${line.intervention.name} · ${line.subjectName}',
            style: textTheme.headingL
                .copyWith(color: theme.colorTheme.primary.primary2),
          ),
          const SizedBox(height: spacer2),
          Text(
            t('INTEGRATED_QUANTITY'),
            style: textTheme.bodyS
                .copyWith(color: theme.colorTheme.text.secondary),
          ),
          for (final product in line.products)
            Row(
              children: [
                Expanded(child: Text(product.name, style: textTheme.bodyL)),
                IconButton(
                  key: Key('integrated-minus-${product.productVariantId}'),
                  icon: const Icon(Icons.remove_circle_outline),
                  color: theme.colorTheme.primary.primary1,
                  onPressed: _quantities[product.productVariantId]! > 1
                      ? () => setState(() =>
                          _quantities[product.productVariantId] =
                              _quantities[product.productVariantId]! - 1)
                      : null,
                ),
                Text(
                  '${_quantities[product.productVariantId]}',
                  key: Key('integrated-qty-${product.productVariantId}'),
                  style: textTheme.headingM,
                ),
                IconButton(
                  key: Key('integrated-plus-${product.productVariantId}'),
                  icon: const Icon(Icons.add_circle_outline),
                  color: theme.colorTheme.primary.primary1,
                  onPressed:
                      _quantities[product.productVariantId]! < product.quantity
                          ? () => setState(() =>
                              _quantities[product.productVariantId] =
                                  _quantities[product.productVariantId]! + 1)
                          : null,
                ),
              ],
            ),
          const SizedBox(height: spacer2),
          TextField(
            key: const Key('integrated-comment'),
            controller: _comment,
            style: textTheme.bodyL,
            decoration: InputDecoration(
              labelText: t('INTEGRATED_COMMENT'),
              labelStyle: textTheme.bodyL
                  .copyWith(color: theme.colorTheme.text.secondary),
              border: inputBorder,
              enabledBorder: inputBorder,
              focusedBorder: inputBorder.copyWith(
                borderSide: BorderSide(
                  color: theme.colorTheme.primary.primary1,
                  width: 1.5,
                ),
              ),
            ),
          ),
          const SizedBox(height: spacer4),
          Row(
            children: [
              Expanded(
                child: DigitButton(
                  label: t('INTEGRATED_CANCEL'),
                  onPressed: () => Navigator.of(context).pop(),
                  type: DigitButtonType.secondary,
                  size: DigitButtonSize.large,
                  mainAxisSize: MainAxisSize.max,
                  capitalizeLetters: false,
                ),
              ),
              const SizedBox(width: spacer2),
              Expanded(
                child: DigitButton(
                  key: const Key('integrated-confirm'),
                  label: t('INTEGRATED_CONFIRM'),
                  onPressed: () => Navigator.of(context).pop(
                    DeliveryEntry(
                      quantities: Map.of(_quantities),
                      comment: _comment.text,
                    ),
                  ),
                  type: DigitButtonType.primary,
                  size: DigitButtonSize.large,
                  mainAxisSize: MainAxisSize.max,
                  capitalizeLetters: false,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
