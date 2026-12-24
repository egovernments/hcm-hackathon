import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:flutter/material.dart';

import '../../blocs/localization/app_localization.dart';
import '../../models/insights/insight_models.dart';
import '../../utils/i18_key_constants.dart' as i18;

/// The API takes at most this many characters.
const _maxText = 1000;

/// Reject one action: a reason from the list, and words. Words are needed
/// only for "other". It is sent later, with all answers of the page.
class InsightRejectForm extends StatefulWidget {
  final InsightRule rule;
  final void Function(InsightRejectReason code, String reason) onSubmit;

  const InsightRejectForm({
    super.key,
    required this.rule,
    required this.onSubmit,
  });

  @override
  State<InsightRejectForm> createState() => _InsightRejectFormState();
}

class _InsightRejectFormState extends State<InsightRejectForm> {
  InsightRejectReason? _code;
  String _reason = '';

  bool get _complete =>
      _code != null &&
      (_code != InsightRejectReason.other || _reason.trim().isNotEmpty);

  void _submit() {
    widget.onSubmit(_code!, _reason.trim());
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final localizations = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);

    return SafeArea(
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          spacer4,
          0,
          spacer4,
          spacer4 + MediaQuery.of(context).viewInsets.bottom,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              localizations.translate(i18.insights.rejectTitle),
              style: textTheme.headingM,
            ),
            const SizedBox(height: spacer1),
            Text(
              widget.rule.action,
              style: textTheme.bodyS.copyWith(
                color: theme.colorTheme.text.secondary,
              ),
            ),
            const SizedBox(height: spacer4),
            Text(localizations.translate(i18.insights.rejectReasonLabel)),
            for (final code in InsightRejectReason.values)
              RadioListTile<InsightRejectReason>(
                value: code,
                groupValue: _code,
                dense: true,
                contentPadding: EdgeInsets.zero,
                visualDensity: VisualDensity.compact,
                activeColor: theme.colorTheme.primary.primary1,
                title: Text(
                  localizations.translate(i18.insights.rejectReason(code.code)),
                  style: textTheme.bodyS,
                ),
                onChanged: (value) => setState(() => _code = value),
              ),
            const SizedBox(height: spacer2),
            Text(localizations.translate(
              _code == InsightRejectReason.other
                  ? i18.insights.rejectWordsNeeded
                  : i18.insights.rejectWordsOptional,
            )),
            const SizedBox(height: spacer1),
            DigitTextAreaFormInput(
              textAreaScroll: TextAreaScroll.smart,
              maxLine: 3,
              maxLength: _maxText,
              onChange: (value) => setState(() => _reason = value),
            ),
            const SizedBox(height: spacer4),
            DigitButton(
              label: localizations.translate(i18.insights.reject),
              type: DigitButtonType.primary,
              size: DigitButtonSize.large,
              mainAxisSize: MainAxisSize.max,
              isDisabled: !_complete,
              onPressed: _submit,
            ),
            const SizedBox(height: spacer2),
            DigitButton(
              label: localizations.translate(i18.insights.cancel),
              type: DigitButtonType.secondary,
              size: DigitButtonSize.large,
              mainAxisSize: MainAxisSize.max,
              onPressed: () => Navigator.of(context).pop(),
            ),
          ],
        ),
      ),
    );
  }
}
