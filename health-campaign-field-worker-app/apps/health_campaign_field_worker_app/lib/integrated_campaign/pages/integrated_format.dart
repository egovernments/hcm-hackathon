import 'package:intl/intl.dart';

import '../integrated_config.dart';
import '../integrated_strings.dart';
import '../visit_planner.dart';

String formatDay(int epochMillis) => DateFormat('d MMM yyyy')
    .format(DateTime.fromMillisecondsSinceEpoch(epochMillis));

/// "Delivery is live until 31 Mar 2027", "Register now, delivery from
/// 22 Jan 2027" or "Delivery closed on 31 Mar 2027".
String describeWindow(IntegratedStrings t, Intervention intervention, int now) {
  switch (intervention.phaseAt(now)) {
    case InterventionPhase.upcoming:
      return t(
        'INTEGRATED_PHASE_UPCOMING',
        {'date': formatDay(intervention.startDate!)},
      );
    case InterventionPhase.closed:
      return t(
        'INTEGRATED_PHASE_CLOSED',
        {'date': formatDay(intervention.endDate!)},
      );
    case InterventionPhase.live:
      final end = intervention.endDate;

      return end == null
          ? t('INTEGRATED_PHASE_LIVE')
          : t('INTEGRATED_PHASE_LIVE_UNTIL', {'date': formatDay(end)});
  }
}

String describeAge(IntegratedStrings t, VisitPerson person, DateTime now) {
  final months = person.ageInMonthsAt(now);
  if (months == null) return t('INTEGRATED_AGE_UNKNOWN');
  if (months < 24) return t('INTEGRATED_AGE_MONTHS', {'n': months});

  return t('INTEGRATED_AGE_YEARS', {'n': months ~/ 12});
}

String describeLine(IntegratedStrings t, VisitLine line) {
  switch (line.status) {
    case VisitLineStatus.due:
      return t('INTEGRATED_STATUS_DUE');
    case VisitLineStatus.registeredOnly:
      final opens = line.opensOn;

      return opens == null
          ? t('INTEGRATED_STATUS_REGISTERED')
          : t('INTEGRATED_STATUS_REGISTERED_FROM', {'date': formatDay(opens)});
    case VisitLineStatus.done:
      final on = line.deliveredOn;

      return on == null
          ? t('INTEGRATED_STATUS_DONE')
          : t('INTEGRATED_STATUS_DONE_ON', {'date': formatDay(on)});
    case VisitLineStatus.needsInfo:
      return t(
          'INTEGRATED_STATUS_NEEDS_INFO', {'what': line.missingInfo ?? ''});
    case VisitLineStatus.closed:
      final closed = line.closedOn;

      return closed == null
          ? t('INTEGRATED_STATUS_CLOSED')
          : t('INTEGRATED_STATUS_CLOSED_ON', {'date': formatDay(closed)});
    case VisitLineStatus.notEligible:
      return '';
  }
}

String describeProducts(VisitLine line) =>
    line.products.map((p) => '${p.quantity} × ${p.name}').join(', ');
