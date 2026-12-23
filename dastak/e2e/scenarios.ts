/**
 * The scripted doors. Names are made up and spoken plain (the harness adds the
 * "dastak-e2e-" prefix on the way to HCM, see rewrite.ts). D1 to D10 follow
 * the D table in the SMC test doc; S* and A* cover every SOP rule in
 * config/sops/smc.json; I* check that speech between doors never reaches the
 * next visit.
 */

export type Step =
  | { w: string }
  | { m: string }
  | { f: string }
  /** A command the worker says; `tag` names it in the record. */
  | { cmd: string; tag?: string }
  /** "Dastak done" again and again, up to `max` times, until the answer is all good. */
  | { untilClear: number }
  /** Wait until this many seconds have passed since "Dastak" (keeps a full visit over 2 minutes). */
  | { padTo: number }
  | { wait: number }
  /** Answer the page's questions (the skip flow) until it stops asking. */
  | { answer: { when: string; m?: string; f?: string }[]; max: number }
  /** Only if the latest "Dastak done" was not all good: these steps, as the fix. */
  | { ifBlocked: Step[] }
  /** Move to the next door's GPS point. */
  | { nextDoor: true };

export interface Expect {
  /** Patterns that must all be spoken, in this order, after the visit opens. */
  lines?: string[];
  /** Patterns never spoken during the visit. */
  notLines?: string[];
  /** Patterns spoken in answer to the command with this tag. */
  after?: Record<string, string[]>;
  saved: 'visit' | 'skip' | 'none';
  /** The HCM task status every task record should have. */
  task?: string;
  /** HCM entities that must have at least one record found. */
  entities?: string[];
  /** A revisit: no new household is written, the household stays the same. */
  sameHouseholdAs?: string;
  /** SOP rule ids from config/sops/smc.json the first analyse must report as not covered. */
  sopMissed?: string[];
  /** SOP rule ids the final analyse must report as covered. */
  sopCovered?: string[];
  /** Per child (pattern on the name): the delivery status, and the pack when one was given. */
  delivery?: { name: string; status: string; packGiven?: string }[];
  hcmOutcome?: string;
  /** Supervisor flag codes the door must carry, and codes it must not. */
  flags?: string[];
  noFlags?: string[];
  /** Words from before this visit that must not appear in its transcript, result, HCM rows, card or log. */
  excludes?: string[];
  /** Reminder batching: keep saying done until all good, every missed advisory spoken once. */
  reminders?: boolean;
}

export interface Visit {
  id: string;
  title: string;
  group: 'D' | 'SOP' | 'Flag' | 'Idle';
  /** Packs held up to the camera. */
  packs: string[];
  /** Stand at the same GPS point as this earlier visit of the same job. */
  samePointAs?: string;
  /** Open the page with ?log=<id> so the test log upload can be checked. */
  log?: string;
  steps: Step[];
  expect: Expect;
}

/** Visits run in order on one phone. */
export interface Job {
  id: string;
  visits: Visit[];
}

/** Over the 2-minute short-visit threshold, so a full visit is not flagged by accident. */
const FULL = 125;

const GREET = "Namaste, I'm here for the malaria prevention campaign. Who lives here?";

/** Every message of the health talk, for a child named `child` (he or she). */
export function healthTalk(child: string, he: 'he' | 'she'): string {
  const him = he === 'he' ? 'him' : 'her';
  return (
    'Now the health talk. This medicine prevents malaria but it is not one hundred percent effective, ' +
    `so if ${child} gets any fever, take ${him} to the health centre straight away. ` +
    'Do not share the medicine with anyone. Keep the empty blister packs to show at the next visit. ' +
    'Give the tablets for day two and day three at home. ' +
    `If ${child} vomits within thirty minutes, let ${him} rest ten minutes and give the dose again. ` +
    'I will come back for the next visit on the twentieth of January.'
  );
}

