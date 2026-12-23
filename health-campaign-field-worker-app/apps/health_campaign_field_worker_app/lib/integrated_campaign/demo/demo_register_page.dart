import 'package:digit_ui_components/digit_components.dart';
import 'package:digit_ui_components/theme/digit_extended_theme.dart';
import 'package:digit_ui_components/widgets/molecules/digit_card.dart';
import 'package:flutter/material.dart';

import '../pages/integrated_widgets.dart';

/// One person as typed into the preview's registration form.
class DemoPerson {
  const DemoPerson({
    required this.name,
    this.dateOfBirth,
    this.female,
    this.pregnant = false,
  });

  final String name;

  /// `dd/MM/yyyy`, or null when left blank.
  final String? dateOfBirth;

  /// Null when not answered.
  final bool? female;
  final bool pregnant;
}

class DemoFamily {
  const DemoFamily({required this.memberCount, required this.people});

  final int memberCount;

  /// The first person is the head of the family.
  final List<DemoPerson> people;
}

/// Which deliveries of the village each registration question decides.
class DemoQuestionUse {
  const DemoQuestionUse({
    this.dateOfBirth = const [],
    this.memberCount = const [],
    this.gender = const [],
    this.pregnant = const [],
  });

  final List<String> dateOfBirth;
  final List<String> memberCount;
  final List<String> gender;
  final List<String> pregnant;
}

/// Stands in for the app's registration form in the preview. It asks the
/// questions the eligibility rules read, and says under each question which
/// deliveries of this village it decides.
class DemoRegisterPage extends StatefulWidget {
  const DemoRegisterPage({super.key, required this.village, required this.use});

  final String village;
  final DemoQuestionUse use;

  @override
  State<DemoRegisterPage> createState() => _DemoRegisterPageState();
}

class _PersonDraft {
  final name = TextEditingController();
  final dob = TextEditingController();
  bool? female;
  bool pregnant = false;
}

class _DemoRegisterPageState extends State<DemoRegisterPage> {
  final _members = TextEditingController();
  final _people = [_PersonDraft()];

  String _decides(List<String> deliveries) => deliveries.isEmpty
      ? 'Not used for any delivery in this village'
      : 'Decides: ${deliveries.join(', ')}';

