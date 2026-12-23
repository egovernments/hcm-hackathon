/// Works out, for one household in one village at one moment, what each
/// intervention of an integrated campaign needs: deliver now, registered and
/// waiting for the delivery date, already delivered, or not applicable.
///
/// Plain Dart with no Flutter imports. It is given simple values and returns
/// simple values, so the same rules can be tested exhaustively and reused by
/// the visit screen, the "due now" list and the village summary.
library;

import 'condition_evaluator.dart';
import 'integrated_config.dart';

/// A household member as the planner needs to see them.
class VisitPerson {
  const VisitPerson({
    required this.id,
    required this.name,
    this.dateOfBirth,
    this.gender,
    this.isHead = false,
    this.attributes = const {},
  });

  /// Other answers recorded at registration (for example `pregnant`), by
  /// name. A condition can use any of them like a built-in value.
  final Map<String, Object?> attributes;

  /// The individual's clientReferenceId.
  final String id;
  final String name;
  final DateTime? dateOfBirth;

  /// `MALE`, `FEMALE`, `OTHER`, or null when not recorded.
  final String? gender;
  final bool isHead;

  /// Completed months of age at [now], or null without a date of birth.
  int? ageInMonthsAt(DateTime now) {
    final dob = dateOfBirth;
    if (dob == null) return null;
    var months = (now.year - dob.year) * 12 + (now.month - dob.month);
    if (now.day < dob.day) months--;

    return months < 0 ? 0 : months;
  }
}

class VisitHousehold {
  const VisitHousehold({
    required this.id,
    required this.members,
    this.memberCount,
    this.label,
  });

  /// The household's clientReferenceId.
  final String id;
  final List<VisitPerson> members;

  /// Member count recorded at registration. The larger of this and the
  /// number of registered members is used, because a worker may record
  /// "5 people" and then add only the eligible ones.
  final int? memberCount;

  /// Display name, normally the head's name.
  final String? label;

  int get effectiveMemberCount {
    final recorded = memberCount ?? 0;

    return recorded > members.length ? recorded : members.length;
  }

  VisitPerson? get head {
    for (final member in members) {
      if (member.isHead) return member;
    }

    return members.isEmpty ? null : members.first;
  }
}

/// A delivery that is already saved on the device.
class RecordedDelivery {
  const RecordedDelivery({
    required this.interventionCode,
    required this.round,
    required this.subjectId,
    required this.deliveredAt,
  });

  final String interventionCode;
  final int round;

  /// clientReferenceId of the person, or of the household for
  /// household-level interventions.
  final String subjectId;
  final int deliveredAt;
}

enum VisitLineStatus {
  /// Eligible and delivery is open: show the deliver button.
  due,

  /// Eligible and registered, but the start date has not come yet.
  registeredOnly,

  /// Already delivered.
  done,

  /// Does not meet the intervention's conditions.
  notEligible,

  /// Cannot decide, because a value the condition needs is missing
  /// (typically the date of birth).
  needsInfo,

  /// Eligible and registered, but the end date has passed undelivered.
  closed,
}

class PlannedProduct {
  const PlannedProduct({
    required this.productVariantId,
    required this.name,
    required this.quantity,
  });

  final String productVariantId;
  final String name;
  final int quantity;
}

class VisitLine {
  const VisitLine({
    required this.intervention,
    required this.status,
    required this.subjectId,
    required this.subjectName,
    required this.round,
    this.person,
    this.products = const [],
    this.opensOn,
    this.closedOn,
    this.deliveredOn,
    this.missingInfo,
  });

  final Intervention intervention;
  final VisitLineStatus status;

  /// The person's id, or the household's id for household-level lines.
  final String subjectId;
  final String subjectName;

  /// Null for household-level lines.
  final VisitPerson? person;

  /// Always 1: an intervention is delivered once. Kept on the saved record
  /// so repeated rounds can be added later without changing old data.
  final int round;

  /// What to give, already multiplied out. Empty unless eligible.
  final List<PlannedProduct> products;

  /// The start date, for [VisitLineStatus.registeredOnly].
  final int? opensOn;

  /// The end date, for [VisitLineStatus.closed].
  final int? closedOn;

  /// When it was delivered, for [VisitLineStatus.done].
  final int? deliveredOn;

