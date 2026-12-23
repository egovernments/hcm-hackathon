// The screens a worker passes before the integrated visit: login, project,
// village and home. Used only to record the demo videos.
//
// They are look-alikes: built from the app's own theme and components and laid
// out like `lib/pages/login.dart`, `project_selection.dart`,
// `boundary_selection.dart` and `home.dart`, but with no server, no login
// check and no phone database behind them. The real pages need the whole app
// (blocs, Isar, drift, router), which cannot start in a test run.
import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:digit_ui_components/widgets/atoms/pop_up_card.dart';
import 'package:digit_ui_components/widgets/molecules/digit_card.dart';
import 'package:flutter/material.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config_store.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_merge.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_strings.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/pages/integrated_widgets.dart';
import 'package:health_campaign_field_worker_app/widgets/home/home_item_card.dart';

/// One project assigned to the worker, and the village it covers.
class FlowProject {
  const FlowProject({
    required this.id,
    required this.name,
    required this.villageCode,
    required this.villageName,
    this.district = 'Sitapur',
    this.block = 'Biswan',
    this.villageLabel = 'Village',
    this.sourceIds = const [],
  });

  final String id;
  final String name;
  final String villageCode;
  final String villageName;
  final String district;
  final String block;

  /// What the lowest level is called, such as Village or Ward.
  final String villageLabel;

  /// For a campaign merged on the phone: the projects it was made from.
  final List<String> sourceIds;

  MergeSource get asSource => MergeSource(
        projectId: id,
        name: name,
        boundaryCode: villageCode,
        boundaryName: villageName,
      );
}

class FlowShell extends StatelessWidget {
  const FlowShell({
    super.key,
    required this.projects,
    required this.onDownload,
    required this.onOpenVisit,
    this.onMerge,
    this.showBoundary = true,
  });

  /// False leaves the "Select the Boundary" screen out: the project's own
  /// village is used and home opens right after the download.
  final bool showBoundary;

  final List<FlowProject> projects;

  /// Downloads the project's data. The sync pop-up stays until it completes.
  final Future<void> Function(FlowProject project) onDownload;

  /// Opens the integrated visit for the project's village.
  final Future<void> Function(BuildContext context, FlowProject project)
      onOpenVisit;

  /// When set, campaigns of the same locality are also listed merged.
  /// Downloads those campaigns, merges them on the phone and returns the
  /// merged one.
  final Future<FlowProject> Function(List<FlowProject> selected)? onMerge;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: DigitExtendedTheme.instance.getLightTheme(),
      home: _LoginScreen(shell: this),
    );
  }
}

Widget _heading(BuildContext context, String text) {
  final theme = Theme.of(context);

  return Text(
    text,
    style: theme
        .digitTextTheme(context)
        .headingXl
        .copyWith(color: theme.colorTheme.primary.primary2),
  );
}

/// The row at the top of the project and village screens: Logout and Help.
class _LogoutHelpHeader extends StatelessWidget {
  const _LogoutHelpHeader();

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(spacer4, spacer4, spacer4, 0),
      child: Row(
        children: [
          DigitButton(
            capitalizeLetters: false,
            onPressed: () {},
            prefixIcon: Icons.logout_outlined,
            label: 'Logout',
            type: DigitButtonType.tertiary,
            size: DigitButtonSize.medium,
          ),
          const Spacer(),
          DigitButton(
            isDisabled: true,
            label: 'Help',
            type: DigitButtonType.tertiary,
            size: DigitButtonSize.medium,
            suffixIcon: Icons.help_outline_outlined,
            onPressed: () {},
          ),
        ],
      ),
    );
  }
}

class _LoginScreen extends StatefulWidget {
  const _LoginScreen({required this.shell});

  final FlowShell shell;