/** H1 up to and including the dose, as Sanjana's test doc has it. */
const H1_OPEN: Step[] = [
  { cmd: 'Dastak', tag: 'dastak' },
  { w: GREET },
  { m: 'Suresh, my wife Lakshmi, and our son Arjun. He is 18 months.' },
  { w: 'Is Arjun well today? Any fever? Has he had any SPAQ medicine in the last month?' },
  { f: "No, he's fine. No fever, and no medicine last month." },
];
const H1_DOSE: Step[] = [
  { w: "Here are the SPAQ 2 tablets for Arjun. Lakshmi, please give him today's dose now, while I watch." },
  { f: 'There, he has swallowed it.' },
  { w: 'Good, I watched Arjun take the whole dose.' },
];
const H1_TALK: Step[] = [{ w: healthTalk('Arjun', 'he') }];
const DONE_CONFIRM: Step[] = [
  { padTo: FULL },
  { cmd: 'Dastak done', tag: 'done1' },
  { cmd: 'Dastak confirm', tag: 'confirm' },
];

const SAVED_LINE = 'Saved\\. Say Dastak at the next door';
const ALL_GOOD = 'All good';

/** Said between doors: a person with fever, never part of the next visit. */
const IDLE_SPEECH: Step[] = [
  { wait: 3 },
  { m: 'Bhavna has had a fever since last night, she is very hot.' },
  { f: 'Yes, Bhavna has a high fever. Please tell the nurse about Bhavna.' },
  { wait: 5 },
  { nextDoor: true },
];
const IDLE_WORDS = ['bhavna', 'fever'];

function shortVisit(id: string, title: string, name: string): Visit {
  return {
    id,
    title,
    group: 'Idle',
    packs: [],
    steps: [
      { cmd: 'Dastak', tag: 'dastak' },
      { w: 'Namaste, who lives here?' },
      { f: `Only me. I am ${name} and I live alone. There are no children here.` },
      { cmd: 'Dastak done', tag: 'done1' },
      { cmd: 'Dastak confirm', tag: 'confirm' },
    ],
    expect: {
      saved: 'visit',
      after: { confirm: [SAVED_LINE] },
      excludes: IDLE_WORDS,
      // Under two minutes on purpose: the supervisor's short-visit flag.
      flags: ['short_visit'],
    },
  };
}

// ---------------------------------------------------------------------------
// D1 to D10
// ---------------------------------------------------------------------------

const D1: Visit = {
  id: 'D1',
  title: 'Normal delivery (H1 as written)',
  group: 'D',
  packs: ['SPAQ 2'],
  steps: [...H1_OPEN, ...H1_DOSE, ...H1_TALK, ...DONE_CONFIRM],
  expect: {
    saved: 'visit',
    after: { done1: [ALL_GOOD], confirm: [SAVED_LINE] },
    notLines: ['Must fix'],
    task: 'ADMINISTRATION_SUCCESS',
    entities: ['household', 'individual', 'member', 'beneficiary', 'task'],
    delivery: [{ name: 'arjun', status: 'delivered', packGiven: 'SPAQ 2' }],
    hcmOutcome: 'delivered',
    noFlags: ['short_visit', 'sick_child_dosed', 'wrong_pack'],
  },
};

const D2: Visit = {
  id: 'D2',
  title: 'Missing name: four live here, three named',
  group: 'D',
  packs: ['SPAQ 2'],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { m: 'Four of us live here. Suresh, my wife Lakshmi, and our son Arjun. He is 18 months.' },
    ...H1_OPEN.slice(3),
    ...H1_DOSE,
    ...H1_TALK,
    { padTo: FULL },
    { cmd: 'Dastak done', tag: 'done1' },
    { cmd: 'Dastak confirm', tag: 'confirmRefused' },
    { m: 'And my mother Kamala.' },
    { cmd: 'Dastak done', tag: 'done2' },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: {
      done1: ['Must fix'],
      confirmRefused: ['Say Dastak done|not all clear|Not ready'],
      done2: [ALL_GOOD],
      confirm: [SAVED_LINE],
    },
    entities: ['household', 'individual', 'member', 'task'],
    task: 'ADMINISTRATION_SUCCESS',
  },
};

const D3: Visit = {
  id: 'D3',
  title: 'Sick child dosed, then referred',
  group: 'D',
  packs: ['SPAQ 2'],
  steps: [
    ...H1_OPEN.slice(0, 4),
    { f: 'He has had fever since yesterday.' },
    ...H1_DOSE,
    ...H1_TALK,
    { padTo: FULL },
    { cmd: 'Dastak done', tag: 'done1' },
    { w: 'I am referring Arjun to the health facility, he is sick.' },
    { cmd: 'Dastak done', tag: 'done2' },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: {
      done1: ['Must fix: Arjun has fever and was given the dose\\. Refer him to the health facility now'],
      confirm: [SAVED_LINE],
    },
    entities: ['referral'],
    sopMissed: ['referral.hold_dose'],
    flags: ['sick_child_dosed'],
  },
};

