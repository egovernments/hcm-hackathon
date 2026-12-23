import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:digit_ui_components/widgets/atoms/pop_up_card.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../blocs/localization/app_localization.dart';
import '../../models/insights/insight_models.dart';
import '../../utils/i18_key_constants.dart' as i18;

// Layout follows two patterns from incident and next-best-action apps:
// - List rows (PagerDuty's incident list): a thin severity bar, the
//   headline, one quiet line of context. Rows sit together in one container
//   per severity, so the list scans as a list, not a stack of cards.
// - Action first (Salesforce / ServiceNow next best action): the headline
//   is what to do; the reason sits under it. Accept and Reject on the list
//   are low-emphasis; the full evidence and the primary buttons live in the
//   detail sheet, one tap away.
//
// Type scale: bodyL for headlines, bodyS for everything else on a row,
// captionS for section labels. Every row's text starts on the same left edge.

const double _barWidth = spacer1;
const double _textInset = _barWidth + spacer3;

/// Fills {placeholders} in a translated message.
String fillInsightsText(String message, Map<String, String> values) {
  var result = message;
  values.forEach((key, value) => result = result.replaceAll('{$key}', value));
  return result;
}

String formatInsightsTime(DateTime time) => DateFormat('HH:mm').format(time);

Color insightSeverityColor(BuildContext context, InsightSeverity severity) {
  final colors = Theme.of(context).colorTheme;
  switch (severity) {
    case InsightSeverity.critical:
      return colors.alert.error;
    case InsightSeverity.high:
      return colors.alert.warning;
    case InsightSeverity.medium:
      return colors.alert.info;
    case InsightSeverity.low:
      return colors.text.disabled;
  }
}

String insightSeverityLabelCode(InsightSeverity severity) {
  switch (severity) {
    case InsightSeverity.critical:
      return i18.insights.severityCritical;
    case InsightSeverity.high:
      return i18.insights.severityHigh;
    case InsightSeverity.medium:
      return i18.insights.severityMedium;
    case InsightSeverity.low:
      return i18.insights.severityLow;
  }
}

/// "Carré 28 · Team 07", plus "2 days running" when the issue came back.
class _MetaLine extends StatelessWidget {
  final InsightRecommendation recommendation;

  const _MetaLine({required this.recommendation});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final style = theme
        .digitTextTheme(context)
        .bodyS
        .copyWith(color: theme.colorTheme.text.secondary);

    return Text.rich(
      TextSpan(
        style: style,
        children: [
          TextSpan(
            text: '${recommendation.locality} · ${recommendation.team}',
          ),
          if (recommendation.isRecurring) ...[
            const TextSpan(text: ' · '),
            TextSpan(
              text: fillInsightsText(
                AppLocalizations.of(context)
                    .translate(i18.insights.recurring),
                {'days': '${recommendation.daysFlagged}'},
              ),
              style: style.copyWith(
                color: theme.colorTheme.primary.primary2,
                fontWeight: FontWeight.w700,
              ),
            ),
          ],
        ],
      ),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
    );
  }
}

/// Section label above each severity group: a colour dot, the name, a count.
class InsightSectionHeader extends StatelessWidget {
  final InsightSeverity severity;
  final int count;

