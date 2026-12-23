import 'package:dio/dio.dart';

import '../data/local_store/secure_store/secure_store.dart';
import '../utils/environment_config.dart';
import 'visit_plan.dart';

/// Calls to the integrated-delivery service. Its address comes from the app's
/// `.env` (`IDEL_API_URL`). The worker's HCM session is sent so the service
/// can confirm it with HCM; it is never logged here.
class VisitPlanApi {
  VisitPlanApi({Dio? dio, String? address})
      : _address = address ?? configuredAddress,
        _dio = dio ?? Dio();

  static String? get configuredAddress =>
      serviceAddress(envConfig.variables.integratedDeliveryUrl);

  final String? _address;
  final Dio _dio;

  Future<Options> _options(Duration wait) async {
    final token = await LocalSecureStore.instance.accessToken;
    return Options(
      headers: {
        if (token != null && token.isNotEmpty) 'X-Console-Token': token,
      },
      sendTimeout: wait,
      receiveTimeout: wait,
      // every status is read by the caller
      validateStatus: (_) => true,
    );
  }

  Future<Response<dynamic>> _get(String path) async => _dio.get(
        '$_address$path',
        options: await _options(const Duration(seconds: 20)),
      );

  List<Json> _list(Response<dynamic> res, String what) {
    if (res.statusCode == 401) {
      throw const VisitPlanError(
        'The service did not accept your session. Sign in again.',
      );
    }
    if (res.statusCode != 200 || res.data is! List) {
      throw VisitPlanError('Could not load $what.');
    }
    return (res.data as List)
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList();
  }

  Future<List<Json>> programmes() async =>
      _list(await _get('/programmes'), 'the programmes');

  Future<List<Json>> workers() async =>
      _list(await _get('/workers'), 'the workers');

  /// Every planned visit of one worker, all days, so the days ahead are on
  /// the phone before the worker leaves coverage.
  Future<List<Json>> visits(String workerId) async {
    final res = await _get('/workers/${Uri.encodeComponent(workerId)}/tasks');
    if (res.statusCode == 401) {
      throw const VisitPlanError(
        'The service did not accept your session. Sign in again.',
      );
    }
    final data = res.data;
    if (res.statusCode != 200 || data is! Map || data['visits'] is! List) {
      throw const VisitPlanError('Could not load the visits.');
    }
    return (data['visits'] as List)
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList();
  }

  /// Sends one result. Returns the HTTP status, or null when the service
  /// could not be reached. Saving to HCM is read back, which takes a while.
  Future<int?> sendOutcome(PendingOutcome o) async {
    try {
      final res = await _dio.post(
        '$_address/tasks/${Uri.encodeComponent(o.taskId)}/outcome',
        data: {'status': o.status, 'date': o.date},
        options: await _options(const Duration(seconds: 90)),
      );
      return res.statusCode;
    } on DioException {
      return null;
    }
  }
}

class VisitPlanError implements Exception {
  const VisitPlanError(this.message);

  final String message;

  @override
  String toString() => message;
}
