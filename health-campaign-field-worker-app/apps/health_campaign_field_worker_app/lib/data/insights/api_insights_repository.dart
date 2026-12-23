import 'package:dio/dio.dart';

import '../../models/insights/insight_models.dart';
import 'insights_repository.dart';

/// Calls the insights API. The app's Dio client adds RequestInfo with the
/// login token, which is how the API knows the supervisor.
class ApiInsightsRepository implements InsightsRepository {
  final Dio dio;

  /// INSIGHTS_API_URL: a full address, or a path on BASE_URL ("/" for none).
  final String url;
  final String? campaignNumber;
  final String? boundaryCode;

  const ApiInsightsRepository({
    required this.dio,
    required this.url,
    required this.campaignNumber,
    required this.boundaryCode,
  });

  @override
  Future<InsightsBrief> fetchBrief() async {
    if ((campaignNumber ?? '').isEmpty || (boundaryCode ?? '').isEmpty) {
      throw const InsightsException(InsightsException.noBoundary);
    }
    final body = await _post('_search', {
      'campaignNumber': campaignNumber,
      'boundaryCode': boundaryCode,
    });
    try {
      return InsightsBrief.fromJson(body as Map<String, dynamic>);
    } on Object {
      // Not the agreed JSON, for example a page of a proxy.
      throw const InsightsException(InsightsException.badResponse);
    }
  }

  @override
  Future<void> decide(
    String insightId,
    InsightDecision decision, {
    InsightRejectReason? reasonCode,
    String? reason,
  }) =>
      _post('decision/_create', {
        'insightId': insightId,
        'decision': decision.name.toUpperCase(),
        if (reasonCode != null) 'reasonCode': reasonCode.code,
        if (reason != null && reason.isNotEmpty) 'reason': reason,
      });

  @override
  Future<void> suggest({
    required String id,
    required String insightId,
    required String suggestion,
  }) =>
      _post('suggestion/_create', {
        'id': id,
        'insightId': insightId,
        'suggestion': suggestion,
      });

  Future<dynamic> _post(String path, Map<String, dynamic> body) async {
    final base = url.endsWith('/') ? url.substring(0, url.length - 1) : url;
    try {
      final response = await dio.post<dynamic>(
        '$base/insights/v1/$path',
        data: body,
        // The API asks HCM who the user is first, so it needs longer than
        // the app's usual limit.
        options: Options(receiveTimeout: const Duration(seconds: 20)),
      );
      return response.data;
    } on DioException catch (error) {
      throw InsightsException(_code(error.response));
    }
  }

  String _code(Response<dynamic>? response) {
    final data = response?.data;
    final errors = data is Map ? data['Errors'] : null;
    final first = errors is List && errors.isNotEmpty ? errors.first : null;
    final code = first is Map ? first['code'] : null;
    // The gateway has its own codes for a login it refuses.
    if (response?.statusCode == 401) return InsightsException.unauthorized;
    if (response?.statusCode == 403) return InsightsException.forbidden;
    return code is String ? code : InsightsException.network;
  }
}