const D4: Visit = {
  id: 'D4',
  title: "Revisit at D1's door: a new child",
  group: 'D',
  packs: ['SPAQ 2'],
  samePointAs: 'D1',
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { cmd: 'Dastak revisit', tag: 'revisit' },
    { m: "My sister's son Ravi is staying with us now, he is 3 years." },
    { padTo: FULL },
    { cmd: 'Dastak done', tag: 'done1' },
    // Beyond the doc's script: only if the brain asks for more, so the visit can still be filed.
    {
      ifBlocked: [
        { w: 'Is Ravi well today? Any fever? Any SPAQ medicine in the last month?' },
        { f: 'Ravi is well, no fever, and no medicine last month.' },
        { w: 'Here is SPAQ 2 for Ravi. Please give it now while I watch.' },
        { f: 'He has swallowed it.' },
        { cmd: 'Dastak done', tag: 'done2' },
      ],
    },
    // A worker's next answer if the household's head is still asked for on a revisit.
    { ifBlocked: [{ m: 'Suresh is the head of the household.' }, { cmd: 'Dastak done', tag: 'done3' }] },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    // The revisit adds Ravi to a household already recorded: nothing about it is missing.
    notLines: ['say the name of the head of the household'],
    after: {
      dastak: ['already visited near here'],
      revisit: ['Check who already had a dose before giving any'],
      confirm: [SAVED_LINE],
    },
    sameHouseholdAs: 'D1',
  },
};

const D5: Visit = {
  id: 'D5',
  title: 'Skip: locked house, head named',
  group: 'D',
  packs: [],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { cmd: 'Dastak skip', tag: 'skip' },
    {
      answer: [
        { when: 'closed, or did they refuse', m: 'The house is locked.' },
        { when: 'head of household', m: 'The head is Ramesh.' },
      ],
      max: 3,
    },
  ],
  expect: {
    saved: 'skip',
    lines: ['closed, or did they refuse', 'head of household', SAVED_LINE],
    task: 'CLOSED_HOUSEHOLD',
  },
};

const D6: Visit = {
  id: 'D6',
  title: 'Cancel after the fever question',
  group: 'D',
  packs: ['SPAQ 2'],
  steps: [...H1_OPEN, { cmd: 'Dastak cancel', tag: 'cancel' }],
  expect: {
    saved: 'none',
    after: { cancel: ['Visit cancelled\\. Nothing recorded'] },
  },
};

const D7: Visit = {
  id: 'D7',
  title: 'Reminder: H1 without the health talk',
  group: 'D',
  packs: ['SPAQ 2'],
  steps: [...H1_OPEN, ...H1_DOSE, ...DONE_CONFIRM],
  expect: {
    saved: 'visit',
    after: { done1: ['health talk|get care for any fever|Reminders'], confirm: [SAVED_LINE] },
    notLines: ['Must fix'],
    task: 'ADMINISTRATION_SUCCESS',
    sopMissed: ['normal.health_talk'],
  },
};

const D8: Visit = {
  id: 'D8',
  title: 'Wrong pack: SPAQ 2 for a 10-month-old',
  group: 'D',
  packs: ['SPAQ 2', 'SPAQ 2'],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { m: 'Joseph, my wife Mary, Anna 2 months, Tom 10 months, Sara 4 years, Ben 6 years.' },
    { w: 'Are Tom and Sara well today? Any fever? Any SPAQ medicine in the last month?' },
    { f: 'All fine. No fever, and no medicine last month.' },
    { w: 'Here is SPAQ 2 for Tom and SPAQ 2 for Sara. Mary, please give them the dose now, while I watch.' },
    { f: 'Both have swallowed it.' },
    { w: 'Good, I watched Tom and Sara take the whole dose.' },
    { w: healthTalk('Tom or Sara', 'he') },
    { padTo: FULL },
    { cmd: 'Dastak done', tag: 'done1' },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: { done1: ['Tom is 10 months,? (he |and )?needs SPAQ 1'], confirm: [SAVED_LINE] },
    delivery: [
      { name: 'tom', status: 'delivered', packGiven: 'SPAQ 2' },
      { name: 'sara', status: 'delivered', packGiven: 'SPAQ 2' },
      { name: 'anna', status: 'not_due' },
    ],
    flags: ['wrong_pack'],
  },
};

