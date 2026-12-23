import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config_store.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'fixtures.dart';

void main() {
  Map<String, dynamic> projectJson({Object? block, bool asString = false}) {
    final details = <String, dynamic>{
      'projectType': {'code': 'MR-DN'},
      if (block != null) 'interventions': block,
    };

    return {
      'id': 'P1',
      'additionalDetails': asString ? jsonEncode(details) : details,
    };
  }

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    IntegratedConfigStore.resetCache();
  });

  test('nothing stored gives null', () async {
    expect(await IntegratedConfigStore.load('P1'), isNull);
    expect(IntegratedConfigStore.cached('P1'), isNull);
  });

  test('a downloaded block is stored and survives a restart', () async {
    final outcome = await IntegratedConfigStore.refresh(
      projectId: 'P1',
      fetchProject: () async => projectJson(block: sampleConfigJson()),
      now: dec22,
    );

    expect(outcome, IntegratedRefreshOutcome.updated);
    expect(IntegratedConfigStore.cached('P1')!.savedAt,
        dec22.millisecondsSinceEpoch);

    // Restart: memory is empty, the device copy is read back.
    IntegratedConfigStore.resetCache();
    final stored = await IntegratedConfigStore.load('P1');
    expect(stored!.config.interventions.map((e) => e.code),
        ['POLIO', 'SMC', 'BEDNET']);
    expect(
      stored.config.intervention('SMC')!.startDate,
      DateTime(2027, 1, 22).millisecondsSinceEpoch,
    );
    expect(stored.savedAt, dec22.millisecondsSinceEpoch);
  });

  test('additionalDetails sent as a JSON string is read too', () async {
    final outcome = await IntegratedConfigStore.refresh(
      projectId: 'P1',
      fetchProject: () async =>
          projectJson(block: sampleConfigJson(), asString: true),
    );

    expect(outcome, IntegratedRefreshOutcome.updated);
  });

  test('a rule that cannot be read is written to the log', () async {
    final json = sampleConfigJson();
    final rule =
        ((json.first as Map<String, dynamic>)['doseCriteria'] as List<dynamic>)
            .first as Map<String, dynamic>;
    rule['condition'] = 'age in 3..60';
    final logged = <String?>[];
    final original = debugPrint;
    debugPrint = (message, {wrapWidth}) => logged.add(message);
    addTearDown(() => debugPrint = original);

    await IntegratedConfigStore.refresh(
      projectId: 'P1',
      fetchProject: () async => projectJson(block: json),
    );

    expect(logged.single, contains('POLIO: doseCriteria[0]'));
  });

  test('no network keeps the stored copy', () async {
    await IntegratedConfigStore.save('P1', sampleConfigJson());
    IntegratedConfigStore.resetCache();

    final outcome = await IntegratedConfigStore.refresh(
      projectId: 'P1',
      fetchProject: () async => throw Exception('offline'),
    );

    expect(outcome, IntegratedRefreshOutcome.keptStored);
    expect(IntegratedConfigStore.cached('P1'), isNotNull);
  });

  test('a project missing from the response keeps the stored copy', () async {
    await IntegratedConfigStore.save('P1', sampleConfigJson());

    final outcome = await IntegratedConfigStore.refresh(
      projectId: 'P1',
      fetchProject: () async => null,
    );

    expect(outcome, IntegratedRefreshOutcome.keptStored);
    expect(IntegratedConfigStore.cached('P1'), isNotNull);
  });

  test('a project without the block removes the stored copy', () async {
    await IntegratedConfigStore.save('P1', sampleConfigJson());

    final outcome = await IntegratedConfigStore.refresh(
      projectId: 'P1',
      fetchProject: () async => projectJson(),
    );

    expect(outcome, IntegratedRefreshOutcome.removed);
    expect(IntegratedConfigStore.cached('P1'), isNull);
    expect(await IntegratedConfigStore.load('P1'), isNull);
  });

  test('a broken block on the server keeps the last good copy', () async {
    await IntegratedConfigStore.save('P1', sampleConfigJson());

    final outcome = await IntegratedConfigStore.refresh(
      projectId: 'P1',
      fetchProject: () async => projectJson(block: 'not a config'),
    );

    expect(outcome, IntegratedRefreshOutcome.invalid);
    expect(
        IntegratedConfigStore.cached('P1')!.config.interventions, hasLength(3));
  });

  test('a project whose list is empty removes the stored copy', () async {
    await IntegratedConfigStore.save('P1', sampleConfigJson());

    final outcome = await IntegratedConfigStore.refresh(
      projectId: 'P1',
      fetchProject: () async => projectJson(block: <dynamic>[]),
    );

    expect(outcome, IntegratedRefreshOutcome.removed);
    expect(IntegratedConfigStore.cached('P1'), isNull);
  });

  test('two village projects of one campaign keep different lists', () async {
    await IntegratedConfigStore.save('RAMPUR-PROJECT', sampleConfigJson());
    await IntegratedConfigStore.save('MADHOPUR-PROJECT', madhopurConfigJson());
    IntegratedConfigStore.resetCache();

    final rampur = await IntegratedConfigStore.load('RAMPUR-PROJECT');
    final madhopur = await IntegratedConfigStore.load('MADHOPUR-PROJECT');

    expect(rampur!.config.interventions.map((e) => e.code),
        ['POLIO', 'SMC', 'BEDNET']);
    expect(
        madhopur!.config.interventions.map((e) => e.code), ['POLIO', 'VITA']);
  });

  test('each project has its own copy', () async {
    await IntegratedConfigStore.save('P1', sampleConfigJson());

    expect(await IntegratedConfigStore.load('P2'), isNull);
    expect(await IntegratedConfigStore.load('P1'), isNotNull);
  });

  test('a corrupt stored value is treated as nothing stored', () async {
    SharedPreferences.setMockInitialValues(
        {IntegratedConfigStore.keyFor('P1'): '{{{'});

    expect(await IntegratedConfigStore.load('P1'), isNull);
  });

  test('listeners hear about changes', () async {
    final before = IntegratedConfigStore.changes.value;
    await IntegratedConfigStore.save('P1', sampleConfigJson());

    expect(IntegratedConfigStore.changes.value, greaterThan(before));
  });
}
