import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:digit_ui_components/widgets/atoms/digit_tag.dart';
import 'package:digit_ui_components/widgets/atoms/pop_up_card.dart';
import 'package:digit_ui_components/widgets/molecules/show_pop_up.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../data/insights/insights_repository.dart';
import '../../models/insights/insight_models.dart';
import '../../utils/i18_key_constants.dart' as i18;
import '../../widgets/header/back_navigation_help_header.dart';
import '../../widgets/insights/insight_forms.dart';
import '../../widgets/insights/insight_widgets.dart';
import '../../widgets/localized.dart';

/// Tonight's next best actions for the place the supervisor selected, most
/// urgent first. Needs a connection: nothing is kept on the phone.
///
/// The answers are sent together with Submit, and can be changed until then.
///
/// One list, without a "done" tab: an answer counts for the rule on all days,
/// so tomorrow's card of an answered rule must still be seen.
class InsightsBriefPage extends LocalizedStatefulWidget {
  final InsightsRepository repository;

  /// Name of the selected place, for the header.
  final String place;

  const InsightsBriefPage({
    super.key,
    super.appLocalizations,
    required this.repository,
    required this.place,
  });

  @override
  State<InsightsBriefPage> createState() => _InsightsBriefPageState();
}

class _InsightsBriefPageState extends LocalizedState<InsightsBriefPage> {
  InsightsBrief? _brief;
  InsightsException? _error;
  InsightSeverity? _filter;