  @override
  State<_LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<_LoginScreen> {
  String _user = '';
  String _password = '';

  Future<void> _login() async {
    if (_user.trim().isEmpty || _password.isEmpty) return;
    FocusManager.instance.primaryFocus?.unfocus();
    final navigator = Navigator.of(context);
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => const Center(child: CircularProgressIndicator()),
    );
    await Future<void>.delayed(const Duration(milliseconds: 900));
    navigator.pop();
    navigator.pushReplacement(
      MaterialPageRoute<void>(
        builder: (_) => _ProjectScreen(shell: widget.shell),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Scaffold(
      appBar: AppBar(
        foregroundColor: theme.colorTheme.paper.primary,
        backgroundColor: theme.colorTheme.primary.primary2,
      ),
      body: ScrollableContent(
        children: [
          DigitCard(
            margin: const EdgeInsets.all(spacer2),
            children: [
              _heading(context, 'Login'),
              LabeledField(
                label: 'User Name',
                capitalizedFirstLetter: false,
                isRequired: true,
                child: DigitTextFormInput(
                  key: const Key('login-user'),
                  keyboardType: TextInputType.text,
                  initialValue: '',
                  onChange: (value) => _user = value,
                ),
              ),
              LabeledField(
                label: 'Password',
                isRequired: true,
                child: DigitPasswordFormInput(
                  key: const Key('login-password'),
                  initialValue: '',
                  onChange: (value) => _password = value,
                  keyboardType: TextInputType.text,
                ),
              ),
              DigitButton(
                key: const Key('login-submit'),
                label: 'Login',
                type: DigitButtonType.primary,
                onPressed: _login,
                size: DigitButtonSize.large,
                mainAxisSize: MainAxisSize.max,
              ),
              DigitButton(
                label: 'Forgot Password?',
                capitalizeLetters: false,
                mainAxisSize: MainAxisSize.max,
                type: DigitButtonType.tertiary,
                size: DigitButtonSize.medium,
                onPressed: () {},
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _ProjectScreen extends StatelessWidget {
  const _ProjectScreen({required this.shell});

  final FlowShell shell;

  Future<void> _select(
    BuildContext context,
    FlowProject project, {
    List<FlowProject>? merge,
  }) async {
    final navigator = Navigator.of(context);
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) {
        final theme = Theme.of(dialogContext);

        return Popup(
          type: PopUpType.simple,
          title: '',
          additionalWidgets: [
            Center(
              child: SizedBox(
                width: spacer12,
                height: spacer12,
                child: CircularProgressIndicator(
                  color: theme.colorTheme.primary.primary1,
                ),
              ),
            ),
            const SizedBox(height: spacer4),
            Center(
              child: Text(
                'Sync in Progress',
                style: theme
                    .digitTextTheme(dialogContext)
                    .headingM
                    .copyWith(color: theme.colorTheme.primary.primary2),
              ),
            ),
            const SizedBox(height: spacer2),
            Center(
              child: Text(
                merge == null
                    ? 'Downloading project data'
                    : 'Downloading ${merge.length} campaigns and merging their tasks',
                textAlign: TextAlign.center,
                style: theme.digitTextTheme(dialogContext).bodyS,
              ),
            ),
          ],
        );
      },
    );
    if (merge == null) {
      await shell.onDownload(project);
    } else {
      project = await shell.onMerge!(merge);
    }
    navigator.pop();
    navigator.pushReplacement(
      MaterialPageRoute<void>(
        builder: (_) => shell.showBoundary
            ? _VillageScreen(shell: shell, project: project)
            : _HomeFrame(shell: shell, project: project),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final headingStyle = theme
        .digitTextTheme(context)
        .headingM
        .copyWith(color: theme.colorTheme.primary.primary2);

    return Scaffold(
      body: SafeArea(
        child: ScrollableContent(
          header: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const _LogoutHelpHeader(),
              Padding(
                padding: const EdgeInsets.all(spacer4),
                child: _heading(context, 'Select Project'),
              ),
            ],
          ),
          children: [
            for (final entry in _entries())
              Padding(
                padding: const EdgeInsets.all(spacer2),
                child: InkWell(
                  key: Key(entry.merged == null
                      ? 'project-${entry.project.id}'
                      : 'project-merged-${entry.project.villageCode}'),
                  onTap: () =>
                      _select(context, entry.project, merge: entry.merged),
                  child: DigitCard(
                    spacing: spacer3,
                    children: [
                      Row(
                        children: [
                          Icon(
                            entry.merged == null
                                ? Icons.article
                                : Icons.merge_type,
                            size: (headingStyle.fontSize ?? spacer5) + spacer1,
                            color: theme.colorTheme.primary.primary1,
                          ),
                          const SizedBox(width: spacer2),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  entry.merged == null
                                      ? entry.project.name
                                      : entry.merged!
                                          .map((p) => p.name)
                                          .join(' + '),
                                  maxLines: 3,
                                  overflow: TextOverflow.ellipsis,
                                  style: headingStyle,
                                ),
                                if (shell.onMerge != null) ...[
                                  const SizedBox(height: spacer1),
                                  Row(
                                    children: [
                                      Icon(
                                        Icons.location_on,
                                        size: spacer4,
                                        color: theme.colorTheme.text.secondary,
                                      ),
                                      const SizedBox(width: spacer1),
                                      Text(
                                        entry.project.villageName,
                                        style: theme
                                            .digitTextTheme(context)
                                            .bodyS
                                            .copyWith(
                                              color: theme
                                                  .colorTheme.text.secondary,
                                            ),
                                      ),
                                      if (entry.merged != null) ...[
                                        const SizedBox(width: spacer2),
                                        IntegratedTag(
                                          const IntegratedStrings()(
                                            'INTEGRATED_MERGED_TAG',
                                            {'n': entry.merged!.length},
                                          ),
                                          theme.colorTheme.alert.success,
                                        ),
                                      ],
                                    ],
                                  ),
                                ],
                              ],
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  /// The assigned projects and, below the campaigns of a shared locality,
  /// one more entry that holds them merged.
  List<({FlowProject project, List<FlowProject>? merged})> _entries() {
    final groups = shell.onMerge == null
        ? const <List<MergeSource>>[]
        : IntegratedMerge.groups([for (final p in shell.projects) p.asSource]);
    final entries = <({FlowProject project, List<FlowProject>? merged})>[];
    for (final project in shell.projects) {
      entries.add((project: project, merged: null));
      for (final group in groups) {
        if (group.last.projectId != project.id) continue;
        final ids = {for (final source in group) source.projectId};
        final members = [
          for (final p in shell.projects)
            if (ids.contains(p.id)) p,
        ];
        entries.add((project: members.first, merged: members));
      }
    }

    return entries;
  }
}

class _VillageScreen extends StatefulWidget {
  const _VillageScreen({required this.shell, required this.project});

  final FlowShell shell;
  final FlowProject project;

  @override
  State<_VillageScreen> createState() => _VillageScreenState();
}

class _VillageScreenState extends State<_VillageScreen> {
  bool _villageChosen = false;

  Widget _level(String label, String value, {Key? key, bool chosen = true}) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);

    return LabeledField(
      label: label,
      capitalizedFirstLetter: false,
      child: InkWell(
        key: key,
        onTap: chosen ? null : () => setState(() => _villageChosen = true),
        child: Container(
          height: spacer10,
          padding: const EdgeInsets.only(left: spacer3, right: spacer1),
          decoration: BoxDecoration(
            color: theme.colorTheme.paper.primary,
            border: Border.all(
              color: chosen
                  ? theme.colorTheme.generic.inputBorder
                  : theme.colorTheme.primary.primary1,
              width: chosen ? 1 : 1.5,
            ),
          ),
          child: Row(
            children: [
              Expanded(
                child: Text(chosen ? value : '', style: textTheme.bodyL),
              ),
              Icon(
                Icons.arrow_drop_down,
                color: theme.colorTheme.text.secondary,
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final project = widget.project;

    return Scaffold(
      body: SafeArea(
        child: ScrollableContent(
          header: const _LogoutHelpHeader(),
          footer: DigitCard(
            margin: const EdgeInsets.only(top: spacer2),
            children: [
              DigitButton(
                key: const Key('village-submit'),
                label: 'Submit',
                isDisabled: !_villageChosen,
                type: DigitButtonType.primary,
                size: DigitButtonSize.large,
                mainAxisSize: MainAxisSize.max,
                onPressed: () => Navigator.of(context).pushReplacement(
                  MaterialPageRoute<void>(
                    builder: (_) =>
                        _HomeFrame(shell: widget.shell, project: project),
                  ),
                ),
              ),
            ],
          ),
          children: [
            DigitCard(
              margin: const EdgeInsets.all(spacer2),
              children: [
                _heading(context, 'Select the Boundary'),
                _level('District', project.district),
                _level('Block', project.block),
                _level(
                  project.villageLabel,
                  project.villageName,
                  key: const Key('village-pick'),
                  chosen: _villageChosen,
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// The dark bar that stays on top of every screen after login, as the app's
/// own frame does. Screens open below it.
class _HomeFrame extends StatelessWidget {
  const _HomeFrame({required this.shell, required this.project});

  final FlowShell shell;
  final FlowProject project;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Scaffold(
      backgroundColor: theme.colorTheme.generic.background,
      appBar: AppBar(
        backgroundColor: theme.colorTheme.primary.primary2,
        foregroundColor: theme.colorTheme.paper.primary,
        leading: const Icon(Icons.menu),
      ),
      body: Navigator(
        onGenerateRoute: (_) => MaterialPageRoute<void>(
          builder: (_) => _HomeScreen(shell: shell, project: project),
        ),
      ),
    );
  }
}

class _HomeScreen extends StatelessWidget {
  const _HomeScreen({required this.shell, required this.project});

  final FlowShell shell;
  final FlowProject project;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // The same rule as the real home screen: the tile shows only when the
    // selected project came with integrated settings.
    final stored = IntegratedConfigStore.cached(project.id);
    final integrated = stored != null && stored.config.interventions.isNotEmpty;

    HomeItemCard tile(IconData icon, String label) => HomeItemCard(
          icon: icon,
          label: label,
          translateLabel: false,
          onPressed: () {},
        );

    final tiles = [
      if (integrated)
        HomeItemCard(
          key: const Key('integrated-visit-tile'),
          icon: Icons.diversity_1,
          label: const IntegratedStrings()(IntegratedStrings.homeTile),
          translateLabel: false,
          onPressed: () => shell.onOpenVisit(context, project),
        ),
      tile(Icons.all_inbox, 'Beneficiaries'),
      tile(Icons.announcement, 'View Reports'),
      tile(Icons.sync_alt, 'Sync Data'),
      tile(Icons.announcement, 'File Complaint'),
      tile(Icons.checklist, 'My Checklist'),
    ];

    return Scaffold(
      backgroundColor: theme.colorTheme.generic.background,
      body: ScrollableContent(
        header: const SizedBox(height: spacer4),
        slivers: [
          SliverPadding(
            padding: const EdgeInsets.all(spacer2),
            sliver: SliverGrid(
              delegate: SliverChildListDelegate(tiles),
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 3,
                childAspectRatio: 104 / 128,
                mainAxisSpacing: spacer3,
                crossAxisSpacing: spacer3,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
