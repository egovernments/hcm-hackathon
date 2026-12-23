/// Settings for an integrated campaign: one project that carries several
/// deliveries ("interventions") such as polio, SMC and bed nets.
///
/// Each boundary has its own project, so the project a worker selects already
/// says what runs in that place. The list is read from
/// `project.additionalDetails.interventions`, next to the existing
/// `projectType`, and uses the same names as the existing cycles
/// (`beneficiaryType`, `startDate`, `endDate`, `doseCriteria`,
/// `ProductVariants`):
///
/// ```json
/// "interventions": [
///   {
///     "code": "POLIO", "name": "Polio", "beneficiaryType": "INDIVIDUAL",
///     "startDate": 1766341800000, "endDate": 1774981799000,
///     "doseCriteria": [
///       {"condition": "age<60",
///        "ProductVariants": [
///          {"productVariantId": "PVAR-1", "name": "OPV", "quantity": 1}]}
///     ]
///   },
///   {
///     "code": "BEDNET", "name": "Bed nets", "beneficiaryType": "HOUSEHOLD",
///     "startDate": 1770229800000, "endDate": 1774981799000,
///     "doseCriteria": [
///       {"condition": "memberCount>=1", "perMembers": 2,
///        "ProductVariants": [
///          {"productVariantId": "PVAR-2", "name": "Net", "quantity": 1}]}
///     ]
///   }
/// ]
/// ```
///
/// An intervention in the list is registered for. It is delivered only from
/// its `startDate` to its `endDate`. An intervention that is not in the list
/// does not exist in that place.
///
/// This file has no Flutter imports, so it can be tested as plain Dart.
library;

/// Who receives one delivery of an intervention.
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

/// Where today falls against an intervention's delivery dates.
enum InterventionPhase {
  /// Before the start date: register only.
  upcoming,

  /// Between the start and end dates: deliver.
  live,

  /// After the end date: delivery is over.
  closed,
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

class Intervention {
  const Intervention({
    required this.code,
    required this.name,
    required this.target,
    required this.criteria,
    this.startDate,
    this.endDate,
    this.projectId,
    this.projectName,
  });

  /// Stable identifier saved on every delivery, for example `POLIO`.
  final String code;
  final String name;

  /// From `beneficiaryType`.
  final InterventionTarget target;
  final List<InterventionCriterion> criteria;

  /// First moment delivery is allowed (epoch millis). Null: from the start.
  final int? startDate;

  /// Last moment delivery is allowed (epoch millis). Null: never closes.
  final int? endDate;

  /// Set only in a list merged on the phone from several campaigns: the
  /// project this entry came from. Its deliveries are saved under that
  /// project. Null means the selected project.
  final String? projectId;

  /// The name of that campaign, shown next to the entry.
  final String? projectName;

  Intervention fromProject(String id, String name) => Intervention(
        code: code,
        name: this.name,
        target: target,
        criteria: criteria,
        startDate: startDate,
        endDate: endDate,
        projectId: id,
        projectName: name,
      );

  InterventionPhase phaseAt(int now) {
    final start = startDate;
    final end = endDate;
    if (start != null && now < start) return InterventionPhase.upcoming;
    if (end != null && now > end) return InterventionPhase.closed;

    return InterventionPhase.live;
  }

  Map<String, dynamic> toJson() => {
        'code': code,
        'name': name,
        'beneficiaryType': target.code,
        if (startDate != null) 'startDate': startDate,
        if (endDate != null) 'endDate': endDate,
        if (projectId != null) 'projectId': projectId,
        if (projectName != null) 'projectName': projectName,
        'doseCriteria': criteria.map((e) => e.toJson()).toList(),
      };
}

/// The parsed configuration, plus everything that was wrong with the JSON.
class IntegratedConfigParseResult {
  const IntegratedConfigParseResult(this.config, this.problems);

  /// Null when nothing usable was found.
  final IntegratedCampaignConfig? config;

  /// Human-readable notes about entries that were skipped or look wrong.
  final List<String> problems;

  bool get isUsable => config != null;
}

class IntegratedCampaignConfig {
  const IntegratedCampaignConfig({required this.interventions});

  /// The key under `project.additionalDetails`.
  static const additionalDetailsKey = 'interventions';

  final List<Intervention> interventions;

  Intervention? intervention(String code) {
    for (final item in interventions) {
      if (item.code == code) return item;
    }

    return null;
  }

  /// The list, in the shape it is stored in `additionalDetails`.
  List<Map<String, dynamic>> toJson() =>
      interventions.map((e) => e.toJson()).toList();

