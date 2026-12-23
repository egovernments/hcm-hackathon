import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'integrated_config.dart';
import 'integrated_merge.dart';
import 'visit_planner.dart';

/// What happened when the settings were refreshed from the server.
enum IntegratedRefreshOutcome {
  /// A valid block was downloaded and stored.
  updated,

  /// The project was read and has no block: any stored copy was removed.
  removed,

  /// The server could not be reached; the stored copy (if any) is kept.
  keptStored,

  /// The server's block could not be used; the stored copy (if any) is kept.
  invalid,
}

/// The settings as stored on the device.
class StoredIntegratedConfig {
  const StoredIntegratedConfig({
    required this.config,
    required this.savedAt,
    this.problems = const [],
  });

  final IntegratedCampaignConfig config;

  /// When the settings were downloaded (epoch millis).
  final int savedAt;

  /// Entries of the block that were skipped when reading it.
  final List<String> problems;
}

/// Keeps the `interventions` list of each project on the device.
///
/// The app's typed project model drops keys it does not know, so the block
/// is read from the raw project JSON at project selection and stored here.
/// Everything in the field then works from this copy, with no network.
class IntegratedConfigStore {
  IntegratedConfigStore._();

  static const _prefix = 'integrated_campaign_config_';

  static final Map<String, StoredIntegratedConfig?> _cache = {};

  /// Bumped whenever a stored copy changes, so screens can rebuild.
  static final ValueNotifier<int> changes = ValueNotifier<int>(0);

  static String keyFor(String projectId) => '$_prefix$projectId';

  /// The copy already read into memory. Call [load] first.
  static StoredIntegratedConfig? cached(String projectId) => _cache[projectId];

  /// Reads the stored copy for [projectId] from the device.
  static Future<StoredIntegratedConfig?> load(String projectId) async {
    final prefs = await SharedPreferences.getInstance();
    final stored = _decode(prefs.getString(keyFor(projectId)));
    _setCache(projectId, stored);

    return stored;
  }

  /// Stores [rawBlock] for [projectId] when it can be used.
  static Future<IntegratedConfigParseResult> save(
    String projectId,
    Object? rawBlock, {
    DateTime? now,
  }) async {
    final result = IntegratedCampaignConfig.parse(rawBlock);
    final config = result.config;
    if (config == null) return result;

    final savedAt = (now ?? DateTime.now()).millisecondsSinceEpoch;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      keyFor(projectId),
      jsonEncode({'savedAt': savedAt, 'config': rawBlock}),
    );
    _setCache(
      projectId,
      StoredIntegratedConfig(
        config: config,
        savedAt: savedAt,
        problems: result.problems,
      ),
    );

    return result;
  }

  static Future<void> clear(String projectId) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(keyFor(projectId));
    _setCache(projectId, null);
  }

  /// Finds the `interventions` list inside one project of a project-search
  /// response.
  /// `additionalDetails` is normally an object; a JSON string is accepted too.
  static Object? blockFromProjectJson(Object? project) {
    if (project is! Map) return null;
    Object? details = project['additionalDetails'];
    if (details is String) {
      try {
        details = jsonDecode(details);
      } catch (_) {
        return null;
      }
    }
    if (details is! Map) return null;

    final block = details[IntegratedCampaignConfig.additionalDetailsKey];
    // An empty list means the same as no list: nothing is set up.
    if (block is List && block.isEmpty) return null;

    return block;
  }

  /// Downloads the project again as raw JSON. Returns null when the project
  /// is not in the response.
  static Future<Object?> fetchProjectJson({
    required Dio dio,
    required String searchPath,
    required String projectId,
    required String tenantId,
  }) async {
    final response = await dio.post(
      searchPath,
      queryParameters: {'offset': 0, 'limit': 1, 'tenantId': tenantId},
      data: {
        'Projects': [
          {'id': projectId, 'tenantId': tenantId},
        ],
      },
    );
    final body = response.data;
    if (body is! Map) {
      throw const FormatException('Unexpected project search response');
    }
    final projects = body['Project'];
    if (projects is! List) {
      throw const FormatException('Project search response has no list');
    }
    for (final project in projects) {
      if (project is Map && project['id'] == projectId) return project;
    }

    return null;
  }

  /// Brings the stored copy in line with the server, when it can be reached.
  ///
  /// [fetchProject] returns the raw project JSON, or null when the project
  /// was not found. Any failure keeps what is already on the device: a
  /// worker who selects the project with a weak signal must not lose the
  /// settings downloaded earlier.
  static Future<IntegratedRefreshOutcome> refresh({
    required String projectId,
    required Future<Object?> Function() fetchProject,
    DateTime? now,
  }) async {
    Object? project;
    try {
      project = await fetchProject();
    } catch (error) {
      debugPrint('[IntegratedCampaign] settings not refreshed: $error');
      await load(projectId);

      return IntegratedRefreshOutcome.keptStored;
    }
    if (project == null) {
      await load(projectId);

      return IntegratedRefreshOutcome.keptStored;
    }

    final block = blockFromProjectJson(project);
    if (block == null) {
      await clear(projectId);

      return IntegratedRefreshOutcome.removed;
    }

    final result = await save(projectId, block, now: now);
    final config = result.config;
    // Names of extra registration answers are not known here, so a rule that
    // uses one is logged too.
    final ruleNotes =
        config == null ? <String>[] : VisitPlanner(config).checkConditions();
    for (final problem in [...result.problems, ...ruleNotes]) {
      debugPrint('[IntegratedCampaign] settings: $problem');
    }
    if (!result.isUsable) {
      await load(projectId);

      return IntegratedRefreshOutcome.invalid;
    }

    return IntegratedRefreshOutcome.updated;
  }

  /// Merges the lists of [sources], already downloaded with [refresh], and
  /// stores the result under [IntegratedMerge.mergedId]. Works offline once
  /// the lists are on the device. Returns null, and stores nothing, when the
  /// campaigns cannot be merged or one of them has no list on the device.
  static Future<MergeResult?> saveMerged(
    List<MergeSource> sources, {
    DateTime? now,
  }) async {
    if (IntegratedMerge.refusal(sources) != null) return null;
    final lists = <String, IntegratedCampaignConfig>{};
    for (final source in sources) {
      final stored = cached(source.projectId) ?? await load(source.projectId);
      if (stored == null) return null;
      lists[source.projectId] = stored.config;
    }
    final result = IntegratedMerge.merge(sources, lists);
    await save(
      IntegratedMerge.mergedId(sources.map((source) => source.projectId)),
      result.config.toJson(),
      now: now,
    );

    return result;
  }

  static StoredIntegratedConfig? _decode(String? stored) {
    if (stored == null || stored.isEmpty) return null;
    try {
      final decoded = jsonDecode(stored);
      if (decoded is! Map) return null;
      final result = IntegratedCampaignConfig.parse(decoded['config']);
      final config = result.config;
      if (config == null) return null;
      final savedAt = decoded['savedAt'];

      return StoredIntegratedConfig(
        config: config,
        savedAt: savedAt is int ? savedAt : 0,
        problems: result.problems,
      );
    } catch (_) {
      return null;
    }
  }

  static void _setCache(String projectId, StoredIntegratedConfig? value) {
    _cache[projectId] = value;
    changes.value++;
  }

  /// For tests.
  @visibleForTesting
  static void resetCache() => _cache.clear();
}
