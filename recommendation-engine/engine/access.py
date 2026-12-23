"""Which roles may call which of our APIs. For the health campaign services the DIGIT gateway decides this: MDMS lists each API (ACCESSCONTROL-ACTIONS-TEST) and the roles
that may call it (ACCESSCONTROL-ROLEACTIONS), by the exact address and the exact role code. Our service does not run behind the gateway, so it reads the same list itself."""
import time

APIS = SEARCH, DECIDE, SUGGEST = "/insights/v1/_search", "/insights/v1/decision/_create", "/insights/v1/suggestion/_create"
NOT_LISTED = frozenset({"HEALTH_FACILITY_SUPERVISOR"})      # who may call an API that is not in the list yet
KEEP_SECONDS = 300
SEEN = {}


def rows(ask, tenant, module, master, field, values) -> list[dict]:
    wanted = {"moduleName": module, "masterDetails": [{"name": master, "filter": f"[?(@.{field} in {list(values)})]"}]}
    return ask("/mdms-v2/v1/_search", MdmsCriteria={"tenantId": tenant, "moduleDetails": [wanted]})["MdmsRes"].get(module, {}).get(master, [])


def roles(ask, tenant) -> dict:
    """API -> roles that may call it. ask(path, **body) = a call to HCM with our own login."""
    if SEEN and time.monotonic() - SEEN["at"] < KEEP_SECONDS:
        return SEEN["roles"]
    listed = {str(a["id"]): a["url"] for a in rows(ask, tenant, "ACCESSCONTROL-ACTIONS-TEST", "actions-test", "url", APIS)}
    may = {api: set() if api in listed.values() else NOT_LISTED for api in APIS}
    ids = [i for a in listed for i in (int(a), a)]          # MDMS has the number of an API as a number in one list and as text in the other
    for r in rows(ask, tenant, "ACCESSCONTROL-ROLEACTIONS", "roleactions", "actionid", ids) if ids else []:
        may[listed[str(r["actionid"])]].add(r["rolecode"])
    SEEN.update(at=time.monotonic(), roles=may)
    return may
