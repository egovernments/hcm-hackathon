/// Settings for an integrated campaign: one project that carries several
/// deliveries ("interventions") such as polio, SMC and bed nets, and says for
/// each village which of them are active.
///
/// The block is read from `project.additionalDetails.integratedCampaign`:
///
/// ```json
/// {
///   "version": 1,
///   "interventions": [
///     {
///       "code": "POLIO", "name": "Polio", "target": "INDIVIDUAL",
///       "doseCriteria": [
///         {"condition": "age<60",
///          "ProductVariants": [
///            {"productVariantId": "PVAR-1", "name": "OPV", "quantity": 1}]}
///       ]
///     },
///     {
///       "code": "BEDNET", "name": "Bed nets", "target": "HOUSEHOLD",
///       "doseCriteria": [
///         {"condition": "memberCount>=1", "perMembers": 2,
///          "ProductVariants": [
///            {"productVariantId": "PVAR-2", "name": "Net", "quantity": 1}]}
///       ]
///     }
///   ],
///   "defaults": {"POLIO": {"mode": "REGISTER_AND_DELIVER"}},
///   "villages": {
///     "VILLAGE_CODE": {
///       "SMC": {"mode": "REGISTER_ONLY", "deliverFrom": "2027-01-22"},
///       "BEDNET": {"mode": "NOT_ACTIVE"}
///     }
///   }
/// }
/// ```
///
/// This file has no Flutter imports, so it can be tested as plain Dart.
library;

/// What a village allows for one intervention.
enum VillageDeliveryMode {
  /// The intervention does not run in this village.
  notActive('NOT_ACTIVE'),

  /// People are registered now; delivery opens later, on `deliverFrom`.
  registerOnly('REGISTER_ONLY'),

  /// People are registered and the delivery is given in the same visit.
  registerAndDeliver('REGISTER_AND_DELIVER');

  const VillageDeliveryMode(this.code);

  final String code;

  static VillageDeliveryMode? fromCode(Object? value) {
    final text = value?.toString().trim().toUpperCase();
    for (final mode in values) {
      if (mode.code == text) return mode;
    }

    return null;
  }
}

/// Who receives an intervention: each person, or the household as a whole.
enum InterventionTarget {
  individual('INDIVIDUAL'),
  household('HOUSEHOLD');

  const InterventionTarget(this.code);

  final String code;

  static InterventionTarget? fromCode(Object? value) {
    final text = value?.toString().trim().toUpperCase();
    for (final target in values) {
      if (target.code == text) return target;
    }

    return null;
  }
}

class InterventionProduct {
  const InterventionProduct({
    required this.productVariantId,
    required this.name,
    this.quantity = 1,
  });

  final String productVariantId;
  final String name;

  /// Units for one beneficiary, before any `perMembers` scaling.
  final int quantity;

  Map<String, dynamic> toJson() => {
        'productVariantId': productVariantId,
        'name': name,
        'quantity': quantity,
      };
}

/// One eligibility rule and what it gives. Same shape as the existing
/// `doseCriteria` entries of a project type, plus the optional `perMembers`.
class InterventionCriterion {
  const InterventionCriterion({
    this.condition,
    required this.products,
    this.perMembers,
  });

  /// For example `age>=3 && age<60` (age in months) or `memberCount>=1`.
  /// Null or blank means everyone qualifies.
  final String? condition;

  final List<InterventionProduct> products;

  /// When set, quantities are multiplied by `ceil(memberCount / perMembers)`.
  /// `perMembers: 2` gives one unit for every two people in the household.
  final int? perMembers;

  Map<String, dynamic> toJson() => {
        if (condition != null) 'condition': condition,
        if (perMembers != null) 'perMembers': perMembers,
        'ProductVariants': products.map((e) => e.toJson()).toList(),
      };
}

/// One round of an intervention. Dates are epoch milliseconds, both inclusive.
class InterventionRound {
  const InterventionRound({
    required this.id,
    required this.startDate,
    required this.endDate,
  });

  final int id;
  final int startDate;
  final int endDate;

  bool contains(int now) => now >= startDate && now <= endDate;

  Map<String, dynamic> toJson() => {
        'id': id,
        'startDate': startDate,
        'endDate': endDate,
      };
}