  /// Name of the missing value, for [VisitLineStatus.needsInfo].
  final String? missingInfo;

  bool get isHouseholdLevel => person == null;
}

class VisitPlanner {
  const VisitPlanner(this.config);

  final IntegratedCampaignConfig config;

  /// Every line for [household], in configuration order and then member
  /// order.
  List<VisitLine> plan({
    required VisitHousehold household,
    required DateTime now,
    List<RecordedDelivery> deliveries = const [],
  }) {
    final lines = <VisitLine>[];
    final nowMillis = now.millisecondsSinceEpoch;

    for (final intervention in config.interventions) {
      final phase = intervention.phaseAt(nowMillis);

      if (intervention.target == InterventionTarget.household) {
        lines.add(_lineFor(
          intervention: intervention,
          phase: phase,
          subjectId: household.id,
          subjectName: household.label ?? household.head?.name ?? '',
          person: null,
          variables:
              _variables(household, household.head, now, forHousehold: true),
          memberCount: household.effectiveMemberCount,
          deliveries: deliveries,
        ));
      } else {
        for (final member in household.members) {
          lines.add(_lineFor(
            intervention: intervention,
            phase: phase,
            subjectId: member.id,
            subjectName: member.name,
            person: member,
            variables: _variables(household, member, now, forHousehold: false),
            memberCount: household.effectiveMemberCount,
            deliveries: deliveries,
          ));
        }
      }
    }

    return lines;
  }

  Map<String, Object?> _variables(
    VisitHousehold household,
    VisitPerson? person,
    DateTime now, {
    required bool forHousehold,
  }) {
    final months = forHousehold ? null : person?.ageInMonthsAt(now);

    return {
      // Registration answers first, so they can never replace a built-in.
      if (!forHousehold) ...?person?.attributes,
      'memberCount': household.effectiveMemberCount,
      // Age and gender describe a person, so they have no value on a
      // household-level line; a condition that needs them reports it.
      'age': months,
      'ageInMonths': months,
      'ageInYears': months == null ? null : months ~/ 12,
      'gender': forHousehold ? null : person?.gender,
      'isHead': forHousehold ? null : ((person?.isHead ?? false) ? 1 : 0),
    };
  }

  VisitLine _lineFor({
    required Intervention intervention,
    required InterventionPhase phase,
    required String subjectId,
    required String subjectName,
    required VisitPerson? person,
    required Map<String, Object?> variables,
    required int memberCount,
    required List<RecordedDelivery> deliveries,
  }) {
    VisitLine line(
      VisitLineStatus status, {
      List<PlannedProduct> products = const [],
      int? opensOn,
      int? closedOn,
      int? deliveredOn,
      String? missingInfo,
    }) {
      return VisitLine(
        intervention: intervention,
        status: status,
        subjectId: subjectId,
        subjectName: subjectName,
        person: person,
        round: 1,
        products: products,
        opensOn: opensOn,
        closedOn: closedOn,
        deliveredOn: deliveredOn,
        missingInfo: missingInfo,
      );
    }

    // A recorded delivery wins over everything else: it stays "done" even
    // if the person has since aged out or the end date has passed.
    RecordedDelivery? recorded;
    for (final delivery in deliveries) {
      if (delivery.interventionCode == intervention.code &&
          delivery.subjectId == subjectId) {
        if (recorded == null || delivery.deliveredAt > recorded.deliveredAt) {
          recorded = delivery;
        }
      }
    }
    if (recorded != null) {
      return line(VisitLineStatus.done, deliveredOn: recorded.deliveredAt);
    }

    InterventionCriterion? matched;
    for (final criterion in intervention.criteria) {
      try {
        if (ConditionEvaluator.evaluate(criterion.condition, variables)) {
          matched = criterion;
          break;
        }
      } on MissingVariableError catch (error) {
        // The first match decides what is given, so a later rule must not be
        // used while an earlier one is undecided.
        return line(
          VisitLineStatus.needsInfo,
          missingInfo: error.variable,
        );
      } on ConditionSyntaxError {
        // A broken rule never makes anyone eligible. The configuration
        // check reports it; here it is skipped.
        continue;
      }
    }

    if (matched == null) return line(VisitLineStatus.notEligible);

    final multiplier = matched.perMembers == null
        ? 1
        : (memberCount / matched.perMembers!).ceil().clamp(1, 1000000);
    final products = matched.products
        .map((product) => PlannedProduct(
              productVariantId: product.productVariantId,
              name: product.name,
              quantity: product.quantity * multiplier,
            ))
        .toList();

    switch (phase) {
      case InterventionPhase.live:
        return line(VisitLineStatus.due, products: products);
      case InterventionPhase.upcoming:
        return line(
          VisitLineStatus.registeredOnly,
          products: products,
          opensOn: intervention.startDate,
        );
      case InterventionPhase.closed:
        return line(VisitLineStatus.closed, closedOn: intervention.endDate);
    }
  }

