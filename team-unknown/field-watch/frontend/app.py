"""Supervisor home page. Run with: streamlit run app.py"""
import os
import re
from typing import Any, Dict, List, Optional

import altair as alt
import pandas as pd
import streamlit as st

from api_client import ApiError, EngineClient, StaleFlag, parse_time, safe_evidence
from demo_client import DemoClient

STATUSES = {"NEW": "New", "IN_REVIEW": "In review", "VALIDATED": "Confirmed", "ACTION": "Action recorded",
            "CLOSED": "Closed", "DISMISSED": "Dismissed"}
OPEN = ["NEW", "IN_REVIEW", "VALIDATED", "ACTION"]
MOVES = {"START_REVIEW": "Start review", "CONFIRM": "Confirm", "RECORD_ACTION": "Record action", "CLOSE": "Close",
         "DISMISS": "Dismiss"}
ACTION_TYPES = {"CALL": "Call", "VISIT": "Visit", "RETRAIN": "Retrain", "STOCK_RECOUNT": "Recount stock",
                "DATA_FIX": "Fix the data", "OTHER": "Other"}
REASONS = {"BULK_ENTRY": "Records entered together", "GPS_ERROR": "GPS error", "APPROVED_HOURS": "Hours were approved",
           "SHARED_DEVICE": "Shared device", "AREA_CHANGED": "Area was changed",
           "THRESHOLD_TOO_STRICT": "Limit is too strict", "OTHER": "Other"}
CONTEXT = {"contact_made": "Contact made", "finding": "Finding", "action_type": "Action type", "action_due": "Action due",
           "outcome": "Outcome"}
NEEDS_INPUT = ("CONFIRM", "RECORD_ACTION", "CLOSE", "DISMISS")
PRIVACY_HINT = "Do not write names, places or anything about a child."

state = st.session_state


def label(names: Dict[str, str], value: Any) -> str:
    return names.get(value) or str(value or "").replace("_", " ").capitalize()


def plain(text: Any) -> str:
    """Show text from the API literally, never as Markdown."""
    return re.sub(r"([!-/:-@\[-`{-~])", r"\\\1", " ".join(str(text).split()))


def when(value: Optional[str]) -> str:
    time = parse_time(value)
    return time.strftime("%d %b %Y, %H:%M UTC") if time else "Not set"


def number(value: Any) -> str:
    return "%.10g" % value if isinstance(value, (int, float)) else "Not given"


def load_flag(flag_id: int) -> None:
    """Keep the loaded flag. Its row_version must be the one the user saw, so reruns do not fetch it again."""
    state.flag = None
    state.flag = state.client.flag(flag_id)


def send(action: str, **fields: Any) -> None:
    flag = state.flag
    try:
        state.flag = state.client.transition(flag["id"], action, flag["row_version"], **fields)
        state.message = ("success", "Saved. The flag is now: %s." % label(STATUSES, state.flag["status"]))
        state.form = None
    except StaleFlag:
        state.form = None
        try:
            load_flag(flag["id"])
            state.message = ("warning", "This flag was changed after you opened it, so your change was not saved. "
                                        "The latest version is shown now. Check it, then try again.")
        except ApiError as e:
            state.message = ("error", "This flag was changed after you opened it, so your change was not saved. "
                                      "It could not be reloaded: %s" % e)
    except ApiError as e:
        state.message = ("error", str(e))
    st.rerun()


def show_message() -> None:
    slot = st.container()  # always present, so a message does not shift the form below it
    message = state.pop("message", None)
    if message:
        {"success": slot.success, "warning": slot.warning, "error": slot.error}[message[0]](plain(message[1]))


def show_summary(summary: Dict[str, Any]) -> None:
    demo = " (demo)" if state.client.is_demo else ""
    for column, name, key, hint in zip(st.columns(3), ("Open", "High", "Escalated"), ("open", "high", "escalated"),
                                       ("Flags not closed or dismissed", "Open flags with high severity",
                                        "Open flags passed to a higher level")):
        column.metric(name + demo, summary[key], help=hint, border=True)


def show_areas(areas: List[Dict[str, Any]]) -> None:
    st.subheader("Areas")
    if not areas:
        st.info("No area has open flags.")
        return
    st.dataframe(pd.DataFrame([{"Area": a["area_path"], "Open": a["open"], "High": a["high"]} for a in areas]),
                 hide_index=True, width="stretch")


