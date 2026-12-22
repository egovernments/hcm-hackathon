import 'package:flutter/material.dart';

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
    final use = widget.use;
    InputDecoration field(String label, List<String>? deliveries) =>
        InputDecoration(
          labelText: label,
          helperText: deliveries == null ? null : _decides(deliveries),
          helperMaxLines: 2,
          helperStyle: TextStyle(
            color: (deliveries?.isEmpty ?? true)
                ? theme.hintColor
                : Colors.green.shade800,
            fontWeight: FontWeight.w500,
          ),
          border: const OutlineInputBorder(),
          isDense: true,
        );

    return Scaffold(
      appBar: AppBar(title: Text('Register a family · ${widget.village}')),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: FilledButton(
            key: const Key('reg-save'),
            onPressed: _save,
            child: const Text('Register'),
          ),
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextField(
              key: const Key('reg-members'),
              controller: _members,
              keyboardType: TextInputType.number,
              decoration:
                  field('Number of members in the family', use.memberCount),
            ),
            for (var i = 0; i < _people.length; i++) ...[
              const SizedBox(height: 12),
              Card(
                margin: EdgeInsets.zero,
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        i == 0 ? 'Head of the family' : 'Member ${i + 1}',
                        style: theme.textTheme.titleSmall,
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        key: Key('reg-name-$i'),
                        controller: _people[i].name,
                        decoration: field('Name', null),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        key: Key('reg-dob-$i'),
                        controller: _people[i].dob,
                        decoration: field(
                          'Date of birth (dd/mm/yyyy)',
                          use.dateOfBirth,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Row(
                        children: [
                          const Text('Gender'),
                          const SizedBox(width: 12),
                          ChoiceChip(
                            key: Key('reg-female-$i'),
                            label: const Text('Female'),
                            selected: _people[i].female == true,
                            onSelected: (_) =>
                                setState(() => _people[i].female = true),
                          ),
                          const SizedBox(width: 8),
                          ChoiceChip(
                            key: Key('reg-male-$i'),
                            label: const Text('Male'),
                            selected: _people[i].female == false,
                            onSelected: (_) =>
                                setState(() => _people[i].female = false),
                          ),
                        ],
                      ),
                      Text(
                        _decides(use.gender),
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: use.gender.isEmpty
                              ? theme.hintColor
                              : Colors.green.shade800,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                      if (_people[i].female == true)
                        SwitchListTile(
                          key: Key('reg-pregnant-$i'),
                          contentPadding: EdgeInsets.zero,
                          dense: true,
                          title: const Text('Is she pregnant?'),
                          subtitle: Text(
                            _decides(use.pregnant),
                            style: TextStyle(
                              color: use.pregnant.isEmpty
                                  ? theme.hintColor
                                  : Colors.green.shade800,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                          value: _people[i].pregnant,
                          onChanged: (value) =>
                              setState(() => _people[i].pregnant = value),
                        ),
                    ],
                  ),
                ),
              ),
            ],
            const SizedBox(height: 12),
            OutlinedButton.icon(
              key: const Key('reg-add'),
              onPressed: () => setState(() => _people.add(_PersonDraft())),
              icon: const Icon(Icons.add),
              label: const Text('Add another member'),
            ),
          ],
        ),
      ),
    );
  }
}