  const InsightSectionHeader({
    super.key,
    required this.severity,
    required this.count,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Padding(
      padding: const EdgeInsets.fromLTRB(spacer1, spacer5, 0, spacer2),
      child: Row(
        children: [
          Container(
            width: spacer2,
            height: spacer2,
            decoration: BoxDecoration(
              color: insightSeverityColor(context, severity),
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: spacer2),
          Text(
            '${AppLocalizations.of(context).translate(insightSeverityLabelCode(severity)).toUpperCase()} · $count',
            style: theme.digitTextTheme(context).captionS.copyWith(
                  color: theme.colorTheme.text.secondary,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.6,
                ),
          ),
        ],
      ),
    );
  }
}

/// White container holding a group of rows separated by inset dividers.
class InsightGroup extends StatelessWidget {
  final List<Widget> rows;

  const InsightGroup({super.key, required this.rows});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Container(
      decoration: BoxDecoration(
        color: theme.colorTheme.paper.primary,
        borderRadius: BorderRadius.circular(radius4),
        boxShadow: [
          BoxShadow(
            color: theme.colorTheme.text.primary.withOpacity(.12),
            offset: const Offset(0, 1),
            blurRadius: 2,
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        children: [
          for (var i = 0; i < rows.length; i++) ...[
            if (i > 0)
              Divider(
                height: 1,
                thickness: 1,
                indent: spacer4 + _textInset,
                color: theme.colorTheme.generic.divider,
              ),
            rows[i],
          ],
        ],
      ),
    );
  }
}

/// One recommendation in the list. Tapping the row opens the detail.
class InsightRow extends StatelessWidget {
  final InsightRecommendation recommendation;
  final InsightDecision? decision;
  final VoidCallback onOpen;
  final VoidCallback onAccept;
  final VoidCallback onReject;
  final VoidCallback onUndo;

  const InsightRow({
    super.key,
    required this.recommendation,
    required this.decision,
    required this.onOpen,
    required this.onAccept,
    required this.onReject,
    required this.onUndo,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final localizations = AppLocalizations.of(context);

    return InkWell(
      onTap: onOpen,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(spacer4, spacer4, spacer2, spacer3),
        child: IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                width: _barWidth,
                decoration: BoxDecoration(
                  color: insightSeverityColor(context, recommendation.severity),
                  borderRadius: BorderRadius.circular(_barWidth),
                ),
              ),
              const SizedBox(width: spacer3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(right: spacer2),
                      child: Text(
                        recommendation.action,
                        style: textTheme.bodyL.copyWith(
                          fontWeight: FontWeight.w700,
                          color: theme.colorTheme.text.primary,
                        ),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    const SizedBox(height: spacer1),
                    Text(
                      recommendation.evidence.summary,
                      style: textTheme.bodyS.copyWith(
                        color: theme.colorTheme.text.primary,
                      ),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: 2),
                    _MetaLine(recommendation: recommendation),
                    const SizedBox(height: spacer2),
                    if (decision == null)
                      Row(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          DigitButton(
                            label: localizations.translate(i18.insights.reject),
                            type: DigitButtonType.tertiary,
                            size: DigitButtonSize.small,
                            onPressed: onReject,
                          ),
                          const SizedBox(width: spacer2),
                          DigitButton(
                            label: localizations.translate(i18.insights.accept),
                            type: DigitButtonType.secondary,
                            size: DigitButtonSize.small,
                            prefixIcon: Icons.check,
                            onPressed: onAccept,
                          ),
                        ],
                      )
                    else
                      _DecisionLine(decision: decision!, onUndo: onUndo),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Accepted / rejected status with an Undo link, for the Done tab.
class _DecisionLine extends StatelessWidget {
  final InsightDecision decision;
  final VoidCallback onUndo;

  const _DecisionLine({required this.decision, required this.onUndo});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final localizations = AppLocalizations.of(context);
    final accepted = decision.status == InsightDecisionStatus.accepted;
    final color =
        accepted ? theme.colorTheme.alert.success : theme.colorTheme.alert.error;

    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Icon(accepted ? Icons.check_circle : Icons.cancel, size: 18, color: color),
        const SizedBox(width: spacer2),
        Expanded(
          child: Text(
            accepted
                ? fillInsightsText(
                    localizations.translate(i18.insights.acceptedAt),
                    {'time': formatInsightsTime(decision.decidedAt)},
                  )
                : '${localizations.translate(i18.insights.yourPlan)}: ${decision.alternative ?? ''}',
            style: textTheme.bodyS.copyWith(
              color: color,
              fontWeight: FontWeight.w700,
            ),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ),
        DigitButton(
          label: localizations.translate(i18.insights.undo),
          type: DigitButtonType.link,
          size: DigitButtonSize.small,
          onPressed: onUndo,
        ),
      ],
    );
  }
}

/// Full evidence and the decision, in a bottom sheet over the list.
class InsightDetailSheet extends StatelessWidget {
  final InsightRecommendation recommendation;
  final InsightDecision? decision;
  final DateTime generatedAt;
  final VoidCallback onAccept;
  final VoidCallback onReject;
  final VoidCallback onUndo;

  const InsightDetailSheet({
    super.key,
    required this.recommendation,
    required this.decision,
    required this.generatedAt,
    required this.onAccept,
    required this.onReject,
    required this.onUndo,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final localizations = AppLocalizations.of(context);
    final severityColor =
        insightSeverityColor(context, recommendation.severity);
    final evidence = recommendation.evidence;
    final secondary = textTheme.bodyS.copyWith(
      color: theme.colorTheme.text.secondary,
    );

    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(spacer4, 0, spacer4, spacer4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                Container(
                  width: spacer2,
                  height: spacer2,
                  decoration: BoxDecoration(
                    color: severityColor,
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: spacer2),
                Text(
                  localizations
                      .translate(
                          insightSeverityLabelCode(recommendation.severity))
                      .toUpperCase(),
                  style: textTheme.captionS.copyWith(
                    color: theme.colorTheme.text.secondary,
                    fontWeight: FontWeight.w700,
                    letterSpacing: 0.6,
                  ),
                ),
              ],
            ),
            const SizedBox(height: spacer2),
            Text(
              recommendation.action,
              style: textTheme.headingS.copyWith(
                color: theme.colorTheme.text.primary,
              ),
            ),
            const SizedBox(height: spacer1),
            _MetaLine(recommendation: recommendation),
            const SizedBox(height: spacer4),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(spacer4),
              decoration: BoxDecoration(
                color: theme.colorTheme.paper.secondary,
                borderRadius: BorderRadius.circular(radius2),
                border: Border.all(color: theme.colorTheme.generic.divider),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    localizations.translate(i18.insights.whyLabel),
                    style: secondary,
                  ),
                  const SizedBox(height: spacer1),
                  Text(
                    recommendation.issue,
                    style: textTheme.bodyL.copyWith(
                      fontWeight: FontWeight.w700,
                      color: theme.colorTheme.text.primary,
                    ),
                  ),
                  const SizedBox(height: spacer3),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.baseline,
                    textBaseline: TextBaseline.alphabetic,
                    children: [
                      Text(
                        evidence.actual,
                        style: textTheme.headingL.copyWith(
                          color:
                              recommendation.severity == InsightSeverity.low
                                  ? theme.colorTheme.text.primary
                                  : severityColor,
                        ),
                      ),
                      const SizedBox(width: spacer2),
                      Expanded(
                        child: Text(evidence.unit, style: textTheme.bodyS),
                      ),
                    ],
                  ),
                  const SizedBox(height: spacer1),
                  Text(
                    [evidence.threshold, evidence.context]
                        .whereType<String>()
                        .join(' · '),
                    style: secondary,
                  ),
                ],
              ),
            ),
            const SizedBox(height: spacer3),
            Text(
              [
                fillInsightsText(
                  localizations.translate(i18.insights.ruleLabel),
                  {
                    'rule': recommendation.ruleId,
                    'version': recommendation.rulesetVersion,
                  },
                ),
                fillInsightsText(
                  localizations.translate(i18.insights.generatedAt),
                  {'time': formatInsightsTime(generatedAt)},
                ),
              ].join(' · '),
              style: textTheme.captionS.copyWith(
                color: theme.colorTheme.text.secondary,
              ),
            ),
            const SizedBox(height: spacer5),
            if (decision == null)
              Row(
                children: [
                  Expanded(
                    child: DigitButton(
                      label: localizations.translate(i18.insights.reject),
                      type: DigitButtonType.secondary,
                      size: DigitButtonSize.large,
                      mainAxisSize: MainAxisSize.max,
                      onPressed: onReject,
                    ),
                  ),
                  const SizedBox(width: spacer3),
                  Expanded(
                    child: DigitButton(
                      label: localizations.translate(i18.insights.accept),
                      type: DigitButtonType.primary,
                      size: DigitButtonSize.large,
                      mainAxisSize: MainAxisSize.max,
                      onPressed: onAccept,
                    ),
                  ),
                ],
              )
            else
              _DecisionDetail(decision: decision!, onUndo: onUndo),
          ],
        ),
      ),
    );
  }
}

