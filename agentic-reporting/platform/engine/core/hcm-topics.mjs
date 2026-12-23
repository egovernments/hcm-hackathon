// The Kafka topic of HCM each field event would come from. A real connection replaces only the feeder.
// null: HCM publishes nothing for it today, so ours is always simulated. Names differ between installations.
export const HCM_TOPICS = {
  "delivery.recorded_batch": "save-project-task-topic",
  "visit.recorded_batch": "save-project-task-topic",
  "refusal.reported": "save-project-task-topic", // a delivery with the status BENEFICIARY_REFUSED
  "stock.received": "save-stock-topic",
  "stock.level": "save-stock-reconciliation-topic",
  "side_effect.reported": "save-side-effect-topic",
  "sync.up": "save-project-task-topic", // no event of its own: worked out from the records that arrived
  "stock.reported_out": null,
  "report.received": null,
  "sync.down": null,
  login: null,
};
export const NOT_IN_HCM = "HCM doesn't report this today";
