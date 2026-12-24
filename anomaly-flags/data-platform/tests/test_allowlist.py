import copy
import inspect
from pathlib import Path

import pytest
import yaml

from extract import allowlist as al

# Frozen golden copy: ANY change to the allow-list must be a deliberate, reviewed edit of this file too.
GOLDEN = {
    "project_task": {"id", "clientreferenceid", "tenantid", "projectid", "projectbeneficiaryid", "status",
                     "createdby_pseudo", "createdtime", "lastmodifiedtime", "clientcreatedtime", "clientcreatedby_pseudo",
                     "isdeleted", "details"},
    "task_resource": {"id", "taskid", "productvariantid", "quantity", "isdelivered", "createdtime", "lastmodifiedtime", "isdeleted"},
    "project": {"id", "tenantid", "projecttypeid", "projecttype", "projectsubtype", "projectnumber", "referenceid", "parent",
                "projecthierarchy", "startdate", "enddate", "istaskenabled", "isdeleted"},
    "project_address": {"id", "projectid", "boundary", "boundarytype"},
    "project_target": {"id", "projectid", "beneficiarytype", "totalno", "targetno", "isdeleted"},
    "project_staff": {"id", "projectid", "staff_pseudo", "startdate", "enddate", "isdeleted"},
    "project_beneficiary": {"id", "tenantid", "projectid", "beneficiary_pseudo", "dateofregistration",
                            "createdby_pseudo", "createdtime", "isdeleted"},
    "stock": {"id", "tenantid", "facilityid", "productvariantid", "quantity", "referenceid", "referenceidtype", "transactiontype",
              "transactionreason", "sender_ref", "sendertype", "receiver_ref", "receivertype", "dateofentry", "campaignnumber",
              "createdby_pseudo", "createdtime", "lastmodifiedtime", "clientcreatedtime", "clientcreatedby_pseudo", "isdeleted"},
}
GOLDEN_DETAIL_KEYS = {"cycleIndex", "doseIndex", "deliveryStrategy", "deliveryType", "taskStatus", "dateOfAdministration",
                      "dateOfDelivery", "dateOfVerification", "reAdministered"}
PERSONAL_JSON_KEYS = ["householdHeadName", "name", "age", "gender", "height", "uniqueBeneficiaryId", "memberCount", "mobileNumber"]
PERSONAL_COLUMNS = ["name", "givenname", "mobilenumber", "emailid", "photo", "addressline1", "addressline2", "doorno", "landmark",
                    "street", "buildingname", "pincode", "city", "identifierid", "dateofbirth", "gender", "tag",
                    "reasonifnotdelivered", "waybillnumber", "additionaldetails", "householdheadname"]


def doc():
    return yaml.safe_load(Path(al.ALLOWLIST_PATH).read_text(encoding="utf-8"))


def test_real_allowlist_loads_and_matches_frozen_golden():
    a = al.load()
    assert {n: set(t.target_columns()) for n, t in a.tables.items()} == GOLDEN


def test_source_schema_is_the_constant_kb_and_cannot_be_overridden():
    assert al.SOURCE_SCHEMA == "kb"
    d = doc()
    d["source_schema"] = "public"
    with pytest.raises(al.AllowlistError):
        al.parse(d)
    d["source_schema"] = "marts"
    with pytest.raises(al.AllowlistError):
        al.parse(d)
    assert "schema" not in inspect.signature(al.load).parameters
    assert "schema" not in inspect.signature(al.parse).parameters


def test_detail_keys_are_exactly_the_approved_set_and_no_personal_key_is_approved():
    keys = {k.name for k in al.load().tables["project_task"].json[0].keys}
    assert keys == GOLDEN_DETAIL_KEYS
    for pk in PERSONAL_JSON_KEYS:
        assert pk not in keys


@pytest.mark.parametrize("key", PERSONAL_JSON_KEYS)
def test_personal_json_keys_are_rejected_at_load(key):
    d = doc()
    d["tables"]["project_task"]["json"][0]["keys"].append({"name": key, "type": "token"})
    with pytest.raises(al.AllowlistError):
        al.parse(d)


@pytest.mark.parametrize("col", PERSONAL_COLUMNS)
def test_personal_columns_are_rejected_at_load(col):
    d = doc()
    d["tables"]["project_address"]["columns"].append({"name": col, "type": "text"})
    with pytest.raises(al.AllowlistError):
        al.parse(d)


@pytest.mark.parametrize("table", ["individual", "individual_identifier", "household", "household_member", "user_action",
                                   "user_location", "facility", "address"])
def test_forbidden_tables_are_rejected_at_load(table):
    d = doc()
    d["tables"][table] = copy.deepcopy(d["tables"]["project_target"])
    with pytest.raises(al.AllowlistError):
        al.parse(d)


def test_raw_jsonb_and_unknown_types_are_rejected():
    for bad in ("jsonb", "json", "text[]", "varchar"):
        d = doc()
        d["tables"]["project_target"]["columns"].append({"name": "extra", "type": bad})
        with pytest.raises(al.AllowlistError):
            al.parse(d)


def test_worker_identifier_columns_must_carry_a_pseudonym_transform():
    d = doc()
    for c in d["tables"]["project_task"]["columns"]:
        if c["name"] == "createdby":
            c.pop("transform")
    with pytest.raises(al.AllowlistError):
        al.parse(d)
    d = doc()
    d["tables"]["project_target"]["columns"].append({"name": "staffid", "type": "text"})
    with pytest.raises(al.AllowlistError):
        al.parse(d)


