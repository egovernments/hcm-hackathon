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

/// Text on background. Not the alert colours of the theme: its orange is too
/// light to read as small text.
(Color, Color) _severityColors(InsightSeverity severity) {
  switch (severity) {
    case InsightSeverity.critical:
      return (const Color(0xFFA21C10), const Color(0xFFFDE8E6));
    case InsightSeverity.high:
      return (const Color(0xFF8A4B00), const Color(0xFFFDEFD9));
    case InsightSeverity.medium:
      return (const Color(0xFF0F4FA8), const Color(0xFFE3EEFC));
    case InsightSeverity.low:
      return (const Color(0xFF4A5862), const Color(0xFFE9EEF1));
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

/// One row of filters: all problems, or one severity, each with its count.
/// Severities without a problem are left out.
class InsightFilters extends StatelessWidget {
  final List<InsightCard> cards;

  /// Null: all.
  final InsightSeverity? selected;
  final ValueChanged<InsightSeverity?> onSelected;

  const InsightFilters({
    super.key,
    required this.cards,
    required this.selected,
    required this.onSelected,
  });

  @override
  Widget build(BuildContext context) {
    final localizations = AppLocalizations.of(context);

    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          _chip(context, null, localizations.translate(i18.insights.filterAll),
              cards.length),
          for (final severity in InsightSeverity.values)
            if (cards.any((card) => card.severity == severity))
              _chip(
                context,
                severity,
                localizations.translate(insightSeverityLabelCode(severity)),
                cards.where((card) => card.severity == severity).length,
              ),
        ],
      ),
    );
  }

  Widget _chip(
      BuildContext context, InsightSeverity? value, String label, int count) {
    final theme = Theme.of(context);
    final on = value == selected;

    return Padding(
      padding: const EdgeInsets.only(right: spacer2),
      child: ChoiceChip(
        label: Text('$label $count'),
        selected: on,
        showCheckmark: false,
        shape: const StadiumBorder(),
        side: BorderSide(
          color: on
              ? theme.colorTheme.primary.primary2
              : theme.colorTheme.generic.inputBorder,
        ),
        backgroundColor: theme.colorTheme.paper.primary,
        selectedColor: theme.colorTheme.primary.primary2,
        labelStyle: theme.digitTextTheme(context).bodyS.copyWith(
              color: on
                  ? theme.colorTheme.paper.primary
                  : theme.colorTheme.text.primary,
              fontWeight: FontWeight.w700,
            ),
        onSelected: (_) => onSelected(value),
      ),
    );
  }
}

/// One problem: how urgent, for how many days if repeated, what, who and where, then each
/// action with its evidence and its answer. The rule and its version are not
/// shown: they mean nothing to a supervisor.
///
/// Texts are never cut, because an answer counts for the whole action.
class InsightCardView extends StatelessWidget {
  final InsightCard card;

  /// The answer that is chosen but not sent yet, null when there is none.
  final InsightDraft? Function(InsightRule) draftOf;

  /// False while the answers are being sent.
  final bool enabled;
  final void Function(InsightRule) onAccept;
  final void Function(InsightRule) onReject;

