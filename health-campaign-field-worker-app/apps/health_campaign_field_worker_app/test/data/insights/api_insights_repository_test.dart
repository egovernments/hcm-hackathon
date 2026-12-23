import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/data/insights/api_insights_repository.dart';
import 'package:health_campaign_field_worker_app/data/insights/insights_repository.dart';
import 'package:health_campaign_field_worker_app/models/insights/insight_models.dart';

/// Answers like the API, without a network. A null [status] is no connection.
class _Server implements HttpClientAdapter {
  int? status = 200;
  String body = '{}';
  final List<RequestOptions> requests = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    if (status == null) {
      throw DioException.connectionError(
        requestOptions: options,
        reason: 'offline',
      );
    }
    return ResponseBody.fromString(body, status!, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

/// Made-up list in the shape of APP_API_CONTRACT.md.
final _list = {
  'campaignDay': 3,
  'generatedAt': 1797940800000,
  'insights': [
    {
      'id': 'card-1',
      'severity': 'HIGH',
      'locality': 'Carré 28',
      'team': 'team_07',
      'issue': 'Many refusals',
      'evidence': '18 refusals today',
      'action': 'Send the mobiliser',
      'daysFlagged': 2,
      'rules': [
        {
          'insightId': 'a',
          'ruleId': 'R03',
          'ruleVersion': 1,
          'evidence': '18 refusals today',
          'action': 'Send the mobiliser',
          'decision': null,
        },
        {
          'insightId': 'b',
          'ruleId': 'R04',
          'ruleVersion': 2,
          'evidence': '54 since day 1',
          'action': 'Visit the families',
          'decision': 'REJECTED',
        },
      ],
    },
  ],
};

void main() {
  late _Server server;

  ApiInsightsRepository repository({
    String url = 'http://api.test/nba/',
    String? boundary = 'CS1',
  }) =>
      ApiInsightsRepository(
        dio: Dio(BaseOptions(baseUrl: 'http://hcm.test/'))
          ..httpClientAdapter = server,
        url: url,
        campaignNumber: 'CMP-SAMPLE',
        boundaryCode: boundary,
      );

  Matcher fails(String code) => throwsA(
        isA<InsightsException>().having((e) => e.code, 'code', code),
      );

  setUp(() => server = _Server());

  test('reads the list, with each rule and its own action and answer',
      () async {
    server.body = jsonEncode(_list);
    final brief = await repository().fetchBrief();
    expect(server.requests.single.uri.toString(),
        'http://api.test/nba/insights/v1/_search');
    expect(server.requests.single.data,
        {'campaignNumber': 'CMP-SAMPLE', 'boundaryCode': 'CS1'});
    expect((brief.campaignDay, brief.isReady, brief.isSample, brief.unanswered),
        (3, true, false, 1));
    final card = brief.cards.single;
    expect((card.severity, card.daysFlagged), (InsightSeverity.high, 2));
    expect(card.rules.map((r) => (r.action, r.ruleVersion, r.decision)), [
      ('Send the mobiliser', 1, null),
      ('Visit the families', 2, InsightDecision.rejected),
    ]);
  });

  test('tells a list that is not ready from a day without problems', () async {
    server.body = '{"campaignDay":null,"generatedAt":null,"insights":[]}';
    expect((await repository().fetchBrief()).isReady, isFalse);
    server.body = '{"campaignDay":3,"generatedAt":1,"insights":[]}';
    expect((await repository().fetchBrief()).isReady, isTrue);
  });

  test('sends answers and suggestions as the API expects them', () async {
    await repository().decide('a', InsightDecision.accepted);
    await repository().decide('b', InsightDecision.rejected,
        reasonCode: InsightRejectReason.noResources, reason: '');
    await repository().suggest(id: 'u', insightId: 'a', suggestion: 'Go early');
    expect(server.requests.map((r) => r.uri.path), [
      '/nba/insights/v1/decision/_create',
      '/nba/insights/v1/decision/_create',
      '/nba/insights/v1/suggestion/_create',
    ]);
    expect(server.requests.map((r) => r.data), [
      {'insightId': 'a', 'decision': 'ACCEPTED'},
      {
        'insightId': 'b',
        'decision': 'REJECTED',
        'reasonCode': 'NO_RESOURCES',
      },
      {'id': 'u', 'insightId': 'a', 'suggestion': 'Go early'},
    ]);
  });

  test('the address can be a path on BASE_URL', () async {
    for (final url in ['/', '/nba']) {
      await repository(url: url).decide('a', InsightDecision.accepted);
    }
    expect(server.requests.map((r) => r.uri.toString()), [
      'http://hcm.test/insights/v1/decision/_create',
      'http://hcm.test/nba/insights/v1/decision/_create',
    ]);
  });

  test('gives the reason of a failure', () async {
    decide() => repository().decide('a', InsightDecision.accepted);
    server
      ..status = 409
      ..body = '{"Errors":[{"code":"ALREADY_DECIDED","message":"m"}]}';
    await expectLater(decide(), fails(InsightsException.alreadyDecided));
    server.body = '{}';
    server.status = 401; // the gateway's own answer, without our codes
    await expectLater(decide(), fails(InsightsException.unauthorized));
    server.status = 403;
    await expectLater(decide(), fails(InsightsException.forbidden));
    server.status = null;
    await expectLater(decide(), fails(InsightsException.network));
  });

  test('does not show a list it cannot read, or ask without a place', () async {
    server.body = '{"insights":[{"severity":"URGENT"}]}';
    await expectLater(
        repository().fetchBrief(), fails(InsightsException.badResponse));
    server.requests.clear();
    await expectLater(repository(boundary: null).fetchBrief(),
        fails(InsightsException.noBoundary));
    expect(server.requests, isEmpty);
  });
}