def test_every_worker_id_column_in_the_real_allowlist_is_pseudonymised_and_renamed():
    for t in al.load().tables.values():
        for c in t.columns:
            if any(s in c.name for s in ("createdby", "staffid", "senderid", "receiverid")):
                assert c.transform, (t.name, c.name)
                assert c.target != c.name


def test_stock_parties_use_the_facility_aware_transform_and_need_their_type_column():
    cols = {c.name: c for c in al.load().tables["stock"].columns}
    assert cols["senderid"].transform == "party_by_type" and cols["senderid"].type_column == "sendertype"
    assert cols["receiverid"].type_column == "receivertype"
    d = doc()
    for c in d["tables"]["stock"]["columns"]:
        if c["name"] == "senderid":
            c.pop("type_column")
    with pytest.raises(al.AllowlistError):
        al.parse(d)


def test_json_filter_needs_keys_and_valid_types_and_no_duplicates():
    for mutate in (lambda j: j.__setitem__("keys", []),
                   lambda j: j["keys"].append({"name": "zzz", "type": "object"}),
                   lambda j: j["keys"].append({"name": "cycleIndex", "type": "integer"})):
        d = doc()
        mutate(d["tables"]["project_task"]["json"][0])
        with pytest.raises(al.AllowlistError):
            al.parse(d)


def test_unknown_scope_and_bad_identifiers_are_rejected():
    d = doc()
    d["tables"]["project_target"]["scope"] = "everything"
    with pytest.raises(al.AllowlistError):
        al.parse(d)
    d = doc()
    d["tables"]["project_target"]["columns"].append({"name": "x; drop table y", "type": "text"})
    with pytest.raises(al.AllowlistError):
        al.parse(d)


def test_pk_must_be_an_allowed_column():
    d = doc()
    d["tables"]["project_target"]["pk"] = "secret"
    with pytest.raises(al.AllowlistError):
        al.parse(d)


# ------------------------------------------------------------------------------------------------ Stage 2B: beneficiary privacy
def test_the_address_table_and_every_residential_location_column_are_gone():
    a = al.load()
    assert "address" not in a.tables and "address" in al.FORBIDDEN_TABLES
    assert "address_via_task" not in al.SCOPES
    for t in a.tables.values():
        for c in t.columns:
            assert c.name not in {"addressid", "latitude", "longitude", "locationaccuracy", "localitycode", "wardcode"}, (t.name, c.name)
        for j in t.json:
            assert not any("lat" in k.name.lower() or "lon" in k.name.lower() for k in j.keys), (t.name, j.column)


@pytest.mark.parametrize("col", ["addressid", "latitude", "longitude", "lat", "lon", "lng", "household_latitude"])
def test_residential_location_columns_cannot_be_added_back(col):
    d = doc()
    d["tables"]["project_target"]["columns"].append({"name": col, "type": "text" if col == "addressid" else "double"})
    with pytest.raises(al.AllowlistError):
        al.parse(d)


@pytest.mark.parametrize("key", ["latitude", "longitude", "previousLatitude", "previousLongitude", "lat", "lng"])
def test_coordinate_json_keys_cannot_be_added_back(key):
    d = doc()
    d["tables"]["project_task"]["json"][0]["keys"].append({"name": key, "type": "number"})
    with pytest.raises(al.AllowlistError):
        al.parse(d)


def test_address_scope_cannot_be_reintroduced_by_a_new_scope_name():
    d = doc()
    d["tables"]["project_target"]["scope"] = "address_via_task"
    with pytest.raises(al.AllowlistError):
        al.parse(d)


@pytest.mark.parametrize("name", ["beneficiaryid", "beneficiaryclientreferenceid", "uniquebeneficiaryid", "individualid"])
def test_a_raw_beneficiary_identifier_cannot_be_allow_listed(name):
    d = doc()
    d["tables"]["project_beneficiary"]["columns"].append({"name": name, "type": "text"})
    with pytest.raises(al.AllowlistError):
        al.parse(d)
    d = doc()                                                            # ...and the worker pseudonym is not an acceptable substitute
    d["tables"]["project_beneficiary"]["columns"].append({"name": name, "type": "text", "as": "x_pseudo", "transform": "pseudonym_worker"})
    with pytest.raises(al.AllowlistError):
        al.parse(d)


def test_the_real_beneficiary_id_is_pseudonymised_renamed_and_the_client_reference_is_absent():
    t = al.load().tables["project_beneficiary"]
    c = {x.name: x for x in t.columns}
    assert c["beneficiaryid"].transform == "pseudonym_beneficiary" and c["beneficiaryid"].target == "beneficiary_pseudo"
    assert "beneficiaryclientreferenceid" not in c
    assert c["id"].transform is None and al.load().tables["project_task"].columns[4].name == "projectbeneficiaryid"


def test_the_beneficiary_transform_is_refused_on_any_other_column():
    d = doc()
    d["tables"]["project_target"]["columns"].append({"name": "targetno2", "type": "text", "as": "t2", "transform": "pseudonym_beneficiary"})
    with pytest.raises(al.AllowlistError):
        al.parse(d)