def show_list(areas: List[Dict[str, Any]]) -> Optional[int]:
    st.subheader("Flags worth checking")
    left, right = st.columns(2)
    statuses = left.multiselect("Status", list(STATUSES), default=OPEN, format_func=lambda s: label(STATUSES, s),
                                placeholder="All statuses", key="status_filter")
    paths = {state.get("area_filter")} - {None}
    for a in areas:  # offer every level above an area too: d1/b1/a1/ gives d1/, d1/b1/ and d1/b1/a1/
        parts = a["area_path"].strip("/").split("/")
        paths.update("/".join(parts[:n]) + "/" for n in range(1, len(parts) + 1))
    state.area_filter = state.get("area_filter")  # keeps the choice when the options change
    area = right.selectbox("Area", sorted(paths), index=None, placeholder="All areas", accept_new_options=True,
                           key="area_filter", help="Choose an area or type a path. It includes every area below it.")
    try:
        items, total = state.client.flags(statuses, area)
    except ApiError as e:
        st.error(plain(e))
        return state.get("picked")

    if items:
        st.dataframe(pd.DataFrame([{
            "Flag": f["id"], "Severity": label({}, f["severity"]), "Status": label(STATUSES, f["status"]),
            "Event time": when(f["event_at"]), "Title": f["title"], "Area": f["area_path"], "Escalated": "Yes" if f["level"] > 1 else "",
        } for f in items]), hide_index=True, width="stretch")
        st.caption("Showing %d of %d. Highest severity first, then newest event." % (len(items), total))
    else:
        st.info("No flags match these filters.")

    names = {f["id"]: "%s: %s (%s)" % (f["id"], f["title"], f["area_path"]) for f in items}
    picked = state.get("picked")
    if picked is not None:
        names.setdefault(picked, "%s: not in this list" % picked)  # stay on a flag that a change moved out of the filter
    state.picked = picked
    return st.selectbox("Open a flag", list(names), index=None, format_func=lambda i: names.get(i, str(i)),
                        placeholder="Choose a flag", key="picked")


def show_actions(flag: Dict[str, Any]) -> None:
    actions = flag["allowed_actions"]
    if not actions:
        st.caption("This flag is finished. No more steps are possible.")
        return
    for column, action in zip(st.columns(len(actions)), actions):
        if column.button(label(MOVES, action), key="do_" + action, width="stretch"):
            if action not in NEEDS_INPUT:
                send(action)
            state.form = (flag["id"], action)

    form = state.get("form")
    if not form or form[0] != flag["id"] or form[1] not in actions:
        return
    action, key = form[1], "%s_%s_" % (flag["id"], form[1])
    with st.form(key + "form"):
        fields: Dict[str, Any] = {}
        if action == "CONFIRM":
            text = st.text_area("What did you find?", value=flag["context"].get("finding") or "", max_chars=500,
                                help=PRIVACY_HINT, key=key + "finding")
            fields["context"] = {"finding": text.strip()}
        elif action == "RECORD_ACTION":
            kind = st.selectbox("Action type", list(ACTION_TYPES), index=None, placeholder="Choose an action",
                                format_func=ACTION_TYPES.get, key=key + "type")
            fields["context"] = {"action_type": kind}
        elif action == "CLOSE":
            text = st.text_area("What was the outcome?", max_chars=500, help=PRIVACY_HINT, key=key + "outcome")
            fields["context"] = {"outcome": text.strip()}
        else:
            fields["reason_code"] = st.selectbox("Reason", list(REASONS), index=None, placeholder="Choose a reason",
                                                 format_func=REASONS.get, key=key + "reason")
            fields["note"] = st.text_area("Note", max_chars=500, help=PRIVACY_HINT, key=key + "note").strip()
        if action != "RECORD_ACTION":
            st.caption(PRIVACY_HINT)
        if st.form_submit_button("Save: " + MOVES[action], type="primary"):
            send(action, **fields)


def show_activity(flag_id: int) -> None:
    demo = " (demo, made up)" if state.client.is_demo else ""
    st.markdown("**Deliveries per hour%s**" % demo)
    try:
        activity = state.client.activity(flag_id)
    except ApiError as e:
        st.error(plain(e))
        return
    if not activity["hours"]:
        st.info("The engine has no hourly counts for this flag.")
        return
    data = pd.DataFrame(activity["hours"])
    data["label"] = data["hour"].map("{:02d}:00".format)
    st.altair_chart(alt.Chart(data).mark_bar(color="#2a78d6", cornerRadiusEnd=4).encode(
        x=alt.X("label:O", title="Hour of day (campaign time zone)", axis=alt.Axis(labelAngle=0, labelOverlap=True),
                scale=alt.Scale(domain=["%02d:00" % h for h in range(24)], paddingInner=0.2)),
        y=alt.Y("deliveries:Q", title="Deliveries", axis=alt.Axis(tickMinStep=1, format="d")),
        tooltip=[alt.Tooltip("label:O", title="Hour"), alt.Tooltip("deliveries:Q", title="Deliveries")],
    ).properties(height=240), use_container_width=True)
    st.caption("Day: %s. Last sync: %s." % (plain(activity["date"]), when(activity["last_sync_at"])))
    with st.expander("Hourly counts as a table"):
        st.dataframe(data[["label", "deliveries"]].rename(columns={"label": "Hour", "deliveries": "Deliveries"}),
                     hide_index=True)
    if activity["other_flags"]:
        st.caption("Other flags with the same worker reference: %s" % ", ".join(str(i) for i in activity["other_flags"]))