  /// Problems in the configuration that only show up against the rules
  /// engine: conditions that do not parse, and unknown variable names.
  ///
  /// [registrationAnswers] names the extra answers the registration form
  /// records (for example `pregnant`), so they are not reported as unknown.
  List<String> checkConditions({
    Set<String> registrationAnswers = const {},
  }) {
    final known = {
      'age',
      'ageInMonths',
      'ageInYears',
      'memberCount',
      'gender',
      'isHead',
      ...registrationAnswers,
    };
    final problems = <String>[];
    for (final intervention in config.interventions) {
      for (var i = 0; i < intervention.criteria.length; i++) {
        final criterion = intervention.criteria[i];
        try {
          final used = ConditionEvaluator.variablesIn(criterion.condition);
          final unknown = used.difference(known);
          if (unknown.isNotEmpty) {
            problems.add(
              '${intervention.code}: doseCriteria[$i] uses unknown '
              '${unknown.length == 1 ? 'variable' : 'variables'} '
              '${unknown.join(', ')}.',
            );
          }
          if (intervention.target == InterventionTarget.household &&
              used.any((v) => v != 'memberCount')) {
            problems.add(
              '${intervention.code}: doseCriteria[$i] is household-level, '
              'so it can only use memberCount.',
            );
          }
        } on ConditionSyntaxError catch (error) {
          problems.add(
            '${intervention.code}: doseCriteria[$i] condition '
            '"${criterion.condition}" is not valid (${error.message}).',
          );
        }
      }
    }

    return problems;
  }
}

/// Counts for one intervention in one village.
class InterventionTally {
  InterventionTally(this.intervention);

  final Intervention intervention;

  /// Eligible people or households that are registered.
  int registered = 0;
  int delivered = 0;
  int due = 0;

  /// Registered and eligible, waiting for the start date.
  int waiting = 0;

  /// Registered and eligible, but the end date passed undelivered.
  int missed = 0;
  int needsInfo = 0;
}

class VillageSummary {
  const VillageSummary(this.tallies);

  final List<InterventionTally> tallies;

  /// Deliveries made out of deliveries that could be made today, across all
  /// interventions. Interventions that have not started are left out of both
  /// sides, so one that is not open yet does not lower the figure.
  int get combinedDelivered =>
      tallies.fold(0, (sum, tally) => sum + tally.delivered);

  int get combinedDeliverable =>
      tallies.fold(0, (sum, tally) => sum + tally.delivered + tally.due);

  /// Null when nothing is deliverable yet.
  double? get combinedCoverage =>
      combinedDeliverable == 0 ? null : combinedDelivered / combinedDeliverable;
}

extension VillageSummaryBuilder on VisitPlanner {
  /// Adds up the lines of every household of a village.
  VillageSummary summarise({
    required Iterable<List<VisitLine>> householdLines,
  }) {
    final tallies = <String, InterventionTally>{
      for (final intervention in config.interventions)
        intervention.code: InterventionTally(intervention),
    };

    for (final lines in householdLines) {
      for (final line in lines) {
        final tally = tallies[line.intervention.code];
        if (tally == null) continue;
        switch (line.status) {
          case VisitLineStatus.due:
            tally.registered++;
            tally.due++;
          case VisitLineStatus.done:
            tally.registered++;
            tally.delivered++;
          case VisitLineStatus.registeredOnly:
            tally.registered++;
            tally.waiting++;
          case VisitLineStatus.closed:
            tally.registered++;
            tally.missed++;
          case VisitLineStatus.needsInfo:
            tally.needsInfo++;
          case VisitLineStatus.notEligible:
            break;
        }
      }
    }

    return VillageSummary(tallies.values.toList());
  }
}
