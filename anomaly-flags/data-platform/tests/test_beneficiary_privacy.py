"""Stage 2B (H3): beneficiary identifiers are pseudonymised in their own HMAC domain, and no residential location is extracted.
FABRICATED data only; no database is contacted."""
import hashlib
import hmac
import json
import logging
import re

import pytest

import loader_fixtures as fx
from extract import allowlist as al
from extract import build_queries as bq
from extract import loader as ld
from extract import pseudonym as ps
from extract.transform import transform_batch, transform_row

KEY = bytes(range(1, 33))
OTHER_KEY = bytes(range(2, 34))
ALLOW = al.load()
BEN = ALLOW.tables["project_beneficiary"]
SCOPE = bq.Scope((fx.P1, fx.P2), fx.T0, fx.T0 + 10**9)


# ------------------------------------------------------------------------------------------------ the function
def test_known_answer_vector_for_the_beneficiary_domain_is_independent_of_the_implementation():
    expected = "b1_" + hmac.new(KEY, b"niramaya/beneficiary/v1\x00" + b"ben-1", hashlib.sha256).hexdigest()
    assert ps.pseudonymize_beneficiary("BEN-1", KEY) == expected


def test_identical_beneficiary_ids_give_identical_pseudonyms_and_different_ids_differ():
    a = ps.pseudonymize_beneficiary(fx.BENEFICIARY_IDS[0], KEY)
    assert a == ps.pseudonymize_beneficiary(fx.BENEFICIARY_IDS[0], KEY) == ps.pseudonymize_beneficiary(f"  {fx.BENEFICIARY_IDS[0].lower()} ", KEY)
    assert len({ps.pseudonymize_beneficiary(b, KEY) for b in fx.BENEFICIARY_IDS}) == len(fx.BENEFICIARY_IDS)
    assert ps.pseudonymize_beneficiary(fx.BENEFICIARY_IDS[0], KEY) != ps.pseudonymize_beneficiary(fx.BENEFICIARY_IDS[0], OTHER_KEY)


def test_worker_and_beneficiary_pseudonyms_are_domain_separated():
    for raw in ("same-raw-value", fx.WORKER_A, "0F8F-AA"):
        w, b = ps.pseudonymize_worker(raw, KEY), ps.pseudonymize_beneficiary(raw, KEY)
        assert w != b
        assert w.removeprefix("p1_") != b.removeprefix("b1_")        # not merely the prefix: the HMAC digests differ too
        assert w.startswith("p1_") and b.startswith("b1_")
    assert ps._DOMAIN != ps._BENEFICIARY_DOMAIN and ps.PREFIX != ps.BENEFICIARY_PREFIX


def test_the_beneficiary_pseudonym_is_not_a_plain_hash_and_never_contains_the_raw_id():
    p = ps.pseudonymize_beneficiary("abc-123", KEY)
    assert "abc-123" not in p and hashlib.sha256(b"abc-123").hexdigest() not in p


@pytest.mark.parametrize("raw", [None, "", "   ", "x" * 129])
def test_blank_or_oversized_beneficiary_ids_give_none_and_are_never_grouped(raw):
    assert ps.pseudonymize_beneficiary(raw, KEY) is None


# ------------------------------------------------------------------------------------------------ the transformation
def row(i, raw_id):
    return {"id": f"PB-{i}", "tenantid": "kb", "projectid": fx.P1, "beneficiaryid": raw_id, "dateofregistration": fx.T0,
            "createdby": fx.WORKER_A, "createdtime": fx.T0, "isdeleted": False}


def test_transform_replaces_the_raw_id_with_the_pseudonym_and_keeps_no_raw_beneficiary_column():
    out, rej = transform_row(BEN, dict(row(1, fx.BENEFICIARY_IDS[0]), beneficiaryclientreferenceid=fx.BENEFICIARY_CLIENT_REFS[0]), KEY)
    assert out["beneficiary_pseudo"] == ps.pseudonymize_beneficiary(fx.BENEFICIARY_IDS[0], KEY)
    assert "beneficiaryid" not in out and "beneficiaryclientreferenceid" not in out
    blob = repr(out).lower()
    assert fx.BENEFICIARY_IDS[0].lower() not in blob and fx.BENEFICIARY_CLIENT_REFS[0].lower() not in blob
    assert out["createdby_pseudo"].startswith("p1_") and out["beneficiary_pseudo"].startswith("b1_")


def test_duplicate_beneficiary_detection_can_still_compare_pseudonymised_references():
    """DUPLICATE_BENEFICIARY needs only equality: the same person registered twice must group together, others must not."""
    rows = [row(1, "ZQXDUP-9001"), row(2, "ZQXDUP-9001"), row(3, "ZQXDUP-9001 "), row(4, "ZQXSOLO-9002"), row(5, None)]
    good, _, quarantined = transform_batch(BEN, rows, KEY)
    assert quarantined == {} and len(good) == 5
    groups: dict[str, list[str]] = {}
    for r in good:
        if r["beneficiary_pseudo"] is not None:
            groups.setdefault(r["beneficiary_pseudo"], []).append(r["id"])
    assert sorted(map(sorted, groups.values())) == [["PB-1", "PB-2", "PB-3"], ["PB-4"]]     # duplicate pair found, solo not merged
    assert good[4]["beneficiary_pseudo"] is None                                            # a missing id joins nothing
    assert not any("zqxdup" in repr(r).lower() or "zqxsolo" in repr(r).lower() for r in good)


