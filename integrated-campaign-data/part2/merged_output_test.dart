// Contract between project-factory and the field app: every list in
// merged.json, written by project-factory's merge, must work in the app.
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/visit_planner.dart';

void main() {
  final merged = jsonDecode(
      File('test/integrated_campaign/merged.json').readAsStringSync()) as Map;
  final lists = (merged['interventions'] as Map).cast<String, List>();

  List<String> due(String key, DateTime day) {
    final config = IntegratedCampaignConfig.parse(lists[key]).config!;
    final lines = VisitPlanner(config).plan(
      now: day,
      household: VisitHousehold(
        id: 'HOUSEHOLD',
        memberCount: 5,
        members: [
          VisitPerson(
            id: 'HEAD',
            name: 'Head',
            dateOfBirth: DateTime(1990),
            isHead: true,
          ),
          VisitPerson(
            id: 'CHILD',
            name: 'Child',
            dateOfBirth: DateTime(2024, 11),
          ),
        ],
      ),
    );

    return [
      for (final line in lines)
        if (line.status == VisitLineStatus.due)
          '${line.intervention.code} ${line.subjectId} '
              '${line.products.map((p) => p.quantity).join('+')}',
    ];
  }

  for (final entry in lists.entries) {
    test('the app reads every intervention of ${entry.key}', () {
      final result = IntegratedCampaignConfig.parse(entry.value);
      expect(result.problems, isEmpty);
      expect(result.config!.interventions, hasLength(entry.value.length));
      expect(VisitPlanner(result.config!).checkConditions(), isEmpty);
    });
  }

  test('a ward with two campaigns offers both, with the net maximum', () {
    expect(
      due('POLIO+Bednet', DateTime(2026, 12, 24)),
      ['POLIO CHILD 1+1+1', 'Bednet HOUSEHOLD 3'],
    );
  });

  test('each round is due only on its own dates', () {
    expect(due('Bednet+MR-DN', DateTime(2027, 1, 6)), ['MR-DN-C1 CHILD 1']);
    expect(due('Bednet+MR-DN', DateTime(2027, 1, 13)), ['MR-DN-C2 CHILD 1']);
  });
}
