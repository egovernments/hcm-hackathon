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
  });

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

  /// Eligible and registered, but delivery is not open yet in this village.
  registeredOnly,

  /// Already delivered for the current round.
  done,

  /// Does not meet the intervention's conditions.
  notEligible,

  /// Cannot decide, because a value the condition needs is missing
  /// (typically the date of birth).
  needsInfo,

  /// Delivery is allowed in the village but no round is running today.
  roundClosed,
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

  /// Round this line belongs to (1 when the intervention has no rounds).
  final int round;

  /// What to give, already multiplied out. Empty unless eligible.
  final List<PlannedProduct> products;

  /// When delivery opens, for [VisitLineStatus.registeredOnly] and
  /// [VisitLineStatus.roundClosed]. Null when no date is known.
  final int? opensOn;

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
  /// order. Interventions that are not active in the village produce nothing.
  ///
  /// [boundaryCodes] is the village code followed by its ancestors.
  List<VisitLine> plan({
    required VisitHousehold household,
    required List<String> boundaryCodes,
    required DateTime now,
    List<RecordedDelivery> deliveries = const [],
  }) {
    final lines = <VisitLine>[];
    final nowMillis = now.millisecondsSinceEpoch;

    for (final intervention in config.interventions) {
      final setting = config.settingFor(intervention.code, boundaryCodes);
      if (!setting.isActive) continue;

      final timing = _timingFor(intervention, setting, nowMillis);

      if (intervention.target == InterventionTarget.household) {
        lines.add(_lineFor(
          intervention: intervention,
          timing: timing,
          subjectId: household.id,
          subjectName: household.label ?? household.head?.name ?? '',
          person: null,
          variables: _variables(household, household.head, now, forHousehold: true),
          memberCount: household.effectiveMemberCount,
          deliveries: deliveries,
        ));
      } else {
        for (final member in household.members) {
          lines.add(_lineFor(
            intervention: intervention,
            timing: timing,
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

  /// When delivery is possible for an intervention in a village right now.
  _Timing _timingFor(
    Intervention intervention,
    VillageSetting setting,
    int now,
  ) {
    InterventionRound? current;
    InterventionRound? next;
    for (final round in intervention.rounds) {
      if (round.contains(now)) {
        current = round;
        break;
      }
      if (round.startDate > now && next == null) next = round;
    }

    final hasRounds = intervention.rounds.isNotEmpty;
    final villageOpen = setting.canDeliverAt(now);

    if (!villageOpen) {
      // Waiting for the village's own date. If a round also starts later
      // than that date, the later of the two is when delivery really opens.
      var opensOn = setting.deliverFrom;
      if (hasRounds && current == null) {
        if (next == null) {
          opensOn = null;
        } else if (opensOn == null || next.startDate > opensOn) {
          opensOn = next.startDate;
        }
      }

      return _Timing(
        open: false,
        round: current?.id ?? next?.id ?? (hasRounds ? intervention.rounds.last.id : 1),
        opensOn: opensOn,
        waitingForVillage: true,
      );
    }

    if (!hasRounds) {
      return const _Timing(open: true, round: 1);
    }
    if (current != null) {
      return _Timing(open: true, round: current.id);
    }

    return _Timing(
      open: false,
      round: next?.id ?? intervention.rounds.last.id,
      opensOn: next?.startDate,
      waitingForVillage: false,
    );
  }

  Map<String, Object?> _variables(
    VisitHousehold household,
    VisitPerson? person,
    DateTime now, {
    required bool forHousehold,
  }) {
    final months = forHousehold ? null : person?.ageInMonthsAt(now);

    return {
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
    required _Timing timing,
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
      int? deliveredOn,
      String? missingInfo,
    }) {
      return VisitLine(
        intervention: intervention,
        status: status,
        subjectId: subjectId,
        subjectName: subjectName,
        person: person,
        round: timing.round,
        products: products,
        opensOn: opensOn,
        deliveredOn: deliveredOn,
        missingInfo: missingInfo,
      );
    }

    // A recorded delivery wins over everything else: it stays "done" even
    // if the person has since aged out or the village was switched back.
    RecordedDelivery? recorded;
    for (final delivery in deliveries) {
      if (delivery.interventionCode == intervention.code &&
          delivery.round == timing.round &&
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
    String? missing;
    for (final criterion in intervention.criteria) {
      try {
        if (ConditionEvaluator.evaluate(criterion.condition, variables)) {
          matched = criterion;
          break;
        }
      } on MissingVariableError catch (error) {
        missing ??= error.variable;
      } on ConditionSyntaxError {
        // A broken rule never makes anyone eligible. The configuration
        // check reports it; here it is skipped.
        continue;
      }
    }

    if (matched == null) {
      return missing != null
          ? line(VisitLineStatus.needsInfo, missingInfo: missing)
          : line(VisitLineStatus.notEligible);
    }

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

    if (timing.open) {
      return line(VisitLineStatus.due, products: products);
    }

    return line(
      timing.waitingForVillage
          ? VisitLineStatus.registeredOnly
          : VisitLineStatus.roundClosed,
      products: products,
      opensOn: timing.opensOn,
    );
  }

  /// Problems in the configuration that only show up against the rules
  /// engine: conditions that do not parse, and unknown variable names.
  List<String> checkConditions() {
    const known = {
      'age',
      'ageInMonths',
      'ageInYears',
      'memberCount',
      'gender',
      'isHead',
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

class _Timing {
  const _Timing({
    required this.open,
    required this.round,
    this.opensOn,
    this.waitingForVillage = false,
  });

  final bool open;
  final int round;
  final int? opensOn;

  /// True when the village itself has not opened delivery (register-only),
  /// false when the village is open but no round is running.
  final bool waitingForVillage;
}

/// Counts for one intervention in one village.
class InterventionTally {
  InterventionTally(this.intervention, this.setting);

  final Intervention intervention;
  final VillageSetting setting;

  /// Eligible people or households that are registered.
  int registered = 0;
  int delivered = 0;
  int due = 0;

  /// Registered and eligible, waiting for delivery to open.
  int waiting = 0;
  int needsInfo = 0;

  /// Earliest date on which a waiting line opens, when known.
  int? opensOn;
}

class VillageSummary {
  const VillageSummary(this.tallies);

  final List<InterventionTally> tallies;

  /// Deliveries made out of deliveries that could be made today, across all
  /// interventions. Register-only interventions are left out of both sides,
  /// so an intervention that is not open yet does not lower the figure.
  int get combinedDelivered =>
      tallies.fold(0, (sum, tally) => sum + tally.delivered);

  int get combinedDeliverable =>
      tallies.fold(0, (sum, tally) => sum + tally.delivered + tally.due);

  /// Null when nothing is deliverable yet.
  double? get combinedCoverage => combinedDeliverable == 0
      ? null
      : combinedDelivered / combinedDeliverable;
}

extension VillageSummaryBuilder on VisitPlanner {
  /// Adds up the lines of every household of a village.
  VillageSummary summarise({
    required Iterable<List<VisitLine>> householdLines,
    required List<String> boundaryCodes,
  }) {
    final tallies = <String, InterventionTally>{
      for (final intervention in config.activeInterventions(boundaryCodes))
        intervention.code: InterventionTally(
          intervention,
          config.settingFor(intervention.code, boundaryCodes),
        ),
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
          case VisitLineStatus.roundClosed:
            tally.registered++;
            tally.waiting++;
            final opensOn = line.opensOn;
            if (opensOn != null &&
                (tally.opensOn == null || opensOn < tally.opensOn!)) {
              tally.opensOn = opensOn;
            }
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
