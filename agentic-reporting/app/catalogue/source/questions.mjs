// After-campaign questions first: the campaigns are over.
export default [
  ["What did the campaign achieve?", "campaign-review"], ["Did we reach our target?", "final-coverage"], ["Did each cycle go better than the last?", "cycle-comparison"],
  ["Did we lose children between cycles?", "cycle-drop-off"], ["What should each area do differently next time?", "lessons-by-area"], ["Which areas were behind target?", "performance-by-area"],
  ["Who was never reached?", "never-reached"], ["Why did some people not get the medicine or net?", "why-not-given"], ["Can I trust these numbers?", "data-quality"],
  ["Where did the stock not add up?", "stock-gaps"], ["Was the target right?", "target-check"], ["What can I send to partners?", "partner-summary"],
  ["Which areas needed a look?", "areas-to-check"], ["Where did people keep refusing?", "repeat-refusals"], ["Did the people we referred get care?", "referral-completion"],
  ["What side effects were reported?", "side-effect-follow-up"], ["Where did the supplies go?", "stock-ledger"], ["What did each distributor do with their stock?", "distributor-accountability"],
  ["How did one cycle go?", "cycle-summary"], ["Who did we register?", "registration"], ["Did we follow the plan?", "plan-and-actual"],
  ["How was the campaign going on a given day?", "daily-progress"], ["Did we speed up or slow down?", "day-by-day"], ["Which places hardly started?", "low-activity"],
  ["Which places still had people to reach?", "mop-up"], ["Where did we run out of stock?", "stock-out-risk"], ["Who did not sync their phone?", "sync-status"],
  ["Was low progress real, or just late data?", "hidden-progress"], ["Were teams overloaded?", "team-workload"], ["Did staff come to work?", "attendance"],
  ["What did supervisors find?", "supervision"], ["What did people complain about?", "complaints"], ["What problems came up?", "issues-log"],
].map(([ask, report]) => ({ ask, report }));
