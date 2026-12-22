"""Simulated supervisor behaviour for the demo and for measuring the workflow metrics.

A real supervisor makes these calls. Here, to replay a campaign day without a human,
a flag that matches a planted anomaly is validated, actioned and closed; anything else
is dismissed with a reason. The ground truth is used ONLY to simulate that judgement,
never by the detection rules. Response delays are seeded random so runs repeat.
"""
import random

from . import workflow as wf

DISMISS_REASONS = {
    "delivery_rate": "Dense compound; deliveries were genuine (confirmed with team lead).",
    "delivery_time_window": "Team finished a late household visit; within what we allow.",
    "device_not_synced": "Known poor signal in the area at midday.",
    "load_mismatch": "Small counting gap, reconciled at the stock point.",
    "skipped_households": "Households were refusals or not at home; recorded on paper.",
    "location_outside_area": "GPS drift near the ward edge.",
    "duplicate_beneficiary": "Re-registration of the same child, merged.",
}
MIN = 60_000


def simulate_supervisors(store, ds, seed=11):
    rng = random.Random(seed)
    planted = {(r.check, r.subject_id) for r in ds.truth.itertuples() if r.kind == "planted"}
    for f in store.flags():
        actor, t = f["supervisor_id"], f["detected_ts"]
        t += rng.randint(3, 20) * MIN
        wf.transition(store, f["flag_id"], actor, wf.IN_REVIEW, t, "picked up")
        t += rng.randint(2, 15) * MIN
        if (f["check"], f["subject_id"]) in planted:
            wf.transition(store, f["flag_id"], actor, wf.VALIDATED, t, "data checked: confirmed")
            t += rng.randint(10, 40) * MIN
            wf.transition(store, f["flag_id"], actor, wf.ACTION, t, "check-in with team lead done")
            t += rng.randint(15, 90) * MIN
            wf.transition(store, f["flag_id"], actor, wf.CLOSED, t, "resolved")
        else:
            wf.transition(store, f["flag_id"], actor, wf.DISMISSED, t, "false alarm",
                          reason=DISMISS_REASONS[f["check"]])
