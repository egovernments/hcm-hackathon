import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:flutter/material.dart';

import '../../blocs/localization/app_localization.dart';
import '../../models/insights/insight_models.dart';
import '../../utils/i18_key_constants.dart' as i18;

/// Fills {placeholders} in a translated message.
String fillInsightsText(String message, Map<String, String> values) {
  var result = message;
  values.forEach((key, value) => result = result.replaceAll('{$key}', value));
  return result;
}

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

/// One problem: where and who, then each rule with its own action and answer.
/// Texts are never cut, because an answer counts for the whole action.
class InsightCardView extends StatelessWidget {
  final InsightCard card;

  /// The rule whose answer is being sent; its buttons are off meanwhile.
  final String? busyInsightId;
  final void Function(InsightRule) onAccept;
  final void Function(InsightRule) onReject;
  final void Function(InsightRule) onSuggest;

  const InsightCardView({
    super.key,
    required this.card,
    required this.onAccept,
    required this.onReject,
    required this.onSuggest,
    this.busyInsightId,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final secondary = textTheme.bodyS.copyWith(
      color: theme.colorTheme.text.secondary,
    );

    return Container(
      margin: const EdgeInsets.only(bottom: spacer3),
      padding: const EdgeInsets.all(spacer4),
      decoration: BoxDecoration(
        color: theme.colorTheme.paper.primary,
        borderRadius: BorderRadius.circular(radius4),
        border: Border.all(color: theme.colorTheme.generic.divider),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            [card.locality, card.team].where((s) => s.isNotEmpty).join(' · '),
            style: secondary,
          ),
          Text(
            card.issue,
            style: textTheme.bodyS.copyWith(
              color: theme.colorTheme.text.primary,
              fontWeight: FontWeight.w700,
            ),
          ),
          if (card.daysFlagged > 1)
            Text(
              fillInsightsText(
                AppLocalizations.of(context).translate(i18.insights.recurring),
                {'days': '${card.daysFlagged}'},
              ),
              style: textTheme.bodyS.copyWith(
                color: theme.colorTheme.primary.primary2,
                fontWeight: FontWeight.w700,
              ),
            ),
          for (final rule in card.rules) ...[
            Divider(
              height: spacer6,
              thickness: 1,
              color: theme.colorTheme.generic.divider,
            ),
            _RuleView(
              rule: rule,
              busy: rule.insightId == busyInsightId,
              onAccept: () => onAccept(rule),
              onReject: () => onReject(rule),
              onSuggest: () => onSuggest(rule),
            ),
          ],
        ],
      ),
    );
  }
}

class _RuleView extends StatelessWidget {
  final InsightRule rule;
  final bool busy;
  final VoidCallback onAccept;
  final VoidCallback onReject;
  final VoidCallback onSuggest;

  const _RuleView({
    required this.rule,
    required this.busy,
    required this.onAccept,
    required this.onReject,
    required this.onSuggest,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final localizations = AppLocalizations.of(context);
    final decision = rule.decision;
    final accepted = decision == InsightDecision.accepted;
    final decisionColor = accepted
        ? theme.colorTheme.alert.success
        : theme.colorTheme.alert.error;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          rule.action,
          style: textTheme.bodyL.copyWith(
            fontWeight: FontWeight.w700,
            color: theme.colorTheme.text.primary,
          ),
        ),
        const SizedBox(height: spacer1),
        Text(
          rule.evidence,
          style: textTheme.bodyS.copyWith(
            color: theme.colorTheme.text.primary,
          ),
        ),
        const SizedBox(height: spacer1),
        Text(
          fillInsightsText(
            localizations.translate(i18.insights.ruleLabel),
            {'rule': rule.ruleId, 'version': '${rule.ruleVersion}'},
          ),
          style: textTheme.captionS.copyWith(
            color: theme.colorTheme.text.secondary,
          ),
        ),
        const SizedBox(height: spacer3),
        if (decision == null)
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              DigitButton(
                label: localizations.translate(i18.insights.reject),
                type: DigitButtonType.tertiary,
                size: DigitButtonSize.small,
                isDisabled: busy,
                onPressed: onReject,
              ),
              const SizedBox(width: spacer2),
              DigitButton(
                label: localizations.translate(i18.insights.accept),
                type: DigitButtonType.secondary,
                size: DigitButtonSize.small,
                prefixIcon: Icons.check,
                isDisabled: busy,
                onPressed: onAccept,
              ),
            ],
          )
        else
          Row(
            children: [
              Icon(
                accepted ? Icons.check_circle : Icons.cancel,
                size: 18,
                color: decisionColor,
              ),
              const SizedBox(width: spacer2),
              Expanded(
                child: Text(
                  localizations.translate(
                    accepted ? i18.insights.accepted : i18.insights.rejected,
                  ),
                  style: textTheme.bodyS.copyWith(
                    color: decisionColor,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              DigitButton(
                label: localizations.translate(i18.insights.suggest),
                type: DigitButtonType.tertiary,
                size: DigitButtonSize.small,
                onPressed: onSuggest,
              ),
            ],
          ),
      ],
    );
  }
}
