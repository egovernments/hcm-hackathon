// English text for the insights brief's localization codes.
//
// Localization served by the backend always wins; these are only used while
// the codes are not yet upserted to the localization service, so the screen
// never shows raw codes during the hackathon. Upsert these same code/message
// pairs (module hcm-common, locale en_*) to make them translatable.
//
// Placeholders in braces, e.g. {time}, are filled in by the page.
const Map<String, String> insightsEnglishFallbacks = <String, String>{
  'HOME_INSIGHTS_LABEL': "Tonight's review",
  'INSIGHTS_BRIEF_TITLE': "Tonight's review",
  'INSIGHTS_BRIEF_DAY': 'Day {day}',
  'INSIGHTS_BRIEF_MEETING_AT': 'Meeting {time}',
  'INSIGHTS_SAMPLE_DATA_TAG': 'Sample data',
  'INSIGHTS_TAB_TO_REVIEW': 'To review ({count})',
  'INSIGHTS_TAB_DONE': 'Done ({count})',
  'INSIGHTS_SEVERITY_CRITICAL': 'Critical',
  'INSIGHTS_SEVERITY_HIGH': 'High',
  'INSIGHTS_SEVERITY_MEDIUM': 'Medium',
  'INSIGHTS_SEVERITY_LOW': 'Low',
  'INSIGHTS_RECURRING': '{days} days running',
  'INSIGHTS_WHY_LABEL': 'Why',
  'INSIGHTS_RULE_LABEL': 'Rule {rule} · ruleset {version}',
  'INSIGHTS_GENERATED_AT': 'Generated {time}',
  'INSIGHTS_ACCEPT': 'Accept',
  'INSIGHTS_REJECT': 'Reject',
  'INSIGHTS_UNDO': 'Undo',
  'INSIGHTS_ACCEPTED_AT': 'Accepted at {time}',
  'INSIGHTS_REJECTED_AT': 'Rejected at {time}',
  'INSIGHTS_YOUR_PLAN': 'Your plan',
  'INSIGHTS_REASON': 'Reason',
  'INSIGHTS_REJECT_TITLE': 'Reject this action',
  'INSIGHTS_REJECT_ALTERNATIVE_LABEL': 'What will you do instead?',
  'INSIGHTS_REJECT_REASON_LABEL': 'Why?',
  'INSIGHTS_SUBMIT': 'Submit',
  'INSIGHTS_CANCEL': 'Cancel',
  'INSIGHTS_ACCEPTED_TOAST': 'Action accepted',
  'INSIGHTS_REJECTED_TOAST': 'Your plan is saved',
  'INSIGHTS_ALL_REVIEWED_TITLE': 'All reviewed',
  'INSIGHTS_ALL_REVIEWED_DESCRIPTION':
      'Every action has a decision. You are ready for the {time} meeting.',
  'INSIGHTS_NONE_DONE': 'Actions you accept or reject appear here.',
  'INSIGHTS_EMPTY_TITLE': 'Nothing to review tonight',
  'INSIGHTS_EMPTY_DESCRIPTION': 'No rule fired for your area today.',
  'INSIGHTS_LOAD_FAILED': "Could not load tonight's actions",
};
