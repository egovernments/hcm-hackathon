import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:flutter/material.dart';

import '../../blocs/localization/app_localization.dart';
import '../../models/insights/insight_models.dart';
import '../../utils/i18_key_constants.dart' as i18;

/// The API takes at most this many characters.
const _maxText = 1000;

/// Reject one action: a reason from the list, and words. Words are needed
/// only for "other".
class InsightRejectForm extends StatefulWidget {
  final InsightRule rule;

  /// Returns what went wrong, or null when it is saved.
  final Future<String?> Function(InsightRejectReason code, String reason)
      onSubmit;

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

  @override
  Widget build(BuildContext context) {
    final localizations = AppLocalizations.of(context);
    final theme = Theme.of(context);

    return _InsightForm(
      title: localizations.translate(i18.insights.rejectTitle),
      action: widget.rule.action,
      canSubmit: _code != null &&
          (_code != InsightRejectReason.other || _reason.trim().isNotEmpty),
      onSubmit: () => widget.onSubmit(_code!, _reason.trim()),
      children: [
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
              style: theme.digitTextTheme(context).bodyS,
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
      ],
    );
  }
}

/// What the supervisor would do instead, after accepting or rejecting.
class InsightSuggestForm extends StatefulWidget {
  final InsightRule rule;

  /// Returns what went wrong, or null when it is saved.
  final Future<String?> Function(String suggestion) onSubmit;

  const InsightSuggestForm({
    super.key,
    required this.rule,
    required this.onSubmit,
  });

  @override
  State<InsightSuggestForm> createState() => _InsightSuggestFormState();
}

class _InsightSuggestFormState extends State<InsightSuggestForm> {
  String _suggestion = '';

  @override
  Widget build(BuildContext context) {
    final localizations = AppLocalizations.of(context);

    return _InsightForm(
      title: localizations.translate(i18.insights.suggestTitle),
      action: widget.rule.action,
      canSubmit: _suggestion.trim().isNotEmpty,
      onSubmit: () => widget.onSubmit(_suggestion.trim()),
      children: [
        Text(localizations.translate(i18.insights.suggestLabel)),
        const SizedBox(height: spacer1),
        DigitTextAreaFormInput(
          textAreaScroll: TextAreaScroll.smart,
          maxLine: 3,
          maxLength: _maxText,
          onChange: (value) => setState(() => _suggestion = value),
        ),
      ],
    );
  }
}

/// Shared frame. It stays open with the typed text until the answer is saved,
/// so a lost connection does not lose the words.
class _InsightForm extends StatefulWidget {
  final String title;
  final String action;
  final bool canSubmit;
  final Future<String?> Function() onSubmit;
  final List<Widget> children;

  const _InsightForm({
    required this.title,
    required this.action,
    required this.canSubmit,
    required this.onSubmit,
    required this.children,
  });

  @override
  State<_InsightForm> createState() => _InsightFormState();
}

class _InsightFormState extends State<_InsightForm> {
  bool _sending = false;
  String? _error;

  Future<void> _submit() async {
    if (_sending) return;
    setState(() {
      _sending = true;
      _error = null;
    });
    final error = await widget.onSubmit();
    if (!mounted) return;
    if (error == null) {
      Navigator.of(context).pop();
      return;
    }
    setState(() {
      _sending = false;
      _error = error;
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final localizations = AppLocalizations.of(context);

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
            Text(widget.title, style: textTheme.headingM),
            const SizedBox(height: spacer1),
            Text(
              widget.action,
              style: textTheme.bodyS.copyWith(
                color: theme.colorTheme.text.secondary,
              ),
            ),
            const SizedBox(height: spacer4),
            ...widget.children,
            if (_error != null) ...[
              const SizedBox(height: spacer3),
              Text(
                _error!,
                style: textTheme.bodyS.copyWith(
                  color: theme.colorTheme.alert.error,
                ),
              ),
            ],
            const SizedBox(height: spacer4),
            DigitButton(
              label: localizations.translate(i18.insights.submit),
              type: DigitButtonType.primary,
              size: DigitButtonSize.large,
              mainAxisSize: MainAxisSize.max,
              isDisabled: !widget.canSubmit || _sending,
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
