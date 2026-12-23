import '../../models/insights/insight_models.dart';

/// Why a call failed, as a code of the API or one of the app's own below.
class InsightsException implements Exception {
  static const network = 'NETWORK';
  static const badResponse = 'BAD_RESPONSE';
  static const noBoundary = 'NO_BOUNDARY';
  static const alreadyDecided = 'ALREADY_DECIDED';
  static const unauthorized = 'UNAUTHORIZED';
  static const forbidden = 'FORBIDDEN';
  static const boundaryNotFound = 'BOUNDARY_NOT_FOUND';

  final String code;

  const InsightsException(this.code);

  @override
  String toString() => 'InsightsException($code)';
}

/// The supervisor's list, and what they answer. Every method throws an
/// [InsightsException] when it fails.
abstract class InsightsRepository {
  Future<InsightsBrief> fetchBrief();

  /// Final: one answer per supervisor, rule and version of the rule. A
  /// rejection needs a [reasonCode].
  Future<void> decide(
    String insightId,
    InsightDecision decision, {
    InsightRejectReason? reasonCode,
    String? reason,
  });

  /// Any time after the answer, as often as wanted. [id] is a new UUID per
  /// suggestion; sending the same one again saves it once.
  Future<void> suggest({
    required String id,
    required String insightId,
    required String suggestion,
  });
}
