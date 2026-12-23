// Checks the converted Polio + Bed nets lists with the field app's own
// parser, planner and delivery code. See record.sh for how to run it.
import 'dart:convert';
import 'dart:io';

import 'package:digit_data_model/data_model.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_service.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/visit_planner.dart';

import 'fake_data_source.dart';

void main() {
  const lists = 'test/integrated_campaign/lists';
  IntegratedConfigParseResult load(String name) =>
      IntegratedCampaignConfig.parse(
          jsonDecode(File('$lists/$name').readAsStringSync()));

  test('both lists are read without problems', () {
    for (final name in ['POLIO+Bednet.json', 'Bednet.json']) {
      final result = load(name);
      expect(result.problems, isEmpty);
      expect(VisitPlanner(result.config!).checkConditions(), isEmpty);
    }
    final places =
        jsonDecode(File('$lists/boundaries.json').readAsStringSync()) as Map;
    expect(places, hasLength(216));
    expect(
        places.values
            .cast<Map>()
            .where((p) => p['list'] == 'POLIO+Bednet.json'),
        hasLength(10));
  });

  Future<List<String>> due(DateTime now, int members) async {
    final data = FakeIntegratedDataSource()
      ..addHousehold('H', village: 'V', memberCount: members, people: [
        (id: 'HEAD', name: 'Head', dob: '01/05/1991', gender: null),
        (id: 'FOUR', name: 'Four', dob: '01/11/2022', gender: null),
        (id: 'SIX', name: 'Six', dob: '01/11/2020', gender: null),
      ]);
    final visit = await IntegratedVisitService(
      config: load('POLIO+Bednet.json').config!,
      data: data,
      context: const IntegratedContext(
        projectId: 'P',
        tenantId: 'kb',
        userUuid: 'W',
        beneficiaryType: BeneficiaryType.individual,
        boundaryCode: 'V',
      ),
      clock: () => now,
    ).loadHousehold('H');

    return [
      for (final l in visit!.lines)
        if (l.status == VisitLineStatus.due)
          '${l.intervention.code} ${l.subjectId} '
              '${l.products.map((p) => p.quantity).join('+')}',
    ];
  }

  test('what is due follows the campaign dates', () async {
    const polio = 'POLIO FOUR 1+1+1';
    expect(await due(DateTime(2026, 12, 22, 23, 59), 3), isEmpty);
    expect(await due(DateTime(2026, 12, 23), 3), [polio, 'Bednet H 2']);
    expect(await due(DateTime(2026, 12, 31, 23, 59), 3), [polio, 'Bednet H 2']);
    expect(await due(DateTime(2027, 1, 1), 3), ['Bednet H 2']);
    expect(await due(DateTime(2027, 1, 2), 3), isEmpty);
  });

  test('one net per two members, at most three', () async {
    for (final (members, nets) in [(3, 2), (4, 2), (5, 3), (9, 3)]) {
      expect(await due(DateTime(2026, 12, 24), members),
          contains('Bednet H $nets'));
    }
  });
}
