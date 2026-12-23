"""Rule records in MDMS. One schema, two kinds of record. The key is code = <campaignType>.<campaignNumber>:
  campaignNumber = DEFAULT    the default rules of a campaign type
  campaignNumber = <number>   that campaign's own copy, made automatically; the campaign manager can edit it"""
import json
import os
import time
import urllib.parse
import urllib.request

CODE, DEFAULT = "HCM.NBA_RULES", "DEFAULT"
PAGE = 100         # campaigns in one answer of HCM


def post(url, body, headers=None):
    body = body if isinstance(body, bytes) else json.dumps(body).encode()
    with urllib.request.urlopen(urllib.request.Request(url, body, headers or {"Content-Type": "application/json"}), timeout=30) as r:
        return json.load(r)


def login(env, tenant) -> tuple[str, dict]:
    """(address of HCM, answer of the login) for the engine's own user."""
    base = env["HCM_BASE_URL"].split("/console")[0].rstrip("/")
    form = {"username": env["HCM_USERNAME"], "password": env["HCM_PASSWORD"], "tenantId": tenant, "userType": "EMPLOYEE", "scope": "read", "grant_type": "password"}
    return base, post(f"{base}/user/oauth/token", urllib.parse.urlencode(form).encode(), {"Authorization": "Basic ZWdvdi11c2VyLWNsaWVudDo=", "Content-Type": "application/x-www-form-urlencoded"})


class Mdms:
    """MDMS_URL (for example http://127.0.0.1:8094/mdms-v2) = a local MDMS without login, may be written. Else HCM_BASE_URL with login, read only."""

    def __init__(self, env=os.environ, tenant=None):
        self.tenant, self.url, self.local = tenant or env["HCM_TENANT_ID"], env.get("MDMS_URL"), bool(env.get("MDMS_URL"))
        self.info = {"apiId": "nba", "ver": "1", "ts": int(time.time() * 1000), "msgId": "nba|en_IN"}
        if self.local:
            self.info["userInfo"] = {"id": 1, "uuid": "nba-engine", "userName": "nba-engine", "type": "SYSTEM", "tenantId": self.tenant, "roles": []}
            return
        base, token = login(env, self.tenant)
        self.info |= {"authToken": token["access_token"], "userInfo": token.get("UserRequest")}
        self.hcm, self.url = base, f"{base}/mdms-v2"

    def call(self, path, **body):
        return post(self.url + path, {"RequestInfo": self.info, **body})

    def campaigns(self, **filters) -> list[dict]:
        """The live campaigns of HCM. A local MDMS has no HCM behind it, so there are none."""
        found = []
        while not self.local:
            page = post(f"{self.hcm}/project-factory/v1/project-type/search", {"RequestInfo": self.info, "CampaignDetails": {
                "tenantId": self.tenant, "status": ["created"], "pagination": {"limit": PAGE, "offset": len(found)}, **filters}}).get("CampaignDetails") or []
            found += page
            if len(page) < PAGE:
                break
        return [c for c in found if c.get("isActive", True)]

    def may_write(self):
        """Stops here when this code may only read this MDMS. Also asked before a paid AI call whose result would have to be written."""
        if not self.local:
            raise PermissionError("this code writes only to a local MDMS (MDMS_URL)")

    def write(self, path, **body):
        self.may_write()
        return self.call(path, **body)

    def schema(self):
        return next(iter(self.call("/schema/v1/_search", SchemaDefCriteria={"tenantId": self.tenant, "codes": [CODE]}).get("SchemaDefinitions") or []), None)

    def records(self, **filters) -> list[dict]:
        """Active records whose data has these values."""
        got = self.call("/v2/_search", MdmsCriteria={"tenantId": self.tenant, "schemaCode": CODE, "filters": filters, "limit": 500}).get("mdms") or []
        return [r for r in got if r.get("isActive", True) and all(r["data"].get(k) == v for k, v in filters.items())]

    def save(self, data: dict) -> str:
        """Create or change one record and wait until it can be read: MDMS answers first, and saves later through Kafka and the persister."""
        key = {"code": data["code"]}
        old = self.records(**key)
        if old and old[0]["data"] == data:
            return "no change"
        if old:
            self.write(f"/v2/_update/{CODE}", Mdms={**old[0], "data": data})
        else:
            self.write(f"/v2/_create/{CODE}", Mdms={"tenantId": self.tenant, "schemaCode": CODE, "data": data, "isActive": True})
        for _ in range(40):
            if any(r["data"] == data for r in self.records(**key)):
                return "changed" if old else "created"
            time.sleep(0.5)
        raise TimeoutError("MDMS took the record but it cannot be read after 20 seconds: look at the persister log")