  const InsightCardView({
    super.key,
    required this.card,
    required this.draftOf,
    required this.onAccept,
    required this.onReject,
    this.enabled = true,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final localizations = AppLocalizations.of(context);
    final (severityText, severityBackground) = _severityColors(card.severity);
    final answered = card.rules
        .where((rule) => rule.decision != null || draftOf(rule) != null)
        .length;
    final label = textTheme.bodyS.copyWith(
      color: theme.colorTheme.text.secondary,
      fontWeight: FontWeight.w700,
    );

    return Container(
      margin: const EdgeInsets.only(top: spacer4),
      padding: const EdgeInsets.all(spacer4),
      decoration: BoxDecoration(
        color: theme.colorTheme.paper.primary,
        borderRadius: BorderRadius.circular(spacer4),
        border: Border.all(color: theme.colorTheme.generic.divider),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: spacer2,
                  vertical: spacer1,
                ),
                decoration: BoxDecoration(
                  color: severityBackground,
                  borderRadius: BorderRadius.circular(spacer3),
                ),
                child: Text(
                  localizations
                      .translate(insightSeverityLabelCode(card.severity)),
                  style: textTheme.bodyXS.copyWith(
                    color: severityText,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              const SizedBox(width: spacer2),
              Expanded(
                child: card.daysFlagged > 1
                    ? Text(
                        fillInsightsText(
                          localizations.translate(i18.insights.recurring),
                          {'days': '${card.daysFlagged}'},
                        ),
                        textAlign: TextAlign.end,
                        style: label.copyWith(
                          color: theme.colorTheme.primary.primary2,
                        ),
                      )
                    : const SizedBox.shrink(),
              ),
            ],
          ),
          const SizedBox(height: spacer3),
          Text(
            card.issue,
            style: textTheme.headingM.copyWith(
              color: theme.colorTheme.text.primary,
            ),
          ),
          const SizedBox(height: spacer1),
          // No team when the problem is about a place.
          if (card.team.isNotEmpty)
            _IconLine(icon: Icons.group_outlined, text: card.team),
          if (card.locality.isNotEmpty)
            _IconLine(icon: Icons.location_on_outlined, text: card.locality),
          const SizedBox(height: spacer4),
          Row(
            children: [
              Expanded(
                child: Text(
                  localizations.translate(i18.insights.actionsTitle),
                  style: label,
                ),
              ),
              Text(
                fillInsightsText(
                  localizations.translate(i18.insights.progress),
                  {'done': '$answered', 'total': '${card.rules.length}'},
                ),
                style: label,
              ),
            ],
          ),
          for (final rule in card.rules) ...[
            Divider(
              height: spacer6,
              thickness: 1,
              color: theme.colorTheme.generic.divider,
            ),
            _RuleView(
              rule: rule,
              draft: draftOf(rule),
              enabled: enabled,
              onAccept: () => onAccept(rule),
              onReject: () => onReject(rule),
            ),
          ],
        ],
      ),
    );
  }
}

class _IconLine extends StatelessWidget {
  final IconData icon;
  final String text;

  const _IconLine({required this.icon, required this.text});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Padding(
      padding: const EdgeInsets.only(top: spacer1),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 18, color: theme.colorTheme.text.secondary),
          const SizedBox(width: spacer2),
          Expanded(
            child: Text(
              text,
              style: theme.digitTextTheme(context).bodyS.copyWith(
                    color: theme.colorTheme.text.primary,
                  ),
            ),
          ),
        ],
      ),
    );
  }
}

/// One action. Until it is sent, the answer can still be changed; after that
/// it is final.
class _RuleView extends StatelessWidget {
  final InsightRule rule;
  final InsightDraft? draft;
  final bool enabled;
  final VoidCallback onAccept;
  final VoidCallback onReject;

  const _RuleView({
    required this.rule,
    required this.draft,
    required this.enabled,
    required this.onAccept,
    required this.onReject,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final reasonCode = draft?.reasonCode;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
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
        const SizedBox(height: spacer3),
        if (rule.decision != null)
          _buildSent(context, rule.decision!)
        else ...[
          _buildButtons(context),
          if (reasonCode != null) ...[
            const SizedBox(height: spacer2),
            Text(
              [
                AppLocalizations.of(context)
                    .translate(i18.insights.rejectReason(reasonCode.code)),
                if (draft!.reason.isNotEmpty) draft!.reason,
              ].join(' · '),
              style: textTheme.bodyS.copyWith(
                color: theme.colorTheme.text.secondary,
              ),
            ),
          ],
        ],
      ],
    );
  }

  Widget _buildButtons(BuildContext context) {
    final colors = Theme.of(context).colorTheme;
    final localizations = AppLocalizations.of(context);

    return Row(
      children: [
        Expanded(
          child: _AnswerButton(
            icon: Icons.close,
            label: localizations.translate(i18.insights.reject),
            selected: draft?.decision == InsightDecision.rejected,
            color: colors.text.primary,
            onPressed: enabled ? onReject : null,
          ),
        ),
        const SizedBox(width: spacer3),
        Expanded(
          child: _AnswerButton(
            icon: Icons.check,
            label: localizations.translate(i18.insights.accept),
            selected: draft?.decision == InsightDecision.accepted,
            color: colors.primary.primary1,
            onPressed: enabled ? onAccept : null,
          ),
        ),
      ],
    );
  }

  Widget _buildSent(BuildContext context, InsightDecision decision) {
    final theme = Theme.of(context);
    final localizations = AppLocalizations.of(context);
    final accepted = decision == InsightDecision.accepted;
    final color = accepted
        ? theme.colorTheme.alert.success
        : theme.colorTheme.alert.error;

    return Row(
      children: [
        Icon(
          accepted ? Icons.check_circle : Icons.cancel,
          size: 18,
          color: color,
        ),
        const SizedBox(width: spacer2),
        Expanded(
          child: Text(
            localizations.translate(
              accepted ? i18.insights.accepted : i18.insights.rejected,
            ),
            style: theme.digitTextTheme(context).bodyS.copyWith(
                  color: color,
                  fontWeight: FontWeight.w700,
                ),
          ),
        ),
      ],
    );
  }
}