class Intervention {
  const Intervention({
    required this.code,
    required this.name,
    required this.target,
    required this.criteria,
    this.rounds = const [],
  });

  /// Stable identifier saved on every delivery, for example `POLIO`.
  final String code;
  final String name;
  final InterventionTarget target;
  final List<InterventionCriterion> criteria;

  /// Empty means a single round that is always open.
  final List<InterventionRound> rounds;

  Map<String, dynamic> toJson() => {
        'code': code,
        'name': name,
        'target': target.code,
        'doseCriteria': criteria.map((e) => e.toJson()).toList(),
        if (rounds.isNotEmpty)
          'rounds': rounds.map((e) => e.toJson()).toList(),
      };
}

class VillageSetting {
  const VillageSetting({required this.mode, this.deliverFrom});

  static const notActive = VillageSetting(mode: VillageDeliveryMode.notActive);

  final VillageDeliveryMode mode;

  /// Epoch milliseconds from which delivery is allowed. Null means "no date":
  /// register-only stays register-only, register-and-deliver is open now.
  final int? deliverFrom;

  bool get isActive => mode != VillageDeliveryMode.notActive;

  /// Whether a delivery may be recorded at [now].
  ///
  /// A register-only village opens by itself once `deliverFrom` has passed,
  /// so nobody has to change the configuration on the day.
  bool canDeliverAt(int now) {
    switch (mode) {
      case VillageDeliveryMode.notActive:
        return false;
      case VillageDeliveryMode.registerOnly:
        return deliverFrom != null && now >= deliverFrom!;
      case VillageDeliveryMode.registerAndDeliver:
        return deliverFrom == null || now >= deliverFrom!;
    }
  }

  Map<String, dynamic> toJson() => {
        'mode': mode.code,
        if (deliverFrom != null) 'deliverFrom': deliverFrom,
      };
}

/// The parsed configuration, plus everything that was wrong with the JSON.
class IntegratedConfigParseResult {
  const IntegratedConfigParseResult(this.config, this.problems);

  /// Null when the block is missing or has no usable intervention.
  final IntegratedCampaignConfig? config;

  /// Human-readable problems. Parsing keeps whatever is usable, so a config
  /// can be non-null and still have problems worth showing to an admin.
  final List<String> problems;

  bool get isUsable => config != null;
}

class IntegratedCampaignConfig {
  const IntegratedCampaignConfig({
    this.version = 1,
    required this.interventions,
    this.defaults = const {},
    this.villages = const {},
  });

  /// Key under `project.additionalDetails` that holds this block.
  static const additionalDetailsKey = 'integratedCampaign';

  final int version;
  final List<Intervention> interventions;

  /// Setting per intervention code for villages that say nothing about it.
  final Map<String, VillageSetting> defaults;

  /// Boundary code to (intervention code to setting).
  final Map<String, Map<String, VillageSetting>> villages;

  Intervention? intervention(String code) {
    for (final item in interventions) {
      if (item.code == code) return item;
    }

    return null;
  }

  /// The setting of [interventionCode] for a place.
  ///
  /// [boundaryCodes] lists the selected boundary first and then its
  /// ancestors, nearest first, so a setting made on a district applies to
  /// every village under it unless the village overrides it. Falls back to
  /// `defaults`, and to "not active" when nothing mentions the intervention:
  /// a delivery is never offered unless the configuration asked for it.
  VillageSetting settingFor(
    String interventionCode,
    List<String> boundaryCodes,
  ) {
    for (final code in boundaryCodes) {
      final setting = villages[code]?[interventionCode];
      if (setting != null) return setting;
    }

    return defaults[interventionCode] ?? VillageSetting.notActive;
  }

  /// Interventions that are not "not active" for a place, in config order.
  List<Intervention> activeInterventions(List<String> boundaryCodes) {
    return interventions
        .where((e) => settingFor(e.code, boundaryCodes).isActive)
        .toList();
  }

  Map<String, dynamic> toJson() => {
        'version': version,
        'interventions': interventions.map((e) => e.toJson()).toList(),
        'defaults': defaults.map((k, v) => MapEntry(k, v.toJson())),
        'villages': villages.map(
          (village, settings) => MapEntry(
            village,
            settings.map((k, v) => MapEntry(k, v.toJson())),
          ),
        ),
      };