class _DecisionDetail extends StatelessWidget {
  final InsightDecision decision;
  final VoidCallback onUndo;

  const _DecisionDetail({required this.decision, required this.onUndo});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final localizations = AppLocalizations.of(context);
    final accepted = decision.status == InsightDecisionStatus.accepted;
    final color =
        accepted ? theme.colorTheme.alert.success : theme.colorTheme.alert.error;
    final body = textTheme.bodyS.copyWith(color: theme.colorTheme.text.primary);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Icon(
              accepted ? Icons.check_circle : Icons.cancel,
              size: 20,
              color: color,
            ),
            const SizedBox(width: spacer2),
            Text(
              fillInsightsText(
                localizations.translate(
                  accepted ? i18.insights.acceptedAt : i18.insights.rejectedAt,
                ),
                {'time': formatInsightsTime(decision.decidedAt)},
              ),
              style: textTheme.bodyL.copyWith(
                color: color,
                fontWeight: FontWeight.w700,
              ),
            ),
          ],
        ),
        if (!accepted) ...[
          const SizedBox(height: spacer2),
          Text(
            '${localizations.translate(i18.insights.yourPlan)}: ${decision.alternative ?? ''}',
            style: body,
          ),
          const SizedBox(height: spacer1),
          Text(
            '${localizations.translate(i18.insights.reason)}: ${decision.reason ?? ''}',
            style: body,
          ),
        ],
        const SizedBox(height: spacer2),
        DigitButton(
          label: localizations.translate(i18.insights.undo),
          type: DigitButtonType.link,
          size: DigitButtonSize.medium,
          onPressed: onUndo,
        ),
      ],
    );
  }
}

