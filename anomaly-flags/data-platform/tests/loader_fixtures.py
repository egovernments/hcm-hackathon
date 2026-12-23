"""FABRICATED fixture rows only (no real HCM data). Raw worker ids and 'personal' values carry a distinctive marker so a leak
anywhere (database, script bytes, logs, manifests, exceptions) is detectable by a plain substring search."""
from __future__ import annotations

import copy

MARK = "zqx"                                                     # lower-case marker searched for in every captured text
WORKER_A = "ZQXWORKER-ALPHA-7781"
WORKER_B = "ZQXWORKER-BETA-7782"
WORKER_C = "ZQXWORKER-GAMMA-7783"
PERSON = "ZQXPERSON Ramesh Kumar"
FACILITY = "ZQXFACILITY-9001"                                    # facilities are NOT workers: kept raw by design
BENEFICIARY_IDS = [f"ZQXBENEFICIARY-{i}-5501" for i in (1, 2, 3)]  # raw beneficiary identifiers: must never be stored anywhere
BENEFICIARY_CLIENT_REFS = [f"ZQXBCR-{i}-6602" for i in (1, 2, 3)]  # not extracted at all
ADDRESS_ID = "ZQXADDR-7703"                                      # residential address record id: not extracted
COORDS = ["12.34567891", "77.12345678"]                          # household coordinates: not extracted (any table, any JSON key)
RAW_SECRETS = [WORKER_A, WORKER_B, WORKER_C, PERSON, "ZQXPERSON", "ramesh kumar", *BENEFICIARY_IDS, *BENEFICIARY_CLIENT_REFS,
               ADDRESS_ID, *COORDS]

T0 = 1_735_689_600_000                                           # 2025-01-01 UTC in ms
P1, P2 = "PRJ-0001", "PRJ-0002"