  /// Parses the `integratedCampaign` block.
  ///
  /// Tolerant on purpose: a bad entry is reported in
  /// [IntegratedConfigParseResult.problems] and skipped, so one typo in one
  /// village does not switch the whole campaign off in the field.
  static IntegratedConfigParseResult parse(Object? raw) {
    final problems = <String>[];
    if (raw == null) {
      return const IntegratedConfigParseResult(null, []);
    }
    if (raw is! Map) {
      return const IntegratedConfigParseResult(
        null,
        ['integratedCampaign must be an object.'],
      );
    }

    final interventions = <Intervention>[];
    final seenCodes = <String>{};
    final rawInterventions = raw['interventions'];
    if (rawInterventions is! List || rawInterventions.isEmpty) {
      problems.add('"interventions" must be a non-empty list.');
    } else {
      for (var i = 0; i < rawInterventions.length; i++) {
        final parsed = _parseIntervention(rawInterventions[i], i, problems);
        if (parsed == null) continue;
        if (!seenCodes.add(parsed.code)) {
          problems.add(
            'Intervention code "${parsed.code}" is used more than once; '
            'only the first is kept.',
          );
          continue;
        }
        interventions.add(parsed);
      }
    }

    if (interventions.isEmpty) {
      return IntegratedConfigParseResult(null, problems);
    }

    final defaults = _parseSettings(
      raw['defaults'],
      'defaults',
      seenCodes,
      problems,
    );

    final villages = <String, Map<String, VillageSetting>>{};
    final rawVillages = raw['villages'];
    if (rawVillages != null && rawVillages is! Map) {
      problems.add('"villages" must be an object keyed by boundary code.');
    } else if (rawVillages is Map) {
      for (final entry in rawVillages.entries) {
        final villageCode = entry.key.toString();
        villages[villageCode] = _parseSettings(
          entry.value,
          'villages.$villageCode',
          seenCodes,
          problems,
        );
      }
    }

    for (final code in seenCodes) {
      final mentioned = defaults.containsKey(code) ||
          villages.values.any((settings) => settings.containsKey(code));
      if (!mentioned) {
        problems.add(
          'Intervention "$code" has no default and no village setting, '
          'so it is not active anywhere.',
        );
      }
    }

    final versionRaw = raw['version'];
    final version = versionRaw is num
        ? versionRaw.toInt()
        : int.tryParse(versionRaw?.toString() ?? '') ?? 1;

    return IntegratedConfigParseResult(
      IntegratedCampaignConfig(
        version: version,
        interventions: interventions,
        defaults: defaults,
        villages: villages,
      ),
      problems,
    );
  }

