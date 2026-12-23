/// Text of the integrated-visit screens.
///
/// Each line has a localization code and an English text. The code is looked
/// up first; until the codes are added to the localization service the
/// English text is shown, so the screens are usable from day one.
class IntegratedStrings {
  const IntegratedStrings([this._translate]);

  /// Looks a code up. Returns the code itself when it has no translation.
  final String Function(String code)? _translate;

  static const homeTile = 'INTEGRATED_VISIT_HOME_LABEL';

  static const english = <String, String>{
    homeTile: 'Register and Delivery',
    'INTEGRATED_VISIT_TITLE': 'Integrated visit',
    'INTEGRATED_BACK': 'Back',
    'INTEGRATED_TODAY_IN_VILLAGE': 'In this village',
    'INTEGRATED_SETTINGS_FROM': 'Settings downloaded on {date}',
    'INTEGRATED_NOTHING_ACTIVE': 'No intervention is set up for this project.',
    'INTEGRATED_PHASE_LIVE': 'Delivery is live',
    'INTEGRATED_PHASE_LIVE_UNTIL': 'Delivery is live until {date}',
    'INTEGRATED_PHASE_UPCOMING': 'Register now, delivery from {date}',
    'INTEGRATED_PHASE_CLOSED': 'Delivery closed on {date}',
    'INTEGRATED_TALLY': '{delivered} delivered · {due} due · {waiting} waiting',
    'INTEGRATED_TALLY_CLOSED': '{delivered} delivered · {missed} not reached',
    'INTEGRATED_COVERAGE': 'Delivered today\'s due: {done} of {total}',
    'INTEGRATED_SEARCH': 'Search by name',
    'INTEGRATED_FILTER_ALL': 'All ({n})',
    'INTEGRATED_FILTER_DUE': 'Due now ({n})',
    'INTEGRATED_NO_HOUSEHOLDS':
        'No families are registered in this village yet.',
    'INTEGRATED_NO_MATCH': 'No family matches.',
    'INTEGRATED_REGISTER_NEW': 'Register a new family',
    'INTEGRATED_MEMBERS': '{n} members',
    'INTEGRATED_CHIP_DUE': '{n} due',
    'INTEGRATED_CHIP_WAITING': '{n} waiting',
    'INTEGRATED_CHIP_DONE': '{n} done',
    'INTEGRATED_CHIP_NEEDS_INFO': '{n} need details',
    'INTEGRATED_CHIP_NOT_ENROLLED': 'Not registered for this campaign',
    'INTEGRATED_HOUSEHOLD': 'Household',
    'INTEGRATED_AGE_MONTHS': '{n} months',
    'INTEGRATED_AGE_YEARS': '{n} years',
    'INTEGRATED_AGE_UNKNOWN': 'Age not recorded',
    'INTEGRATED_NOTHING_FOR_PERSON': 'Nothing for this person',
    'INTEGRATED_NOTHING_FOR_HOUSEHOLD':
        'Nothing is planned for this family in this village.',
    'INTEGRATED_STATUS_DUE': 'Give today',
    'INTEGRATED_STATUS_REGISTERED': 'Registered. Delivery not open yet',
    'INTEGRATED_STATUS_REGISTERED_FROM': 'Registered. Delivery from {date}',
    'INTEGRATED_STATUS_DONE': 'Delivered',
    'INTEGRATED_STATUS_DONE_ON': 'Delivered on {date}',
    'INTEGRATED_STATUS_NEEDS_INFO': 'Cannot decide: {what} is not recorded',
    'INTEGRATED_STATUS_CLOSED': 'Not delivered. Delivery has closed',
    'INTEGRATED_STATUS_CLOSED_ON': 'Not delivered. Delivery closed on {date}',
    'INTEGRATED_CHIP_MISSED': '{n} closed',
    'INTEGRATED_DELIVER': 'Deliver',
    'INTEGRATED_DELIVER_ALL': 'Deliver all due ({n})',
    'INTEGRATED_DELIVER_ALL_CONFIRM': 'Record these deliveries?',
    'INTEGRATED_CONFIRM': 'Confirm',
    'INTEGRATED_CANCEL': 'Cancel',
    'INTEGRATED_QUANTITY': 'Quantity given',
    'INTEGRATED_COMMENT': 'Comment (optional)',
    'INTEGRATED_SAVED': 'Delivery recorded',
    'INTEGRATED_SAVED_MANY': '{n} deliveries recorded',
    'INTEGRATED_ENROL_BANNER':
        '{n} not yet registered for this campaign. Register to continue.',
    'INTEGRATED_ENROL': 'Register for this campaign',
    'INTEGRATED_ENROLLED': 'Registered',
    'INTEGRATED_HOUSEHOLD_GONE': 'This family is no longer on the device.',
    'INTEGRATED_FROM_CAMPAIGN': 'From: {campaign}',
    'INTEGRATED_MERGED_TAG': 'Merged · {n} campaigns',
    'INTEGRATED_NO_SETTINGS':
        'Integrated campaign settings are not on this device. Connect to the internet and select the project again.',
  };

  /// Text for [code], with `{name}` placeholders filled from [args].
  String call(String code, [Map<String, Object?> args = const {}]) {
    final translated = _translate?.call(code);
    var text = (translated == null || translated.isEmpty || translated == code)
        ? (english[code] ?? code)
        : translated;
    args.forEach((name, value) {
      text = text.replaceAll('{$name}', '$value');
    });

    return text;
  }
}