def rows() -> dict[str, list[dict]]:
    project = [
        {"id": P1, "tenantid": "kb", "projecttypeid": "T1", "projecttype": "MR-DN", "projectsubtype": None,
         "projectnumber": "CMP-1", "referenceid": "REF-1", "parent": None, "projecthierarchy": P1,
         "startdate": T0, "enddate": T0 + 86_400_000 * 30, "istaskenabled": True, "isdeleted": False},
        {"id": P2, "tenantid": "kb", "projecttypeid": "T1", "projecttype": "MR-DN", "projectsubtype": None,
         "projectnumber": "CMP-2", "referenceid": "REF-2", "parent": P1, "projecthierarchy": f"{P1}.{P2}",
         "startdate": T0, "enddate": T0 + 86_400_000 * 30, "istaskenabled": True, "isdeleted": False},
    ]
    beneficiary = [
        {"id": f"PB-{i}", "tenantid": "kb", "projectid": P1, "beneficiaryid": BENEFICIARY_IDS[i - 1],
         "dateofregistration": T0 + i, "createdby": WORKER_A, "createdtime": T0 + i, "isdeleted": False} for i in (1, 2, 3)
    ]
    task = []
    for i, (who, cyc) in enumerate([(WORKER_A, 1), (WORKER_A, 1), (WORKER_B, 2), (WORKER_B, 1)], 1):
        task.append({
            "id": f"TASK-{i}", "clientreferenceid": f"CREF-{i}", "tenantid": "kb", "projectid": P1,
            "projectbeneficiaryid": f"PB-{min(i, 3)}", "status": "ADMINISTRATION_SUCCESS",
            "createdby": who, "createdtime": T0 + 1000 * i, "lastmodifiedtime": T0 + 1000 * i + 5,
            "clientcreatedtime": T0 + 1000 * i - 60_000, "clientcreatedby": who, "isdeleted": False,
            "details": {"cycleIndex": cyc, "doseIndex": 1, "deliveryStrategy": "DIRECT",
                        "reAdministered": False, "dateOfAdministration": "2025-01-01"},
        })
    resource = [
        {"id": f"RES-{i}", "taskid": f"TASK-{i}", "productvariantid": "PV-1", "quantity": 1, "isdelivered": True,
         "createdtime": T0 + 1000 * i, "lastmodifiedtime": T0 + 1000 * i, "isdeleted": False} for i in (1, 2, 3, 4)
    ]
    stock = []

    def st(i, ttype, reason, sid, stype, rid, rtype, qty=10):
        stock.append({"id": f"STK-{i}", "tenantid": "kb", "facilityid": FACILITY, "productvariantid": "PV-1",
                      "quantity": qty, "referenceid": P1, "referenceidtype": "PROJECT", "transactiontype": ttype,
                      "transactionreason": reason, "senderid": sid, "sendertype": stype, "receiverid": rid,
                      "receivertype": rtype, "dateofentry": T0 + i, "campaignnumber": "C1", "createdby": WORKER_C,
                      "createdtime": T0 + i, "lastmodifiedtime": T0 + i, "clientcreatedtime": T0 + i,
                      "clientcreatedby": WORKER_C, "isdeleted": False})
    # the same issue logged at both ends -> only the WAREHOUSE dispatch side is selected
    st(1, "DISPATCHED", None, FACILITY, "WAREHOUSE", WORKER_A, "STAFF", 100)
    st(2, "RECEIVED", "RECEIVED", FACILITY, "WAREHOUSE", WORKER_A, "STAFF", 100)
    # the same return logged at both ends -> only the warehouse RECEIVED/RETURNED side is selected
    st(3, "DISPATCHED", None, WORKER_B, "STAFF", FACILITY, "WAREHOUSE", 7)
    st(4, "RECEIVED", "RETURNED", WORKER_B, "STAFF", FACILITY, "WAREHOUSE", 7)
    st(5, "DISPATCHED", None, FACILITY, "WAREHOUSE", "ZQXFACILITY-9002", "WAREHOUSE", 50)   # warehouse-to-warehouse
    return {
        "project": project, "project_address": [{"id": f"PA-{i}", "projectid": P1, "boundary": f"B{i}", "boundarytype": "VILLAGE"} for i in (1, 2, 3)],
        "project_target": [{"id": "PT-1", "projectid": P1, "beneficiarytype": "INDIVIDUAL", "totalno": 500, "targetno": 450,
                            "isdeleted": False}],
        "project_staff": [{"id": "PS-1", "projectid": P1, "staffid": WORKER_A, "startdate": T0, "enddate": None, "isdeleted": False},
                          {"id": "PS-2", "projectid": P1, "staffid": WORKER_B, "startdate": T0, "enddate": None, "isdeleted": False}],
        "project_beneficiary": beneficiary, "project_task": task, "task_resource": resource, "stock": stock,
    }


def poisoned() -> dict[str, list[dict]]:
    """Rows that carry personal data in places the allow-list must NOT let through."""
    d = rows()
    d["project_task"][0]["details"].update({"householdHeadName": PERSON, "name": PERSON, "age": 44, "gender": "F",
                                            "uniqueBeneficiaryId": "UBI-ZQX-1", "memberCount": 5, "height": 160})
    d["project_task"][1]["details"]["cycleIndex"] = PERSON            # personal text under an approved key
    d["project_task"][2]["details"]["doseIndex"] = {"nested": PERSON}  # nested object under an approved key
    # things the source query no longer selects, forced into the raw rows anyway: the transformation must still drop them
    d["project_task"][0]["addressid"] = ADDRESS_ID
    d["project_task"][0]["details"].update({"latitude": float(COORDS[0]), "longitude": float(COORDS[1]),
                                            "previousLatitude": 1.5, "previousLongitude": 2.5})
    for i, row in enumerate(d["project_beneficiary"]):
        row["beneficiaryclientreferenceid"] = BENEFICIARY_CLIENT_REFS[i]
    return d


def clone(d):
    return copy.deepcopy(d)