  /// Parses the `interventions` list.
  ///
  /// Tolerant on purpose: a bad entry is reported in
  /// [IntegratedConfigParseResult.problems] and skipped, so one typo in one
  /// intervention does not switch the whole campaign off in the field.
  static IntegratedConfigParseResult parse(Object? raw) {
    final problems = <String>[];
    if (raw == null) {
      return const IntegratedConfigParseResult(null, []);
    }
    // The list itself, or an object that holds it.
    final rawInterventions = raw is Map ? raw[additionalDetailsKey] : raw;
    if (rawInterventions is! List || rawInterventions.isEmpty) {
      return const IntegratedConfigParseResult(
        null,
        ['"interventions" must be a non-empty list.'],
      );
    }

    final interventions = <Intervention>[];
    final seenCodes = <String>{};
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

    if (interventions.isEmpty) {
      return IntegratedConfigParseResult(null, problems);
    }

    return IntegratedConfigParseResult(
      IntegratedCampaignConfig(interventions: interventions),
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

    final target = InterventionTarget.fromCode(raw['beneficiaryType']);
    if (target == null) {
      problems.add(
        '$where ($code): "beneficiaryType" must be INDIVIDUAL or HOUSEHOLD.',
      );

      return null;
    }

    // A date that is present but unreadable must not open delivery by
    // accident, so the whole intervention is skipped.
    int? startDate;
    if (raw['startDate'] != null) {
      startDate = parseDate(raw['startDate']);
      if (startDate == null) {
        problems.add(
          '$where ($code): "startDate" must be epoch milliseconds or a date '
          '(YYYY-MM-DD).',
        );

        return null;
      }
    }
    int? endDate;
    if (raw['endDate'] != null) {
      endDate = parseDate(raw['endDate'], endOfDay: true);
      if (endDate == null) {
        problems.add(
          '$where ($code): "endDate" must be epoch milliseconds or a date '
          '(YYYY-MM-DD).',
        );

        return null;
      }
    }
    if (startDate != null && endDate != null && endDate < startDate) {
      problems.add('$where ($code): "endDate" is before "startDate".');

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
      var perMembers = _toInt(item['perMembers']);
      if (perMembers != null && perMembers < 1) {
        problems.add(
          '$where ($code): doseCriteria[$i] "perMembers" must be 1 or more.',
        );
        continue;
      }
      if (perMembers != null && target == InterventionTarget.individual) {
        problems.add(
          '$where ($code): doseCriteria[$i] "perMembers" is for households; '
          'it is ignored, so each person gets the plain quantity.',
        );
        perMembers = null;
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

    final name = raw['name']?.toString().trim() ?? '';
    final projectId = raw['projectId']?.toString().trim() ?? '';
    final projectName = raw['projectName']?.toString().trim() ?? '';

    return Intervention(
      code: code,
      name: name.isEmpty ? code : name,
      target: target,
      criteria: criteria,
      startDate: startDate,
      endDate: endDate,
      projectId: projectId.isEmpty ? null : projectId,
      projectName: projectName.isEmpty ? null : projectName,
    );
  }

  static int? _toInt(Object? value) {
    if (value == null) return null;
    if (value is num) return value.toInt();

    return int.tryParse(value.toString().trim());
  }

  /// Accepts epoch milliseconds (number or digits) or an ISO date such as
  /// `2027-01-22`. A plain date means the start of that day in the device's
  /// time zone, or its last millisecond when [endOfDay] is set. Anything that
  /// looks like a slip is null: a day that does not exist, or a number too
  /// small to be milliseconds (seconds, or `20270122`).
  static int? parseDate(Object? value, {bool endOfDay = false}) {
    if (value == null) return null;
    if (value is num) return _epochMillis(value.toInt());
    final text = value.toString().trim();
    if (text.isEmpty) return null;
    final asInt = int.tryParse(text);
    if (asInt != null) return _epochMillis(asInt);
    final parsed = DateTime.tryParse(text);
    final day = RegExp(r'^(\d{4})-(\d{2})-(\d{2})').firstMatch(text);
    if (parsed == null || day == null) return null;
    // DateTime turns 31 February into 3 March.
    final written = [for (var i = 1; i <= 3; i++) int.parse(day.group(i)!)];
    final real = DateTime(written[0], written[1], written[2]);
    if (real.month != written[1] || real.day != written[2]) return null;
    final isDateOnly = RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(text);
    if (isDateOnly && endOfDay) {
      return DateTime(parsed.year, parsed.month, parsed.day, 23, 59, 59, 999)
          .millisecondsSinceEpoch;
    }

    return parsed.millisecondsSinceEpoch;
  }

  /// No campaign is this old, and a time written in seconds always falls below.
  static final _earliest = DateTime.utc(1980).millisecondsSinceEpoch;

  static int? _epochMillis(int value) => value < _earliest ? null : value;
}