def show_detail(flag: Dict[str, Any]) -> None:
    st.subheader(plain(flag["title"]) + (" (demo)" if state.client.is_demo else ""))
    st.caption("Worth checking. Flag %s, %s severity, %s, level %s. Area %s. Worker reference %s." % (
        flag["id"], plain(flag["severity"]), label(STATUSES, flag["status"]).lower(), flag["level"],
        plain(flag["area_path"]), plain(flag["worker_ref"] or "not given")))
    show_message()
    st.markdown(plain(flag["explanation"]))
    st.info("**There may be a good reason.** " + plain(flag["innocent_reason"]))

    measured, limit = st.columns(2)
    measured.metric("Measured", number(flag["measured"]))
    limit.metric("Limit", number(flag["threshold"]))
    st.caption("Rule %s, version %s" % (plain(flag["rule"]["id"]), flag["rule"]["version"]))
    show_actions(flag)

    st.markdown("**Times**")
    st.table(pd.DataFrame([("Event", when(flag["event_at"])), ("Detected", when(flag["detected_at"])),
                           ("Start review by", when(flag["ack_due_at"])), ("Finish by", when(flag["close_due_at"]))],
                          columns=["Step", "Time"]).set_index("Step"))

    st.markdown("**Evidence**")
    evidence, hidden = safe_evidence(flag["evidence"])
    if evidence:
        st.dataframe(pd.DataFrame([(label({}, k), str(v)) for k, v in evidence.items()], columns=["Item", "Value"]),
                     hide_index=True, width="stretch")
    else:
        st.caption("No evidence to show.")
    if hidden:
        st.caption("%d evidence item(s) not shown, because they may hold private data." % hidden)

    recorded = [(name, label(ACTION_TYPES, flag["context"][key]) if key == "action_type" else str(flag["context"][key]))
                for key, name in CONTEXT.items() if flag["context"].get(key)]
    if recorded:
        st.markdown("**Recorded so far**")
        st.dataframe(pd.DataFrame(recorded, columns=["Item", "Value"]), hide_index=True, width="stretch")

    show_activity(flag["id"])

    st.markdown("**Audit trail**")
    st.dataframe(pd.DataFrame([{
        "Time": when(t["at"]), "By": t["actor"], "Step": label(MOVES, t["action"]), "From": label(STATUSES, t["from_status"]),
        "To": label(STATUSES, t["to_status"]), "Reason": label(REASONS, t["reason_code"]), "Note": t["note"] or "",
    } for t in flag["trail"]]), hide_index=True, width="stretch")


def main() -> None:
    st.set_page_config(page_title="FieldWatch", layout="wide")
    if "client" not in state:
        # Demo mode is only ever chosen by hand. A stopped engine never switches to made-up flags.
        state.client = DemoClient() if os.environ.get("FIELDWATCH_DEMO") == "1" else EngineClient.from_env()
    client = state.client

    title, refresh = st.columns([5, 1], vertical_alignment="bottom")
    title.title("FieldWatch" + (" (demo)" if client.is_demo else ""))
    if refresh.button("Refresh", width="stretch"):
        state.flag = None
    if client.is_demo:
        st.warning("**DEMO MODE.** Every flag and number on this page is made up. These are not results. "
                   "Changes stay in this browser session and are never sent to the engine.")
    try:
        health = client.health()
        st.caption("Engine: %s. Campaign data: %s." % (plain(health["status"]), plain(health["data"]).replace("\\_", " ")))
        if not client.is_demo and health["data"] != "ready":
            st.warning("The campaign day is not loaded, so flags and hourly counts may be missing or old.")
        summary = client.summary()
    except ApiError as e:
        show_message()
        st.error(plain(e))
        st.stop()

    show_summary(summary)
    left, right = st.columns(2, gap="large")
    with left:
        picked = show_list(summary["areas"])
        show_areas(summary["areas"])
    with right:
        if picked is None:
            st.info("Choose a flag to see why it is worth checking.")
            return
        if not state.get("flag") or state.flag["id"] != picked:
            try:
                load_flag(picked)
            except ApiError as e:
                show_message()
                st.error(plain(e))
                return
        show_detail(state.flag)


main()