  /// Answers that are not sent yet, by [InsightRule.question].
  final Map<String, InsightDraft> _drafts = {};
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final brief = await widget.repository.fetchBrief();
      if (mounted) setState(() => _brief = brief);
    } on InsightsException catch (error) {
      // A list that is already on the screen stays there.
      if (mounted) setState(() => _error = error);
    }
  }

  void _retry() {
    setState(() {
      _brief = null;
      _error = null;
    });
    _load();
  }

  InsightDraft? _draftOf(InsightRule rule) => _drafts[rule.question];

  /// Something would be lost when the page closes.
  bool get _hasDrafts =>
      _brief?.rules
          .any((rule) => rule.decision == null && _draftOf(rule) != null) ??
      false;

  /// A second tap takes the answer back.
  void _accept(InsightRule rule) => setState(() {
        if (_draftOf(rule)?.decision == InsightDecision.accepted) {
          _drafts.remove(rule.question);
        } else {
          _drafts[rule.question] = const InsightDraft(InsightDecision.accepted);
        }
      });

  void _reject(InsightRule rule) {
    if (_draftOf(rule)?.decision == InsightDecision.rejected) {
      setState(() => _drafts.remove(rule.question));
      return;
    }
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      backgroundColor: Theme.of(context).colorTheme.paper.primary,
      builder: (_) => InsightRejectForm(
        rule: rule,
        onSubmit: (code, reason) =>
            setState(() => _drafts[rule.question] = InsightDraft(
                  InsightDecision.rejected,
                  reasonCode: code,
                  reason: reason,
                )),
      ),
    );
  }

  /// Sends the answers one by one. When one fails, those before it are saved
  /// and the rest stay chosen, so Submit can be tapped again.
  Future<void> _submit() async {
    final brief = _brief;
    if (brief == null || _sending) return;
    setState(() => _sending = true);
    InsightsException? failure;
    var answeredBefore = false;
    for (final rule in brief.rules) {
      final draft = _draftOf(rule);
      if (rule.decision != null || draft == null) continue;
      try {
        await widget.repository.decide(
          rule.insightId,
          draft.decision,
          reasonCode: draft.reasonCode,
          reason: draft.reason,
        );
      } on InsightsException catch (error) {
        if (error.code == InsightsException.alreadyDecided) {
          // Answered on another phone: that answer is loaded below.
          answeredBefore = true;
          continue;
        }
        failure = error;
        break;
      }
      if (!mounted) return;
      setState(() => _brief = _brief?.answered(rule.insightId, draft.decision));
    }
    if (!mounted) return;
    if (failure == null) _drafts.clear();
    if (failure == null || answeredBefore) await _load();
    if (!mounted) return;
    setState(() => _sending = false);
    if (failure != null) {
      Toast.showToast(context,
          message: _saveError(failure), type: ToastType.error);
    } else if (answeredBefore) {
      _toast(i18.insights.alreadyDecided, ToastType.error);
    } else {
      _showSubmitted();
    }
  }

  void _showSubmitted() => showCustomPopup(
        context: context,
        builder: (popupContext) => Popup(
          type: PopUpType.alert,
          titleIcon: Icon(
            Icons.check_circle,
            size: spacer12,
            color: Theme.of(context).colorTheme.alert.success,
          ),
          title: localizations.translate(i18.insights.reviewSubmitted),
          description:
              localizations.translate(i18.insights.reviewSubmittedDescription),
          onOutsideTap: () => Navigator.of(popupContext).pop(),
          onCrossTap: () => Navigator.of(popupContext).pop(),
          actions: [
            DigitButton(
              label: localizations.translate(i18.common.coreCommonOk),
              type: DigitButtonType.primary,
              size: DigitButtonSize.large,
              onPressed: () => Navigator.of(popupContext).pop(),
            ),
          ],
        ),
      );

  Future<void> _confirmLeave() async {
    final leave = await showCustomPopup(
      context: context,
      builder: (popupContext) => Popup(
        title: localizations.translate(i18.insights.leaveTitle),
        description: localizations.translate(i18.insights.leaveDescription),
        type: PopUpType.simple,
        onOutsideTap: () => Navigator.of(popupContext).pop(false),
        onCrossTap: () => Navigator.of(popupContext).pop(false),
        actions: [
          DigitButton(
            label: localizations.translate(i18.insights.stay),
            type: DigitButtonType.primary,
            size: DigitButtonSize.large,
            onPressed: () => Navigator.of(popupContext).pop(false),
          ),
          DigitButton(
            label: localizations.translate(i18.insights.leave),
            type: DigitButtonType.secondary,
            size: DigitButtonSize.large,
            onPressed: () => Navigator.of(popupContext).pop(true),
          ),
        ],
      ),
    );
    if (leave == true && mounted) Navigator.of(context).pop();
  }

  void _toast(String code, ToastType type) {
    if (!mounted) return;
    Toast.showToast(context,
        message: localizations.translate(code), type: type);
  }

  String _saveError(InsightsException error) =>
      localizations.translate(_accessError(error) ?? i18.insights.saveFailed);

  String? _accessError(InsightsException error) {
    switch (error.code) {
      case InsightsException.unauthorized:
        return i18.insights.loginNeeded;
      case InsightsException.forbidden:
        return i18.insights.noAccess;
      case InsightsException.boundaryNotFound:
        return i18.insights.boundaryNotFound;
      case InsightsException.noBoundary:
        return i18.insights.noBoundary;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final brief = _brief;

    return PopScope(
      canPop: !_hasDrafts && !_sending,
      onPopInvoked: (didPop) {
        if (!didPop && !_sending) _confirmLeave();
      },
      child: Scaffold(
        backgroundColor: Theme.of(context).colorTheme.generic.background,
        // Gone once every answer is saved, also when the page is opened again.
        bottomNavigationBar:
            brief != null && brief.rules.any((rule) => rule.decision == null)
                ? _buildSubmitBar(brief)
                : null,
        body: ScrollableContent(
          header: const BackNavigationHelpHeaderWidget(showHelp: false),
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(
                spacer4,
                spacer4,
                spacer4,
                spacer6,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: _buildContent(context),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Decisions that are left: cards that ask the same thing count once.
  int _left(InsightsBrief brief) => brief.rules
      .where((rule) => rule.decision == null && _draftOf(rule) == null)
      .map((rule) => rule.question)
      .toSet()
      .length;

  Widget _buildSubmitBar(InsightsBrief brief) {
    final total = brief.rules.map((rule) => rule.question).toSet().length;
    return InsightSubmitBar(
      done: total - _left(brief),
      total: total,
      sending: _sending,
      onSubmit: _submit,
    );
  }

  List<Widget> _buildContent(BuildContext context) {
    final brief = _brief;
    final error = _error;
    if (brief == null && error == null) {
      return const [
        Padding(
          padding: EdgeInsets.all(spacer8),
          child: Center(child: CircularProgressIndicator()),
        ),
      ];
    }
    if (brief == null) {
      return [
        _Message(
          icon: Icons.cloud_off,
          title: localizations
              .translate(_accessError(error!) ?? i18.insights.loadFailed),
        ),
        _retryButton(),
      ];
    }
    return [
      _buildHeader(context, brief),
      if (!brief.isReady) ...[
        _Message(
          icon: Icons.schedule,
          title: localizations.translate(i18.insights.notReadyTitle),
          description:
              localizations.translate(i18.insights.notReadyDescription),
        ),
        _retryButton(),
      ] else if (brief.cards.isEmpty)
        _Message(
          icon: Icons.check_circle_outline,
          success: true,
          title: localizations.translate(i18.insights.emptyTitle),
          description: localizations.translate(i18.insights.emptyDescription),
        )
      else
        ..._buildCards(brief.cards),
    ];
  }

  /// The most severe first; within a severity, the order of the API.
  List<Widget> _buildCards(List<InsightCard> cards) {
    // After a reload the chosen severity may be gone: then show all.
    final filter =
        cards.any((card) => card.severity == _filter) ? _filter : null;
    return [
      const SizedBox(height: spacer3),
      InsightFilters(
        cards: cards,
        selected: filter,
        onSelected: (severity) => setState(() => _filter = severity),
      ),
      for (final severity in InsightSeverity.values)
        if (filter == null || filter == severity)
          for (final card in cards.where((card) => card.severity == severity))
            InsightCardView(
              key: ValueKey(card.id),
              card: card,
              draftOf: _draftOf,
              enabled: !_sending,
              onAccept: _accept,
              onReject: _reject,
            ),
    ];
  }

  Widget _buildHeader(BuildContext context, InsightsBrief brief) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final generatedAt = brief.generatedAt;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          localizations.translate(i18.insights.title),
          style: textTheme.headingXl.copyWith(
            color: theme.colorTheme.primary.primary2,
          ),
        ),
        const SizedBox(height: spacer2),
        Text(
          [
            if (widget.place.isNotEmpty) widget.place,
            if (brief.isReady)
              fillInsightsText(
                localizations.translate(i18.insights.day),
                {'day': '${brief.campaignDay}'},
              ),
            if (generatedAt != null)
              fillInsightsText(
                localizations.translate(i18.insights.generatedAt),
                // With the date: before today's run the API gives the list
                // of the day before.
                {'time': DateFormat('d MMM, HH:mm').format(generatedAt)},
              ),
          ].join(' · '),
          style: textTheme.bodyS.copyWith(
            color: theme.colorTheme.text.secondary,
          ),
        ),
        if (brief.cards.isNotEmpty) ...[
          const SizedBox(height: spacer4),
          Text(
            switch (_left(brief)) {
              0 => localizations.translate(i18.insights.allAnswered),
              1 => localizations.translate(i18.insights.oneToDecide),
              final left => fillInsightsText(
                  localizations.translate(i18.insights.toDecide),
                  {'count': '$left'},
                ),
            },
            style: textTheme.headingS.copyWith(
              color: theme.colorTheme.text.primary,
            ),
          ),
        ],
        if (brief.isSample) ...[
          const SizedBox(height: spacer2),
          Tag(
            label: localizations.translate(i18.insights.sampleData),
            type: TagType.monochrome,
          ),
        ],
      ],
    );
  }

  Widget _retryButton() => DigitButton(
        label: localizations.translate(i18.common.coreCommonRetry),
        type: DigitButtonType.secondary,
        size: DigitButtonSize.large,
        mainAxisSize: MainAxisSize.max,
        onPressed: _retry,
      );
}

/// Centred icon, title and optional line, for empty and finished states.
class _Message extends StatelessWidget {
  final IconData icon;
  final String title;
  final String? description;
  final bool success;

  const _Message({
    required this.icon,
    required this.title,
    this.description,
    this.success = false,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: spacer10),
      child: Column(
        children: [
          Icon(
            icon,
            size: spacer12,
            color: success
                ? theme.colorTheme.alert.success
                : theme.colorTheme.text.disabled,
          ),
          const SizedBox(height: spacer3),
          Text(
            title,
            style: textTheme.bodyL.copyWith(
              fontWeight: FontWeight.w700,
              color: theme.colorTheme.text.primary,
            ),
            textAlign: TextAlign.center,
          ),
          if (description != null && description!.isNotEmpty) ...[
            const SizedBox(height: spacer1),
            Text(
              description!,
              style: textTheme.bodyS.copyWith(
                color: theme.colorTheme.text.secondary,
              ),
              textAlign: TextAlign.center,
            ),
          ],
        ],
      ),
    );
  }
}