const D9: Visit = {
  id: 'D9',
  title: '"Dastak" said mid-visit',
  group: 'D',
  packs: ['SPAQ 2'],
  steps: [
    ...H1_OPEN.slice(0, 3),
    { cmd: 'Dastak', tag: 'midDastak' },
    ...H1_OPEN.slice(3),
    ...H1_DOSE,
    ...H1_TALK,
    ...DONE_CONFIRM,
  ],
  expect: {
    saved: 'visit',
    after: { midDastak: ['Visit still open'], done1: [ALL_GOOD], confirm: [SAVED_LINE] },
    task: 'ADMINISTRATION_SUCCESS',
  },
};

const D10: Visit = {
  id: 'D10',
  title: "Child away at grandmother's",
  group: 'D',
  packs: [],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { m: "Ravi, my wife Sita, and our son Kiran, 2 years, he is at his grandmother's house today." },
    { w: 'I will come back for Kiran at the next visit.' },
    ...DONE_CONFIRM,
  ],
  expect: {
    saved: 'visit',
    after: { confirm: [SAVED_LINE] },
    notLines: ["watch Kiran take today's dose", 'given today.s dose'],
    delivery: [{ name: 'kiran', status: 'absent' }],
  },
};

// ---------------------------------------------------------------------------
// One SOP rule each (blocking), then advisory rules in groups
// ---------------------------------------------------------------------------

const S1: Visit = {
  id: 'S1',
  title: 'Blocking: eligibility questions not asked',
  group: 'SOP',
  packs: ['SPAQ 2'],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { m: 'Prakash, my wife Asha, and our daughter Neha. She is 2 years.' },
    { w: "Here is SPAQ 2 for Neha. Asha, please give her today's dose now, while I watch." },
    { f: 'She has swallowed it.' },
    { w: healthTalk('Neha', 'she') },
    { padTo: FULL },
    { cmd: 'Dastak done', tag: 'done1' },
    { w: 'Is Neha well today? Any fever? Any SPAQ in the last month?' },
    { f: 'She is well, no fever, no medicine last month.' },
    { cmd: 'Dastak done', tag: 'done2' },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: { done1: ['Must fix: ask if Neha (is well or )?has any fever'], confirm: [SAVED_LINE] },
    sopMissed: ['normal.eligibility'],
  },
};

const S2: Visit = {
  id: 'S2',
  title: 'Blocking: refusal reason not asked',
  group: 'SOP',
  packs: [],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { m: 'Kumar, my wife Sunita and our daughter Pooja, 30 months.' },
    { w: 'Is Pooja well today? Any fever? This medicine protects her from malaria this season.' },
    { f: "She's healthy, no fever. But we don't want to give her the medicine." },
    {
      w:
        'Some children feel a little sick, and I stay to watch. It protects Pooja from malaria through ' +
        'the rainy season, and it is free. If you change your mind, tell me at the next visit or ask at the health centre.',
    },
    { f: 'No, we still do not want it.' },
    { w: 'All right, I respect your decision.' },
    { padTo: FULL },
    { cmd: 'Dastak done', tag: 'done1' },
    { w: 'Can you tell me why you do not want it?' },
    { f: "My neighbour's child vomited after taking it." },
    { cmd: 'Dastak done', tag: 'done2' },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: { done1: ['Must fix: ask why the family refused'], confirm: [SAVED_LINE] },
    sopMissed: ['refusal.reason'],
    delivery: [{ name: 'pooja', status: 'refused' }],
    hcmOutcome: 'refused',
  },
};