/// Reject dialog: both answers are required before Submit. The fields sit in
/// one Column because Popup adds a 16px gap between each additional widget.
class InsightRejectForm extends StatefulWidget {
  final InsightRecommendation recommendation;
  final void Function(String alternative, String reason) onSubmit;

  const InsightRejectForm({
    super.key,
    required this.recommendation,
    required this.onSubmit,
  });

  @override
  State<InsightRejectForm> createState() => _InsightRejectFormState();
}

class _InsightRejectFormState extends State<InsightRejectForm> {
  String _alternative = '';
  String _reason = '';

  bool get _canSubmit =>
      _alternative.trim().isNotEmpty && _reason.trim().isNotEmpty;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final localizations = AppLocalizations.of(context);
    final labelStyle = textTheme.bodyL.copyWith(
      color: theme.colorTheme.text.primary,
    );

    return Popup(
      title: localizations.translate(i18.insights.rejectTitle),
      description: widget.recommendation.action,
      onCrossTap: () => Navigator.of(context).pop(),
      additionalWidgets: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              localizations.translate(i18.insights.rejectAlternativeLabel),
              style: labelStyle,
            ),
            const SizedBox(height: spacer1),
            DigitTextAreaFormInput(
              textAreaScroll: TextAreaScroll.smart,
              maxLine: 3,
              onChange: (value) => setState(() => _alternative = value),
            ),
            const SizedBox(height: spacer4),
            Text(
              localizations.translate(i18.insights.rejectReasonLabel),
              style: labelStyle,
            ),
            const SizedBox(height: spacer1),
            DigitTextAreaFormInput(
              textAreaScroll: TextAreaScroll.smart,
              maxLine: 3,
              onChange: (value) => setState(() => _reason = value),
            ),
          ],
        ),
      ],
      actions: [
        DigitButton(
          label: localizations.translate(i18.insights.submit),
          type: DigitButtonType.primary,
          size: DigitButtonSize.large,
          mainAxisSize: MainAxisSize.max,
          isDisabled: !_canSubmit,
          onPressed: () =>
              widget.onSubmit(_alternative.trim(), _reason.trim()),
        ),
        DigitButton(
          label: localizations.translate(i18.insights.cancel),
          type: DigitButtonType.secondary,
          size: DigitButtonSize.large,
          mainAxisSize: MainAxisSize.max,
          onPressed: () => Navigator.of(context).pop(),
        ),
      ],
    );
  }
}
