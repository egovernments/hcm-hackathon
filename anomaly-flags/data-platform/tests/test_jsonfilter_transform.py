import math

import pytest

from extract import allowlist as al
from extract.jsonfilter import filter_details, sql_expression, validate_value
from extract.transform import QuarantineRow, transform_batch, transform_row

KEY = bytes(range(1, 33))
TASK = al.load().tables["project_task"]
KEYS = TASK.json[0].keys


def test_unknown_and_personal_keys_are_dropped_silently():
    raw = {"cycleIndex": 1, "householdHeadName": "A B", "name": "C", "age": 30, "gender": "F", "height": 100,
           "uniqueBeneficiaryId": "U1", "memberCount": 4, "latitude": 12.5, "longitude": 77.5, "previousLatitude": 1.0,
           "previousLongitude": 2.0}
    clean, rejected = filter_details(raw, KEYS)
    assert clean == {"cycleIndex": 1}                                    # coordinates are not approved keys: dropped like any other
    assert rejected == []
    assert "A B" not in repr(clean)


def test_non_dict_inputs_yield_nothing():
    for v in (None, [], "x", 5, [{"cycleIndex": 1}]):
        assert filter_details(v, KEYS) == ({}, [])


@pytest.mark.parametrize("jtype,good,bad", [
    ("integer", [0, 3, -1], [1.5, "1", True, None, {"a": 1}, [1], 10**13]),
    ("number", [1, 1.5, -12.97], ["1.5", True, float("nan"), float("inf"), {"a": 1}, 10**7]),
    ("boolean", [True, False], [1, 0, "true", None]),
    ("token", ["DELIVERY", "HOUSE_TO_HOUSE", "a b-c.d"], ["a@example.com", "x" * 41, "", {"k": "v"}, ["a"], 5, "a;b"]),
    ("date_like", [1700000000000, 1700000000, "2025-01-05", "2025-01-05T10:00:00Z", "05/01/2025"],
     ["yesterday", "John Smith", -1, 5_000_000_000_000, {"d": 1}, True]),
])
def test_value_validation_by_type(jtype, good, bad):
    for v in good:
        assert validate_value(jtype, v), (jtype, v)
    for v in bad:
        assert not validate_value(jtype, v), (jtype, v)


def test_bad_value_under_approved_key_is_rejected_by_name_only_and_never_stored():
    clean, rejected = filter_details({"cycleIndex": "Ramesh Kumar", "doseIndex": {"nested": "Ramesh"}, "taskStatus": "DELIVERED"}, KEYS)
    assert clean == {"taskStatus": "DELIVERED"}
    assert sorted(rejected) == ["cycleIndex", "doseIndex"]
    assert "Ramesh" not in repr((clean, rejected))


def test_sql_expression_names_only_approved_keys_and_guards_every_one():
    sql = sql_expression("x", TASK.json[0])
    for k in KEYS:
        assert f"'{k.name}'" in sql
    for personal in ("householdHeadName", "uniqueBeneficiaryId", "memberCount", "gender", "height", "age'", "name'"):
        assert personal not in sql
    assert sql.count("jsonb_typeof") >= len(KEYS)
    assert "*" not in sql and sql.endswith("AS details")
    assert "additionaldetails #" not in sql and "additionaldetails::" not in sql  # the whole object is never selected


def test_transform_project_task_pseudonymises_and_filters_and_leaves_no_raw_worker_id():
    raw = {"id": "T1", "createdby": "AAAA-1111", "clientcreatedby": "bbbb-2222", "status": "DELIVERED",
           "details": {"cycleIndex": 1, "householdHeadName": "X Y", "latitude": 1.0}}
    out, rej = transform_row(TASK, raw, KEY)
    assert out["createdby_pseudo"].startswith("p1_") and out["clientcreatedby_pseudo"].startswith("p1_")
    assert out["details"] == {"cycleIndex": 1}
    assert "createdby" not in out and "clientcreatedby" not in out
    blob = repr(out).lower()
    assert "aaaa-1111" not in blob and "bbbb-2222" not in blob and "x y" not in blob


def test_transform_stock_keeps_facility_ids_raw_and_pseudonymises_staff_parties():
    stock = al.load().tables["stock"]
    raw = {"id": "S1", "senderid": "WH-1", "sendertype": "WAREHOUSE", "receiverid": "Staff-9", "receivertype": "STAFF",
           "createdby": "creator-1", "clientcreatedby": None}
    out, _ = transform_row(stock, raw, KEY)
    assert out["sender_ref"] == "WH-1"           # facility: kept exactly as received, NOT a worker pseudonym
    assert out["receiver_ref"].startswith("p1_")
    assert "staff-9" not in repr(out).lower() and "creator-1" not in repr(out).lower()
    assert out["clientcreatedby_pseudo"] is None


@pytest.mark.parametrize("bad", ["SOMETHING_NEW", None, "", "  "])
def test_transform_stock_quarantines_unknown_party_type_instead_of_guessing(bad):
    stock = al.load().tables["stock"]
    raw = {"id": "S1", "senderid": "Secret-Id-77", "sendertype": bad, "receiverid": "WH-1", "receivertype": "WAREHOUSE"}
    with pytest.raises(QuarantineRow) as e:
        transform_row(stock, raw, KEY)
    assert e.value.reason == "stock.sender_ref:unknown_party_type"
    assert "secret-id-77" not in str(e.value).lower() and "something_new" not in str(e.value).lower()


def test_transform_batch_drops_quarantined_rows_and_reports_only_aggregates():
    stock = al.load().tables["stock"]
    ok = {"id": "S1", "senderid": "WH-1", "sendertype": "WAREHOUSE", "receiverid": "u-1", "receivertype": "STAFF"}
    bad_sender = {"id": "S2", "senderid": "leak-1", "sendertype": "NEW", "receiverid": "u-2", "receivertype": "STAFF"}
    bad_receiver = {"id": "S3", "senderid": "WH-1", "sendertype": "WAREHOUSE", "receiverid": "leak-2", "receivertype": None}
    good, rejected, quarantined = transform_batch(stock, [ok, bad_sender, bad_receiver, bad_sender], KEY)
    assert [g["id"] for g in good] == ["S1"]
    assert quarantined == {"stock.sender_ref:unknown_party_type": 2, "stock.receiver_ref:unknown_party_type": 1}
    assert rejected == {}
    blob = repr((good, rejected, quarantined)).lower()
    assert "leak-1" not in blob and "leak-2" not in blob and "u-2" not in blob


def test_transform_batch_counts_rejected_json_values_by_key_name_only():
    rows = [{"id": "1", "details": {"cycleIndex": "Ramesh"}}, {"id": "2", "details": {"cycleIndex": "Sita"}}]
    good, rejected, quarantined = transform_batch(TASK, rows, KEY)
    assert len(good) == 2 and rejected == {"additionaldetails.cycleIndex": 2} and quarantined == {}
    assert "ramesh" not in repr(rejected).lower()


def test_transform_project_staff_uses_same_pseudonym_as_task_creator():
    staff = al.load().tables["project_staff"]
    a, _ = transform_row(staff, {"id": "1", "staffid": "Worker-1"}, KEY)
    b, _ = transform_row(TASK, {"id": "1", "createdby": " worker-1 "}, KEY)
    assert a["staff_pseudo"] == b["createdby_pseudo"]