  static Intervention? _parseIntervention(
    Object? raw,
    int index,
    List<String> problems,
  ) {
    final where = 'interventions[$index]';
    if (raw is! Map) {
      problems.add('$where must be an object.');

      return null;
    }

    final code = raw['code']?.toString().trim() ?? '';
    if (code.isEmpty) {
      problems.add('$where has no "code".');

      return null;
    }

    final target = InterventionTarget.fromCode(raw['target']);
    if (target == null) {
      problems.add(
        '$where ($code): "target" must be INDIVIDUAL or HOUSEHOLD.',
      );

      return null;
    }

    final criteria = <InterventionCriterion>[];
    final rawCriteria = raw['doseCriteria'];
    if (rawCriteria is! List || rawCriteria.isEmpty) {
      problems.add('$where ($code): "doseCriteria" must be a non-empty list.');

      return null;
    }
    for (var i = 0; i < rawCriteria.length; i++) {
      final item = rawCriteria[i];
      if (item is! Map) {
        problems.add('$where ($code): doseCriteria[$i] must be an object.');
        continue;
      }
      final products = <InterventionProduct>[];
      final rawProducts = item['ProductVariants'] ?? item['productVariants'];
      if (rawProducts is List) {
        for (final product in rawProducts) {
          if (product is! Map) continue;
          final id = product['productVariantId']?.toString().trim() ?? '';
          if (id.isEmpty) {
            problems.add(
              '$where ($code): a product in doseCriteria[$i] has no '
              '"productVariantId".',
            );
            continue;
          }
          final quantity = _toInt(product['quantity']) ?? 1;
          products.add(InterventionProduct(
            productVariantId: id,
            name: product['name']?.toString() ?? id,
            quantity: quantity < 1 ? 1 : quantity,
          ));
        }
      }
      if (products.isEmpty) {
        problems.add(
          '$where ($code): doseCriteria[$i] has no usable "ProductVariants".',
        );
        continue;
      }
      final perMembers = _toInt(item['perMembers']);
      if (perMembers != null && perMembers < 1) {
        problems.add(
          '$where ($code): doseCriteria[$i] "perMembers" must be 1 or more.',
        );
        continue;
      }
      final condition = item['condition']?.toString().trim();
      criteria.add(InterventionCriterion(
        condition: (condition == null || condition.isEmpty) ? null : condition,
        products: products,
        perMembers: perMembers,
      ));
    }
    if (criteria.isEmpty) {
      problems.add('$where ($code): no usable "doseCriteria".');

      return null;
    }

    final rounds = <InterventionRound>[];
    final rawRounds = raw['rounds'];
    if (rawRounds is List) {
      for (var i = 0; i < rawRounds.length; i++) {
        final item = rawRounds[i];
        if (item is! Map) continue;
        final id = _toInt(item['id']) ?? (i + 1);
        final start = parseDate(item['startDate']);
        final end = parseDate(item['endDate'], endOfDay: true);
        if (start == null || end == null || end < start) {
          problems.add(
            '$where ($code): rounds[$i] needs a valid startDate and endDate.',
          );
          continue;
        }
        rounds.add(InterventionRound(id: id, startDate: start, endDate: end));
      }
      rounds.sort((a, b) => a.startDate.compareTo(b.startDate));
    }

    final name = raw['name']?.toString().trim() ?? '';

    return Intervention(
      code: code,
      name: name.isEmpty ? code : name,
      target: target,
      criteria: criteria,
      rounds: rounds,
    );
  }

  static Map<String, VillageSetting> _parseSettings(
    Object? raw,
    String where,
    Set<String> knownCodes,
    List<String> problems,
  ) {
    final settings = <String, VillageSetting>{};
    if (raw == null) return settings;
    if (raw is! Map) {
      problems.add('"$where" must be an object keyed by intervention code.');

      return settings;
    }
    for (final entry in raw.entries) {
      final code = entry.key.toString();
      if (!knownCodes.contains(code)) {
        problems.add('$where: unknown intervention "$code".');
        continue;
      }
      final value = entry.value;
      // Allow the short form `"POLIO": "REGISTER_AND_DELIVER"`.
      final rawMode = value is Map ? value['mode'] : value;
      final mode = VillageDeliveryMode.fromCode(rawMode);
      if (mode == null) {
        problems.add(
          '$where.$code: "mode" must be NOT_ACTIVE, REGISTER_ONLY or '
          'REGISTER_AND_DELIVER.',
        );
        continue;
      }
      int? deliverFrom;
      if (value is Map && value['deliverFrom'] != null) {
        deliverFrom = parseDate(value['deliverFrom']);
        if (deliverFrom == null) {
          problems.add(
            '$where.$code: "deliverFrom" must be a date (YYYY-MM-DD) or '
            'epoch milliseconds.',
          );
          continue;
        }
      }
      settings[code] = VillageSetting(mode: mode, deliverFrom: deliverFrom);
    }

    return settings;
  }

  static int? _toInt(Object? value) {
    if (value == null) return null;
    if (value is num) return value.toInt();

    return int.tryParse(value.toString().trim());
  }

  /// Accepts epoch milliseconds (number or digits) or an ISO date such as
  /// `2027-01-22`. A plain date means the start of that day in the device's
  /// time zone, or its last millisecond when [endOfDay] is set.
  static int? parseDate(Object? value, {bool endOfDay = false}) {
    if (value == null) return null;
    if (value is num) return value.toInt();
    final text = value.toString().trim();
    if (text.isEmpty) return null;
    final asInt = int.tryParse(text);
    if (asInt != null) return asInt;
    final parsed = DateTime.tryParse(text);
    if (parsed == null) return null;
    final isDateOnly = RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(text);
    if (isDateOnly && endOfDay) {
      return DateTime(parsed.year, parsed.month, parsed.day, 23, 59, 59, 999)
          .millisecondsSinceEpoch;
    }

    return parsed.millisecondsSinceEpoch;
  }
}
