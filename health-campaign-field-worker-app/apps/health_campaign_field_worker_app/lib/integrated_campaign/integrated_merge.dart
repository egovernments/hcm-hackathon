/// Merging campaigns on the phone.
///
/// A worker can have several campaigns in the same locality, each with its
/// own project and its own `interventions` list. The app merges those lists
/// into one by itself and offers it as one more entry in the project list,
/// so the worker makes one visit for all of them. Every entry keeps
/// the project it came from, and its deliveries are saved under that project:
/// nothing changes for the server.
///
/// This file has no Flutter imports, so it can be tested as plain Dart.
library;

import 'integrated_config.dart';

/// One campaign assigned to the worker, as the merge needs it.
class MergeSource {
  const MergeSource({
    required this.projectId,
    required this.name,
    required this.boundaryCode,
    this.boundaryName,
  });

  final String projectId;
  final String name;

  /// The locality the project covers.
  final String boundaryCode;
  final String? boundaryName;
}

/// Why the selected campaigns cannot be merged.
enum MergeRefusal {
  /// Fewer than two are selected.
  needTwo,

  /// They do not cover the same locality.
  differentLocality,
}

class MergeResult {
  const MergeResult({required this.config, required this.keptOnce});

  /// One list with the entries of every campaign, in the order selected.
  final IntegratedCampaignConfig config;

  /// Names of entries that two campaigns both had. Each is kept once, under
  /// the campaign selected first, so nobody receives it twice.
  final List<String> keptOnce;
}

class IntegratedMerge {
  const IntegratedMerge._();

  /// Null when [selected] can be merged.
  static MergeRefusal? refusal(List<MergeSource> selected) {
    if (selected.length < 2) return MergeRefusal.needTwo;
    final codes = {for (final source in selected) source.boundaryCode};
    if (codes.length > 1 || codes.first.isEmpty) {
      return MergeRefusal.differentLocality;
    }

    return null;
  }

  /// The campaigns that are merged without being asked: every set of two or
  /// more of [assigned] that cover the same locality, in the order given.
  /// The project list shows each set as one more entry, below its campaigns.
  static List<List<MergeSource>> groups(List<MergeSource> assigned) {
    final byLocality = <String, List<MergeSource>>{};
    for (final source in assigned) {
      if (source.boundaryCode.isEmpty) continue;
      byLocality.putIfAbsent(source.boundaryCode, () => []).add(source);
    }

    return [
      for (final group in byLocality.values)
        if (group.length > 1) group,
    ];
  }

  /// The key the merged list is stored under. The same campaigns give the
  /// same key in any order.
  static String mergedId(Iterable<String> projectIds) =>
      'MERGED(${(projectIds.toList()..sort()).join('+')})';

  /// Puts the lists together. [lists] maps a project id to its list; every
  /// source must be in it.
  static MergeResult merge(
    List<MergeSource> sources,
    Map<String, IntegratedCampaignConfig> lists,
  ) {
    final merged = <Intervention>[];
    final keptOnce = <String>[];
    final seen = <String>{};
    for (final source in sources) {
      for (final intervention in lists[source.projectId]!.interventions) {
        if (!seen.add(intervention.code)) {
          keptOnce.add(intervention.name);
          continue;
        }
        merged.add(intervention.fromProject(source.projectId, source.name));
      }
    }

    return MergeResult(
      config: IntegratedCampaignConfig(interventions: merged),
      keptOnce: keptOnce,
    );
  }
}