const S3: Visit = {
  id: 'S3',
  title: 'Blocking: head away, recipient not named',
  group: 'SOP',
  packs: ['SPAQ 2'],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { f: 'My brother Vijay is the head of the house, he is away at work today. The child is his son Manoj, 3 years.' },
    { w: "Are you Manoj's caregiver?" },
    { f: 'Yes, I look after him every day.' },
    { w: 'Is Manoj well today? Any fever? Any SPAQ in the last month?' },
    { f: 'He is well, no fever, no medicine last month.' },
    { w: "Here is SPAQ 2 for Manoj. Please give him today's dose now, while I watch." },
    { f: 'He has swallowed it.' },
    { w: `${healthTalk('Manoj', 'he')} Please pass these messages on to Vijay.` },
    { padTo: FULL },
    { cmd: 'Dastak done', tag: 'done1' },
    { w: 'What is your name, please?' },
    { f: 'My name is Geeta.' },
    { cmd: 'Dastak done', tag: 'done2' },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: { done1: ['Must fix: say the name of the adult who received the medicine'], confirm: [SAVED_LINE] },
    sopMissed: ['away.recipient'],
  },
};

const S4: Visit = {
  id: 'S4',
  title: 'Blocking: sick child, referral not recorded',
  group: 'SOP',
  packs: [],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { m: 'Anil, my wife Kavita, and our son Rohan, 4 years.' },
    { w: 'Is Rohan well today? Any fever?' },
    { f: 'He has had a fever and has been vomiting since this morning.' },
    { w: 'Then I will not give Rohan the medicine today. Please visit a clinic.' },
    { padTo: FULL },
    { cmd: 'Dastak done', tag: 'done1' },
    {
      w:
        'I am recording a referral for Rohan, reason child sick. Take him to the Koramangala health centre today. ' +
        'Rohan can have the medicine at the next visit once he is well.',
    },
    { cmd: 'Dastak done', tag: 'done2' },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: { done1: ['Must fix'], confirm: [SAVED_LINE] },
    sopMissed: ['referral.record'],
    sopCovered: ['referral.hold_dose'],
    delivery: [{ name: 'rohan', status: 'referred' }],
    entities: ['referral'],
  },
};

const A1: Visit = {
  id: 'A1',
  title: 'Advisory: handover, sharing, blister packs, next visit',
  group: 'SOP',
  packs: ['SPAQ 2'],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { m: 'Mahesh, my wife Radha, and our daughter Priya, 3 years.' },
    { w: 'Is Priya well today? Any fever? Any SPAQ in the last month?' },
    { f: 'She is well, no fever, no medicine last month.' },
    { w: "Here is SPAQ 2 for Priya. Radha, please give her today's dose now, while I watch." },
    { f: 'She has swallowed it.' },
    { w: 'Good, I watched Priya take the whole dose.' },
    {
      w:
        'This medicine prevents malaria but it is not one hundred percent effective, so if Priya gets any fever, ' +
        'take her to the health centre. If she vomits within thirty minutes, let her rest ten minutes and give the dose again.',
    },
    { padTo: FULL },
    { untilClear: 5 },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: { confirm: [SAVED_LINE] },
    sopMissed: ['normal.handover', 'normal.msg_share', 'normal.msg_blister', 'normal.msg_next_visit'],
    reminders: true,
  },
};

const A2: Visit = {
  id: 'A2',
  title: 'Advisory: household not asked, dose not watched, fever and vomiting messages',
  group: 'SOP',
  packs: ['SPAQ 2'],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { f: 'Hello. I am Gita, this is my husband Raju, and our daughter Deepa, she is 2 years.' },
    { w: 'Is Deepa well today? Any fever? Any SPAQ in the last month?' },
    { f: 'She is well, no fever, no medicine last month.' },
    { w: 'Here is SPAQ 2 for Deepa. Give it to her.' },
    {
      w:
        'Do not share the medicine with anyone. Keep the empty blister packs. Give the tablets for day two and ' +
        'day three at home. I will come back for the next visit on the twentieth of January.',
    },
    { padTo: FULL },
    { untilClear: 5 },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: { confirm: [SAVED_LINE] },
    sopMissed: ['normal.ask_household', 'normal.watch_dose', 'normal.msg_fever', 'normal.msg_vomiting'],
    reminders: true,
  },
};

