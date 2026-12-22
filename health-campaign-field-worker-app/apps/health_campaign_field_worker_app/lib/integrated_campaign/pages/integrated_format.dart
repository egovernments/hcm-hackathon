import 'package:intl/intl.dart';

import '../integrated_config.dart';
import '../integrated_strings.dart';
import '../visit_planner.dart';

String formatDay(int epochMillis) => DateFormat('d MMM yyyy')
    .format(DateTime.fromMillisecondsSinceEpoch(epochMillis));

/// "Register and deliver", "Register only, delivery from 22 Jan 2027", ...
String describeSetting(IntegratedStrings t, VillageSetting setting, int now) {
  final from = setting.deliverFrom;
  final opensLater = from != null && from > now;
  if (setting.mode == VillageDeliveryMode.registerOnly) {
    if (from == null) return t('INTEGRATED_MODE_REGISTER_ONLY');
    if (opensLater) {
      return t('INTEGRATED_MODE_REGISTER_ONLY_FROM', {'date': formatDay(from)});
    }

    return t('INTEGRATED_MODE_DELIVER');
  }
  if (opensLater) {
    return t('INTEGRATED_MODE_DELIVER_FROM', {'date': formatDay(from)});
  }

  return t('INTEGRATED_MODE_DELIVER');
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
      return t('INTEGRATED_STATUS_NEEDS_INFO', {'what': line.missingInfo ?? ''});
    case VisitLineStatus.roundClosed:
      final opens = line.opensOn;

      return opens == null
          ? t('INTEGRATED_STATUS_ROUND_CLOSED')
          : t('INTEGRATED_STATUS_ROUND_FROM', {'date': formatDay(opens)});
    case VisitLineStatus.notEligible:
      return '';
  }
}

String describeProducts(VisitLine line) =>
    line.products.map((p) => '${p.quantity} × ${p.name}').join(', ');
