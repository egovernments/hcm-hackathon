"""Step 4: send the list to Kafka for the app. Reads the same ClickHouse views as Superset, so both always show the same rows.
One message per facility and day, with the full list; an empty list is sent too, so an old list never stays. Key = campaign|day|facility.
Again for one day: python -m engine.publish --day 2026-02-14 [--campaign ID] [--tenant kb]"""
import argparse
import json
import os
from collections import defaultdict

from .facts import ClickHouse, lit
from .store import LEVELS, Results

TOPIC = os.environ.get("NBA_TOPIC", "nba-recommendations")


def messages(results, campaign: str, tenant: str, day: str) -> list[tuple[str, dict]]:
    where, rows = f"WHERE campaign_number = {lit(campaign)} AND day = {lit(day)}", defaultdict(list)
    for r in results.ch.query(f"SELECT * FROM {results.db}.action_list {where} ORDER BY facility, rank"):
        rows[r["facility"]].append({
            "recommendationId": r["recommendation_id"], "rank": r["rank"], "severity": r["Severity"], "ruleId": r["rule_id"], "ruleVersion": r["rule_version"], "planId": r["plan_id"], "priority": r["priority"], "penalty": round(r["penalty"], 2),
            "source": r["source"], "issue": r["Issue"], "detail": r["Detail"], "action": r["Action for tomorrow"], "actionBy": r["action_by"], "reason": r["ai_reason"],
            "aiModel": r["ai_model"], "promptVersion": r["prompt_version"], "areas": r["areas"], "areaNames": r["area_names"], "workers": r["workers"],
            "children": r["children"], "daysInARow": r["days_in_a_row"], "campaignDay": r["campaign_day"], "campaignType": r["campaign_type"]})
    return [(f"{campaign}|{day}|{f['facility']}", {
        "tenantId": tenant, "campaignNumber": campaign, "day": day, "facility": f["facility"], "levels": {k: f[k] for k in LEVELS}, "facilityName": f["facility_name"], "runId": f["run_id"], "summary": f["summary"],
        "facts": {k: f[k] for k in ("target", "given", "coverage", "forecast", "plan")}, "recommendations": rows[f["facility"]]})
        for f in results.ch.query(f"SELECT * FROM {results.db}.facility_list {where} ORDER BY facility")]


def sender(env=os.environ):
    """Returns send(messages). The topic keeps the newest message of each key."""
    from confluent_kafka import KafkaException, Producer
    from confluent_kafka.admin import AdminClient, NewTopic
    conf = {"bootstrap.servers": env["KAFKA_BOOTSTRAP"]}
    admin = AdminClient(conf)
    if TOPIC not in admin.list_topics(timeout=10).topics:
        try:
            admin.create_topics([NewTopic(TOPIC, num_partitions=3, config={"cleanup.policy": "compact"})])[TOPIC].result(15)
        except KafkaException as e:
            if e.args[0].name() != "TOPIC_ALREADY_EXISTS":
                raise

    def send(msgs):
        failed, producer = [], Producer({**conf, "acks": "all", "enable.idempotence": True, "compression.type": "gzip", "message.timeout.ms": 30000})
        for key, value in msgs:
            producer.produce(TOPIC, json.dumps(value, ensure_ascii=False).encode(), key, on_delivery=lambda err, m: err and failed.append(str(err)))
            producer.poll(0)
        left = producer.flush(40)
        if failed or left:
            raise RuntimeError(f"Kafka: {len(failed) + left} of {len(msgs)} messages were not saved {failed[:1]}")
    return send


def publish(results, campaign, tenant, day, send) -> int:
    msgs = messages(results, campaign, tenant, day)
    send(msgs)
    return len(msgs)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--day", required=True); a.add_argument("--campaign", default=os.environ.get("NBA_CAMPAIGN")); a.add_argument("--tenant", default=os.environ.get("HCM_TENANT_ID"))
    a = a.parse_args()
    print(publish(Results(ClickHouse(prefix="OUT_CH"), os.environ.get("OUT_CH_NBA_DB", "nba")), a.campaign, a.tenant, a.day, sender()), "messages sent to", TOPIC)
