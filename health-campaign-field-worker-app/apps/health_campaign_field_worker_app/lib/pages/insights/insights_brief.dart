import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:digit_ui_components/theme/ComponentTheme/digit_tab_bar_theme.dart';
import 'package:digit_ui_components/widgets/atoms/digit_tab.dart';
import 'package:digit_ui_components/widgets/atoms/digit_tag.dart';
import 'package:digit_ui_components/widgets/molecules/show_pop_up.dart';
import 'package:flutter/material.dart';

import '../../data/insights/insights_repository.dart';
import '../../models/insights/insight_models.dart';
import '../../utils/i18_key_constants.dart' as i18;
import '../../widgets/header/back_navigation_help_header.dart';
import '../../widgets/insights/insight_widgets.dart';
import '../../widgets/localized.dart';

/// Supervisor insights brief: tonight's next best actions for the CS,
/// grouped by severity, each accepted or rejected before the meeting.
///
/// Opened from the home tile today; the INSIGHTS push notification handler
/// will open the same page once the daily run sends it.
class InsightsBriefPage extends LocalizedStatefulWidget {
  final InsightsRepository? repository;

  const InsightsBriefPage({super.key, super.appLocalizations, this.repository});

  @override
  State<InsightsBriefPage> createState() => _InsightsBriefPageState();
}

class _InsightsBriefPageState extends LocalizedState<InsightsBriefPage> {
  late final InsightsRepository _repository =
      widget.repository ?? SampleInsightsRepository();
  late Future<InsightsBrief> _briefFuture = _repository.fetchBrief();

  /// Latest decision per recommendation id. The repository keeps the full
  /// append-only log; the page only needs the one that counts.
  final Map<String, InsightDecision> _decisions = {};
  int _tab = 0;

  Future<void> _record(
    InsightRecommendation recommendation,
    InsightDecisionStatus status, {
    String? alternative,
    String? reason,
  }) async {
    final decision = InsightDecision(
      recommendationId: recommendation.id,
      rulesetVersion: recommendation.rulesetVersion,
      status: status,
      decidedAt: DateTime.now(),
      alternative: alternative,
      reason: reason,
    );
    await _repository.saveDecision(decision);
    if (!mounted) return;

    setState(() {
      if (status == InsightDecisionStatus.withdrawn) {
        _decisions.remove(recommendation.id);
      } else {
        _decisions[recommendation.id] = decision;
      }
    });

    if (status == InsightDecisionStatus.withdrawn) return;
    Toast.showToast(
      context,
      message: localizations.translate(
        status == InsightDecisionStatus.accepted
            ? i18.insights.acceptedToast
            : i18.insights.rejectedToast,
      ),
      type: ToastType.success,
    );
  }

  void _accept(InsightRecommendation recommendation) =>
      _record(recommendation, InsightDecisionStatus.accepted);

  void _undo(InsightRecommendation recommendation) =>
      _record(recommendation, InsightDecisionStatus.withdrawn);

  void _openRejectDialog(InsightRecommendation recommendation) {
    showCustomPopup(
      context: context,
      builder: (popupContext) => InsightRejectForm(
        recommendation: recommendation,
        onSubmit: (alternative, reason) {
          Navigator.of(popupContext).pop();
          _record(
            recommendation,
            InsightDecisionStatus.rejected,
            alternative: alternative,
            reason: reason,
          );
        },
      ),
    );
  }

