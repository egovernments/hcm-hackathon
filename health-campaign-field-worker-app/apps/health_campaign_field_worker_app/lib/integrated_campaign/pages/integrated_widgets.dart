import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/ComponentTheme/back_button_theme.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:digit_ui_components/widgets/atoms/digit_back_button.dart';
import 'package:flutter/material.dart';

/// The "Back" link at the top of a screen, as on the app's other screens.
class IntegratedBackHeader extends StatelessWidget {
  const IntegratedBackHeader({super.key, required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Padding(
      padding: const EdgeInsets.fromLTRB(spacer4, spacer4, spacer4, spacer2),
      child: Row(
        children: [
          Tooltip(
            message: MaterialLocalizations.of(context).backButtonTooltip,
            child: DigitBackButton(
              digitBackButtonThemeData:
                  const DigitBackButtonThemeData().copyWith(
                context: context,
                backDigitButtonIcon: Icon(
                  Icons.arrow_left,
                  size: theme.spacerTheme.spacer5,
                  color: theme.colorTheme.primary.primary2,
                ),
              ),
              handleBack: () => Navigator.of(context).maybePop(),
              label: label,
            ),
          ),
        ],
      ),
    );
  }
}

/// A small coloured label, such as "2 due".
class IntegratedTag extends StatelessWidget {
  const IntegratedTag(this.text, this.color, {super.key});

  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: spacer2, vertical: 2),
      decoration: BoxDecoration(
        color: color.withOpacity(0.1),
        border: Border.all(color: color),
        borderRadius: BorderRadius.circular(spacer1),
      ),
      child: Text(
        text,
        style: Theme.of(context)
            .digitTextTheme(context)
            .bodyXS
            .copyWith(color: color),
      ),
    );
  }
}

/// A two-state choice, such as a list filter.
class IntegratedChoice extends StatelessWidget {
  const IntegratedChoice({
    super.key,
    required this.label,
    required this.selected,
    required this.onSelected,
  });

  final String label;
  final bool selected;
  final VoidCallback onSelected;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final color = selected
        ? theme.colorTheme.primary.primary1
        : theme.colorTheme.generic.inputBorder;

    return InkWell(
      onTap: onSelected,
      child: Container(
        padding: const EdgeInsets.symmetric(
          horizontal: spacer3,
          vertical: spacer1 + 2,
        ),
        decoration: BoxDecoration(
          color: selected
              ? theme.colorTheme.primary.primaryBg
              : theme.colorTheme.paper.primary,
          border: Border.all(color: color),
          borderRadius: BorderRadius.circular(spacer1),
        ),
        child: Text(
          label,
          style: theme.digitTextTheme(context).bodyS.copyWith(
                color: selected
                    ? theme.colorTheme.primary.primary1
                    : theme.colorTheme.text.primary,
                fontWeight: selected ? FontWeight.w700 : FontWeight.w400,
              ),
        ),
      ),
    );
  }
}

/// The icon and colour that show how far one delivery has got.
enum IntegratedMark { live, done, waiting, closed, needsInfo }

extension IntegratedMarkLook on IntegratedMark {
  IconData get icon => switch (this) {
        IntegratedMark.live => Icons.medical_services_outlined,
        IntegratedMark.done => Icons.check_circle,
        IntegratedMark.waiting => Icons.schedule,
        IntegratedMark.closed => Icons.lock_outline,
        IntegratedMark.needsInfo => Icons.help_outline,
      };

  Color color(ThemeData theme) => switch (this) {
        IntegratedMark.live => theme.colorTheme.primary.primary1,
        IntegratedMark.done => theme.colorTheme.alert.success,
        IntegratedMark.waiting => theme.colorTheme.alert.warning,
        IntegratedMark.closed => theme.colorTheme.text.secondary,
        IntegratedMark.needsInfo => theme.colorTheme.alert.error,
      };
}