def test_the_same_raw_value_as_worker_and_as_beneficiary_stays_unlinkable_in_stored_rows():
    shared = "ZQXSHARED-ID-1"
    out, _ = transform_row(BEN, dict(row(1, shared), createdby=shared), KEY)
    assert out["beneficiary_pseudo"] != out["createdby_pseudo"]


# ------------------------------------------------------------------------------------------------ the loader surfaces
# Same scripted destination as tests/test_loader_unit.py: it captures every byte the loader would send to PostgreSQL.
from test_loader_unit import all_text, factory, loader  # noqa: E402


def test_raw_beneficiary_ids_and_coordinates_never_appear_in_destination_bytes_manifest_or_logs(caplog):
    caplog.set_level(logging.DEBUG)
    f = factory()
    m = loader(f).load(fx.poisoned(), SCOPE)
    sent = all_text(f)
    surfaces = {"destination script": sent.lower(), "manifest": json.dumps(m).lower(), "logs": caplog.text.lower()}
    for where, text in surfaces.items():
        for secret in (*fx.BENEFICIARY_IDS, *fx.BENEFICIARY_CLIENT_REFS, fx.ADDRESS_ID, *fx.COORDS):
            assert secret.lower() not in text, (where, secret)
    assert ps.pseudonymize_beneficiary(fx.BENEFICIARY_IDS[0], KEY) in sent                  # the pseudonym is what is stored
    assert "address" not in m["tables"] and "addressid" not in sent.lower() and "latitude" not in sent.lower()
    assert "beneficiary_pseudo" in sent
    assert not re.search(r"(?<!project)beneficiaryid", sent.lower())       # the raw column name never appears (projectbeneficiaryid is a record id)


def test_raw_beneficiary_ids_never_reach_quarantine_or_exceptions(caplog):
    caplog.set_level(logging.DEBUG)
    d = fx.rows()
    d["project_beneficiary"][0]["tenantid"] = "x" * 2000                                    # forces a quarantine of THIS row
    f = factory()
    m = loader(f).load(d, SCOPE)
    assert m["tables"]["project_beneficiary"]["quarantined_rows"] == 1
    assert fx.BENEFICIARY_IDS[0].lower() not in (json.dumps(m) + all_text(f) + caplog.text).lower()

    def boom():
        yield d["project_beneficiary"][1]
        raise ValueError(f"cannot read {fx.BENEFICIARY_IDS[1]}")
    f2 = factory()
    with pytest.raises(ld.LoaderError) as e:
        loader(f2).load({"project_beneficiary": boom()}, SCOPE)
    assert fx.BENEFICIARY_IDS[1].lower() not in (str(e.value) + repr(e.value) + all_text(f2) + caplog.text).lower()
    assert e.value.__cause__ is None and e.value.__context__ is None


def test_the_address_table_cannot_be_loaded_at_all():
    f = factory()
    with pytest.raises(ld.LoaderError) as e:
        loader(f).load({"address": [{"id": fx.ADDRESS_ID, "latitude": float(fx.COORDS[0])}]}, SCOPE)
    assert e.value.code == "unknown_table" and f.made == []                                 # refused before any connection is made


# ------------------------------------------------------------------------------------------------ what the source is asked for
def test_the_source_queries_select_no_address_no_coordinates_and_no_raw_additionaldetails():
    queries = bq.build_all(ALLOW)
    assert "address" not in queries
    blob = "\n".join(queries.values()).lower()
    for needle in ("kb.address", "addressid", "latitude", "longitude", "beneficiaryclientreferenceid", "locationaccuracy",
                   "wardcode", "localitycode"):
        assert needle not in blob, needle
    task = queries["project_task"]
    assert "additionaldetails" in task                                     # only through the typed key filter ...
    assert "AS details" in task and "SELECT x.id" in task and "additionaldetails AS" not in task and "x.additionaldetails," not in task
    bene = queries["project_beneficiary"].split("\nFROM", 1)[0]
    assert "x.beneficiaryid" in bene                                       # raw id leaves the source ONLY into the in-memory stream


def test_the_json_filter_drops_every_coordinate_key_even_when_the_source_sends_them():
    out, rej = transform_row(ALLOW.tables["project_task"],
                             {"id": "T1", "createdby": fx.WORKER_A, "addressid": fx.ADDRESS_ID,
                              "details": {"cycleIndex": 1, "latitude": 12.34567891, "longitude": 77.12345678,
                                          "previousLatitude": 1.0, "previousLongitude": 2.0}}, KEY)
    assert out["details"] == {"cycleIndex": 1} and "addressid" not in out and rej == []
    assert "12.34567891" not in repr(out) and fx.ADDRESS_ID.lower() not in repr(out).lower()


def test_no_target_column_anywhere_can_hold_a_raw_beneficiary_identifier_or_location():
    banned = {"beneficiaryid", "beneficiaryclientreferenceid", "uniquebeneficiaryid", "addressid", "latitude", "longitude"}
    for t in ALLOW.tables.values():
        assert not banned & set(t.target_columns()), t.name
        for j in t.json:
            assert not {k.name.lower() for k in j.keys} & banned, t.name


def test_double_typed_values_are_still_validated_by_the_loader_without_an_address_table():
    """`address` was the only table with a double column; the loader's value validation for that type stays covered."""
    t = al.Table("sample", "by_project", "id", (al.Column("id", "text", "id"), al.Column("num", "double", "num")), ())
    ld.validate_row(t, {"id": "A", "num": 1.5})
    for bad in (float("nan"), float("inf"), "1.5", True):
        with pytest.raises(Exception) as e:
            ld.validate_row(t, {"id": "A", "num": bad})
        assert getattr(e.value, "reason", "") == "sample.num:bad_type"