  void _openDetail(InsightsBrief brief, InsightRecommendation recommendation) {
    final colors = Theme.of(context).colorTheme;

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      backgroundColor: colors.paper.primary,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(radius4)),
      ),
      builder: (sheetContext) {
        // Every button closes the sheet first, so the list underneath is
        // what shows the result.
        void closeThen(VoidCallback action) {
          Navigator.of(sheetContext).pop();
          action();
        }

        return InsightDetailSheet(
          recommendation: recommendation,
          decision: _decisions[recommendation.id],
          generatedAt: brief.generatedAt,
          onAccept: () => closeThen(() => _accept(recommendation)),
          onReject: () => closeThen(() => _openRejectDialog(recommendation)),
          onUndo: () => closeThen(() => _undo(recommendation)),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    const header = BackNavigationHelpHeaderWidget(showHelp: false);

    return Scaffold(
      backgroundColor: theme.colorTheme.generic.background,
      body: FutureBuilder<InsightsBrief>(
        future: _briefFuture,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const ScrollableContent(
              header: header,
              children: [
                Padding(
                  padding: EdgeInsets.all(spacer8),
                  child: Center(child: CircularProgressIndicator()),
                ),
              ],
            );
          }

          if (snapshot.hasError || snapshot.data == null) {
            return ScrollableContent(
              header: header,
              children: [
                _Message(
                  icon: Icons.cloud_off,
                  title: localizations.translate(i18.insights.loadFailed),
                  description: '${snapshot.error ?? ''}',
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: spacer4),
                  child: DigitButton(
                    label: localizations.translate(i18.common.coreCommonRetry),
                    type: DigitButtonType.secondary,
                    size: DigitButtonSize.large,
                    mainAxisSize: MainAxisSize.max,
                    onPressed: () => setState(
                      () => _briefFuture = _repository.fetchBrief(),
                    ),
                  ),
                ),
              ],
            );
          }

          return ScrollableContent(
            header: header,
            children: _buildBrief(context, snapshot.data!),
          );
        },
      ),
    );
  }

  List<Widget> _buildBrief(BuildContext context, InsightsBrief brief) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);

    final ranked = [...brief.recommendations]..sort((a, b) {
        final bySeverity = a.severity.index.compareTo(b.severity.index);
        if (bySeverity != 0) return bySeverity;
        // Within a severity, repeat problems first.
        return b.daysFlagged.compareTo(a.daysFlagged);
      });
    final pending =
        ranked.where((r) => !_decisions.containsKey(r.id)).toList();
    final done = ranked.where((r) => _decisions.containsKey(r.id)).toList()
      ..sort((a, b) =>
          _decisions[b.id]!.decidedAt.compareTo(_decisions[a.id]!.decidedAt));

    InsightRow row(InsightRecommendation r) => InsightRow(
          key: ValueKey(r.id),
          recommendation: r,
          decision: _decisions[r.id],
          onOpen: () => _openDetail(brief, r),
          onAccept: () => _accept(r),
          onReject: () => _openRejectDialog(r),
          onUndo: () => _undo(r),
        );

    final meeting = formatInsightsTime(brief.meetingAt);

    return [
      Padding(
        padding: const EdgeInsets.fromLTRB(spacer4, spacer2, spacer4, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              localizations.translate(i18.insights.title),
              style: textTheme.headingXl.copyWith(
                color: theme.colorTheme.primary.primary2,
              ),
            ),
            const SizedBox(height: spacer1),
            Row(
              children: [
                Expanded(
                  child: Text(
                    [
                      brief.healthFacility,
                      fillInsightsText(
                        localizations.translate(i18.insights.day),
                        {'day': '${brief.campaignDay}'},
                      ),
                      fillInsightsText(
                        localizations.translate(i18.insights.meetingAt),
                        {'time': meeting},
                      ),
                    ].join(' · '),
                    style: textTheme.bodyS.copyWith(
                      color: theme.colorTheme.text.secondary,
                    ),
                  ),
                ),
                if (brief.isSample)
                  Tag(
                    label: localizations.translate(i18.insights.sampleData),
                    type: TagType.monochrome,
                  ),
              ],
            ),
            const SizedBox(height: spacer4),
            // DigitTabBar sizes tabs from the screen width; give it the
            // width inside the page padding. (No LayoutBuilder: the
            // ScrollableContent around this asks for intrinsic sizes.)
            Builder(
              builder: (context) => DigitTabBar(
                tabBarThemeData:
                    DigitTabBarThemeData.defaultTheme(context).copyWith(
                  tabWidth:
                      (MediaQuery.of(context).size.width - 2 * spacer4) / 2,
                ),
                tabs: [
                  fillInsightsText(
                    localizations.translate(i18.insights.tabToReview),
                    {'count': '${pending.length}'},
                  ),
                  fillInsightsText(
                    localizations.translate(i18.insights.tabDone),
                    {'count': '${done.length}'},
                  ),
                ],
                initialIndex: _tab,
                onTabSelected: (index) => setState(() => _tab = index),
              ),
            ),
          ],
        ),
      ),
      Padding(
        padding: const EdgeInsets.fromLTRB(spacer4, 0, spacer4, spacer6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: _tab == 0
              ? _buildToReview(ranked, pending, row, meeting)
              : _buildDone(done, row),
        ),
      ),
    ];
  }

  List<Widget> _buildToReview(
    List<InsightRecommendation> all,
    List<InsightRecommendation> pending,
    InsightRow Function(InsightRecommendation) row,
    String meeting,
  ) {
    if (all.isEmpty) {
      return [
        _Message(
          icon: Icons.check_circle_outline,
          title: localizations.translate(i18.insights.emptyTitle),
          description: localizations.translate(i18.insights.emptyDescription),
        ),
      ];
    }
    if (pending.isEmpty) {
      return [
        _Message(
          icon: Icons.check_circle,
          success: true,
          title: localizations.translate(i18.insights.allReviewedTitle),
          description: fillInsightsText(
            localizations.translate(i18.insights.allReviewedDescription),
            {'time': meeting},
          ),
        ),
      ];
    }

    return [
      for (final severity in InsightSeverity.values)
        if (pending.any((r) => r.severity == severity)) ...[
          InsightSectionHeader(
            severity: severity,
            count: pending.where((r) => r.severity == severity).length,
          ),
          InsightGroup(
            rows: [
              for (final r in pending.where((r) => r.severity == severity))
                row(r),
            ],
          ),
        ],
    ];
  }

  List<Widget> _buildDone(
    List<InsightRecommendation> done,
    InsightRow Function(InsightRecommendation) row,
  ) {
    if (done.isEmpty) {
      return [
        _Message(
          icon: Icons.inbox_outlined,
          title: localizations.translate(i18.insights.noneDone),
        ),
      ];
    }
    return [
      const SizedBox(height: spacer5),
      InsightGroup(rows: [for (final r in done) row(r)]),
    ];
  }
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