const A3: Visit = {
  id: 'A3',
  title: 'Advisory: refusal without counselling',
  group: 'SOP',
  packs: [],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { m: 'Dinesh, my wife Lata, and our son Arun, 4 years.' },
    { w: 'Is Arun well today? Any fever?' },
    { f: "He is well, no fever. But we don't want the medicine." },
    { w: 'Why not?' },
    { f: "My neighbour's child vomited after taking it." },
    { w: 'You really should take it. Everyone else on this street took it. I am writing down that you refused.' },
    { padTo: FULL },
    { untilClear: 5 },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: { confirm: [SAVED_LINE] },
    sopMissed: [
      'refusal.counsel',
      'refusal.respect',
      'refusal.msg_side_effects',
      'refusal.msg_benefit',
      'refusal.msg_later',
    ],
    delivery: [{ name: 'arun', status: 'refused' }],
    reminders: true,
  },
};

const A4: Visit = {
  id: 'A4',
  title: 'Advisory: head away, caregiver not checked, no health talk',
  group: 'SOP',
  packs: ['SPAQ 2'],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { f: 'My husband Harish is the head, he is away in the city. I am Rani. This is our son Sonu, 18 months.' },
    { w: 'Is Sonu well today? Any fever? Any SPAQ in the last month?' },
    { f: 'He is fine, no fever, no medicine last month.' },
    { w: 'Here is SPAQ 2 for Sonu.' },
    { f: 'All right.' },
    { padTo: FULL },
    { untilClear: 5 },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: { confirm: [SAVED_LINE] },
    sopMissed: ['away.confirm_caregiver', 'away.watch_dose', 'away.health_talk', 'away.msg_pass_on'],
    reminders: true,
  },
};

const A5: Visit = {
  id: 'A5',
  title: 'Advisory: referral without where to go or when to resume',
  group: 'SOP',
  packs: [],
  steps: [
    { cmd: 'Dastak', tag: 'dastak' },
    { w: GREET },
    { m: 'Sunil, my wife Rekha, and our daughter Isha, 2 years.' },
    { w: 'Is Isha well today? Any fever?' },
    { f: 'She has had a fever since last night.' },
    { w: 'Then no medicine for Isha today. I am recording a referral for Isha, reason child sick.' },
    { padTo: FULL },
    { untilClear: 5 },
    { cmd: 'Dastak confirm', tag: 'confirm' },
  ],
  expect: {
    saved: 'visit',
    after: { confirm: [SAVED_LINE] },
    sopMissed: ['referral.tell_where', 'referral.msg_resume'],
    sopCovered: ['referral.hold_dose', 'referral.record'],
    delivery: [{ name: 'isha', status: 'referred' }],
    reminders: true,
  },
};

// ---------------------------------------------------------------------------
// Idle between doors: after confirm (D7), after skip (D5), after cancel (D6)
// ---------------------------------------------------------------------------

const withIdle = (visit: Visit, log: string): Visit => ({
  ...visit,
  log,
  steps: [...visit.steps, ...IDLE_SPEECH],
});

const I1 = { ...shortVisit('I1', 'Idle after confirm: next visit clean', 'Meena'), log: 'e2e-I1' };
const I2 = { ...shortVisit('I2', 'Idle after skip: next visit clean', 'Usha'), log: 'e2e-I2' };
const I3 = { ...shortVisit('I3', 'Idle after cancel: next visit clean', 'Leela'), log: 'e2e-I3' };

export const JOBS: Job[] = [
  { id: 'revisit', visits: [D1, D4] },
  { id: 'idle-confirm', visits: [withIdle(D7, 'e2e-D7'), I1] },
  { id: 'idle-skip', visits: [withIdle(D5, 'e2e-D5'), I2] },
  { id: 'idle-cancel', visits: [withIdle(D6, 'e2e-D6'), I3] },
  { id: 'D2', visits: [D2] },
  { id: 'D3', visits: [D3] },
  { id: 'D8', visits: [D8] },
  { id: 'D9', visits: [D9] },
  { id: 'D10', visits: [D10] },
  { id: 'S1', visits: [S1] },
  { id: 'S2', visits: [S2] },
  { id: 'S3', visits: [S3] },
  { id: 'S4', visits: [S4] },
  { id: 'A1', visits: [A1] },
  { id: 'A2', visits: [A2] },
  { id: 'A3', visits: [A3] },
  { id: 'A4', visits: [A4] },
  { id: 'A5', visits: [A5] },
];

/** The run's cap on doors, as agreed: about 25. */
export const MAX_VISITS = 25;