/// Half of the card wide and easy to hit; filled when it is the answer.
class _AnswerButton extends StatelessWidget {
  final IconData icon;
  final String label;
  final bool selected;
  final Color color;
  final VoidCallback? onPressed;

  const _AnswerButton({
    required this.icon,
    required this.label,
    required this.selected,
    required this.color,
    required this.onPressed,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final paper = theme.colorTheme.paper.primary;

    return MergeSemantics(
      child: Semantics(
        selected: selected,
        child: OutlinedButton.icon(
          onPressed: onPressed,
          icon: Icon(icon, size: 18),
          label: Text(label),
          style: OutlinedButton.styleFrom(
            // Drawn lower than the area that can be tapped, which stays 48.
            minimumSize: const Size.fromHeight(spacer9),
            tapTargetSize: MaterialTapTargetSize.padded,
            padding: const EdgeInsets.symmetric(horizontal: spacer3),
            foregroundColor: selected ? paper : color,
            backgroundColor: selected ? color : paper,
            side: BorderSide(color: color, width: 1.5),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(spacer3),
            ),
            textStyle: theme
                .digitTextTheme(context)
                .bodyS
                .copyWith(fontWeight: FontWeight.w700),
          ),
        ),
      ),
    );
  }
}

/// At the bottom while something is left to send: how far the supervisor is,
/// and the button that sends all answers.
class InsightSubmitBar extends StatelessWidget {
  final int done;
  final int total;
  final bool sending;
  final VoidCallback onSubmit;

  const InsightSubmitBar({
    super.key,
    required this.done,
    required this.total,
    required this.sending,
    required this.onSubmit,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final localizations = AppLocalizations.of(context);
    final left = total - done;

    return Material(
      color: theme.colorTheme.paper.primary,
      child: SafeArea(
        top: false,
        child: Container(
          padding: const EdgeInsets.all(spacer4),
          decoration: BoxDecoration(
            border: Border(
              top: BorderSide(color: theme.colorTheme.generic.divider),
            ),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                fillInsightsText(
                  localizations.translate(i18.insights.progress),
                  {'done': '$done', 'total': '$total'},
                ),
                style: theme.digitTextTheme(context).bodyS.copyWith(
                      color: theme.colorTheme.text.primary,
                      fontWeight: FontWeight.w700,
                    ),
              ),
              const SizedBox(height: spacer2),
              ExcludeSemantics(
                child: LinearProgressIndicator(
                  value: total == 0 ? 0 : done / total,
                  minHeight: 6,
                  borderRadius: BorderRadius.circular(3),
                  color: theme.colorTheme.primary.primary2,
                  backgroundColor: theme.colorTheme.generic.divider,
                ),
              ),
              const SizedBox(height: spacer3),
              DigitButton(
                label: left > 0
                    ? fillInsightsText(
                        localizations.translate(i18.insights.answerMore),
                        {'count': '$left'},
                      )
                    : localizations.translate(i18.insights.submitReview),
                capitalizeLetters: false,
                type: DigitButtonType.primary,
                size: DigitButtonSize.large,
                mainAxisSize: MainAxisSize.max,
                isDisabled: sending || left > 0,
                onPressed: onSubmit,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