  void _save() {
    final people = [
      for (final draft in _people)
        if (draft.name.text.trim().isNotEmpty)
          DemoPerson(
            name: draft.name.text.trim(),
            dateOfBirth:
                draft.dob.text.trim().isEmpty ? null : draft.dob.text.trim(),
            female: draft.female,
            pregnant: draft.female == true && draft.pregnant,
          ),
    ];
    if (people.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Enter at least the head of the family')),
      );

      return;
    }
    Navigator.of(context).pop(
      DemoFamily(
        memberCount: int.tryParse(_members.text.trim()) ?? people.length,
        people: people,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final textTheme = theme.digitTextTheme(context);
    final use = widget.use;
    final border = OutlineInputBorder(
      borderRadius: BorderRadius.zero,
      borderSide: BorderSide(color: theme.colorTheme.generic.inputBorder),
    );

    Widget decides(List<String> deliveries) => Text(
          _decides(deliveries),
          style: textTheme.bodyXS.copyWith(
            color: deliveries.isEmpty
                ? theme.colorTheme.text.secondary
                : theme.colorTheme.alert.success,
            fontWeight: FontWeight.w700,
          ),
        );

    // A question as the app's forms show it: label above, box below.
    Widget question(
      String label,
      Key key,
      TextEditingController controller, {
      List<String>? deliveries,
      TextInputType? keyboardType,
    }) =>
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label, style: textTheme.bodyL),
            const SizedBox(height: spacer1),
            TextField(
              key: key,
              controller: controller,
              keyboardType: keyboardType,
              style: textTheme.bodyL,
              decoration: InputDecoration(
                border: border,
                enabledBorder: border,
                focusedBorder: border.copyWith(
                  borderSide: BorderSide(
                    color: theme.colorTheme.primary.primary1,
                    width: 1.5,
                  ),
                ),
                isDense: true,
                contentPadding: const EdgeInsets.all(spacer3),
              ),
            ),
            if (deliveries != null) ...[
              const SizedBox(height: spacer1),
              decides(deliveries),
            ],
          ],
        );

    return Scaffold(
      backgroundColor: theme.colorTheme.generic.background,
      bottomNavigationBar: SafeArea(
        child: DigitCard(
          margin: const EdgeInsets.only(top: spacer2),
          children: [
            DigitButton(
              key: const Key('reg-save'),
              label: 'Register',
              onPressed: _save,
              type: DigitButtonType.primary,
              size: DigitButtonSize.large,
              mainAxisSize: MainAxisSize.max,
              capitalizeLetters: false,
            ),
          ],
        ),
      ),
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const IntegratedBackHeader(label: 'Back'),
            Expanded(
              child: SingleChildScrollView(
                key: const Key('reg-scroll'),
                padding:
                    const EdgeInsets.fromLTRB(spacer2, 0, spacer2, spacer4),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    DigitCard(
                      children: [
                        Text(
                          'Register a family · ${widget.village}',
                          style: textTheme.headingXl.copyWith(
                            color: theme.colorTheme.primary.primary2,
                          ),
                        ),
                        question(
                          'Number of members in the family',
                          const Key('reg-members'),
                          _members,
                          deliveries: use.memberCount,
                          keyboardType: TextInputType.number,
                        ),
                      ],
                    ),
                    for (var i = 0; i < _people.length; i++) ...[
                      const SizedBox(height: spacer2),
                      DigitCard(
                        children: [
                          Text(
                            i == 0 ? 'Head of the family' : 'Member ${i + 1}',
                            style: textTheme.headingM.copyWith(
                              color: theme.colorTheme.primary.primary2,
                            ),
                          ),
                          question('Name', Key('reg-name-$i'), _people[i].name),
                          question(
                            'Date of birth (dd/mm/yyyy)',
                            Key('reg-dob-$i'),
                            _people[i].dob,
                            deliveries: use.dateOfBirth,
                          ),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('Gender', style: textTheme.bodyL),
                              const SizedBox(height: spacer1),
                              Row(
                                children: [
                                  IntegratedChoice(
                                    key: Key('reg-female-$i'),
                                    label: 'Female',
                                    selected: _people[i].female == true,
                                    onSelected: () => setState(
                                        () => _people[i].female = true),
                                  ),
                                  const SizedBox(width: spacer2),
                                  IntegratedChoice(
                                    key: Key('reg-male-$i'),
                                    label: 'Male',
                                    selected: _people[i].female == false,
                                    onSelected: () => setState(
                                        () => _people[i].female = false),
                                  ),
                                ],
                              ),
                              const SizedBox(height: spacer1),
                              decides(use.gender),
                            ],
                          ),
                          if (_people[i].female == true)
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        'Is she pregnant?',
                                        style: textTheme.bodyL,
                                      ),
                                    ),
                                    Switch(
                                      key: Key('reg-pregnant-$i'),
                                      activeColor:
                                          theme.colorTheme.paper.primary,
                                      activeTrackColor:
                                          theme.colorTheme.primary.primary1,
                                      value: _people[i].pregnant,
                                      onChanged: (value) => setState(
                                          () => _people[i].pregnant = value),
                                    ),
                                  ],
                                ),
                                decides(use.pregnant),
                              ],
                            ),
                        ],
                      ),
                    ],
                    const SizedBox(height: spacer3),
                    DigitButton(
                      key: const Key('reg-add'),
                      label: 'Add another member',
                      prefixIcon: Icons.add,
                      onPressed: () =>
                          setState(() => _people.add(_PersonDraft())),
                      type: DigitButtonType.secondary,
                      size: DigitButtonSize.large,
                      mainAxisSize: MainAxisSize.max,
                      capitalizeLetters: false,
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
}
