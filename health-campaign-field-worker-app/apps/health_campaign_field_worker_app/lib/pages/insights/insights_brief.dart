import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:digit_ui_components/widgets/atoms/digit_tag.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:uuid/uuid.dart';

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
  String? _busyInsightId;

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

  /// Returns what went wrong, or null when nothing is left to do.
  Future<String?> _decide(
    InsightRule rule,
    InsightDecision decision, {
    InsightRejectReason? reasonCode,
    String? reason,
  }) async {
    try {
      await widget.repository.decide(
        rule.insightId,
        decision,
        reasonCode: reasonCode,
        reason: reason,
      );
    } on InsightsException catch (error) {
      if (error.code != InsightsException.alreadyDecided) {
        return _saveError(error);
      }
      // Answered on another phone: show that answer.
      await _load();
      _toast(i18.insights.alreadyDecided, ToastType.error);
      return null;
    }
    if (!mounted) return null;
    setState(() => _brief = _brief?.answered(rule.insightId, decision));
    _toast(
      decision == InsightDecision.accepted
          ? i18.insights.acceptedToast
          : i18.insights.rejectedToast,
      ToastType.success,
    );
    // The answer counts for every card with this version of the rule.
    await _load();
    return null;
  }

  Future<void> _accept(InsightRule rule) async {
    if (_busyInsightId != null) return;
    setState(() => _busyInsightId = rule.insightId);
    final error = await _decide(rule, InsightDecision.accepted);
    if (!mounted) return;
    setState(() => _busyInsightId = null);
    if (error != null) {
      Toast.showToast(context, message: error, type: ToastType.error);
    }
  }

  void _openReject(InsightRule rule) => _openForm(
        InsightRejectForm(
          rule: rule,
          onSubmit: (code, reason) => _decide(
            rule,
            InsightDecision.rejected,
            reasonCode: code,
            reason: reason,
          ),
        ),
      );

  void _openSuggest(InsightRule rule) {
    // The same words sent again after a lost answer keep their id, so the
    // API saves them once.
    var id = '';
    var sent = '';
    _openForm(
      InsightSuggestForm(
        rule: rule,
        onSubmit: (suggestion) async {
          if (suggestion != sent) id = const Uuid().v4();
          sent = suggestion;
          try {
            await widget.repository.suggest(
              id: id,
              insightId: rule.insightId,
              suggestion: suggestion,
            );
          } on InsightsException catch (error) {
            return _saveError(error);
          }
          _toast(i18.insights.suggestedToast, ToastType.success);
          return null;
        },
      ),
    );
  }

  void _openForm(Widget form) => showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        showDragHandle: true,
        backgroundColor: Theme.of(context).colorTheme.paper.primary,
        builder: (_) => form,
      );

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
    return Scaffold(
      backgroundColor: Theme.of(context).colorTheme.generic.background,
      body: ScrollableContent(
        header: const BackNavigationHelpHeaderWidget(showHelp: false),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(
              spacer4,
              spacer2,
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
        for (final severity in InsightSeverity.values)
          ..._buildSection(
            severity,
            brief.cards.where((card) => card.severity == severity).toList(),
          ),
    ];
  }

  List<Widget> _buildSection(
      InsightSeverity severity, List<InsightCard> cards) {
    if (cards.isEmpty) return const [];
    return [
      InsightSectionHeader(severity: severity, count: cards.length),
      for (final card in cards)
        InsightCardView(
          key: ValueKey(card.id),
          card: card,
          busyInsightId: _busyInsightId,
          onAccept: _accept,
          onReject: _openReject,
          onSuggest: _openSuggest,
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
        const SizedBox(height: spacer1),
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
          const SizedBox(height: spacer1),
          Text(
            brief.unanswered == 0
                ? localizations.translate(i18.insights.allAnswered)
                : fillInsightsText(
                    localizations.translate(i18.insights.toAnswer),
                    {'count': '${brief.unanswered}'},
                  ),
            style: textTheme.bodyS.copyWith(
              color: theme.colorTheme.text.primary,
              fontWeight: FontWeight.w700,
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
