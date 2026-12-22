"""Client for the live HCM. Used only when HCM_WRITE=1; otherwise deliveries stay in this service.

Lessons from the write test on the sandbox, applied here:
  * a create call can return success for a record that is never stored, so every write is read back
  * a search by client reference id alone can find a record that was accepted but never stored, so records
    that belong to a project are read back through a search by project
  * each record needs its own address: a task that reuses the individual's address is accepted, then dropped
  * records are linked by client reference id, not by server id
  * error bodies can contain the auth token, so only the error code and message are kept
"""
import re
import time
import uuid

import httpx

_ERR = re.compile(r"(?:errorCode|errorMessage)=([^,)\]]{0,140})")


class HcmError(RuntimeError):
    pass


def _safe_error(response: httpx.Response) -> str:
    try:
        errors = response.json().get("Errors", [])
    except ValueError:
        return f"HTTP {response.status_code}"
    parts = []
    for e in errors:
        found = _ERR.findall(str(e.get("message", "")))
        parts.append(f"{e.get('code')}: {'; '.join(found) if found else str(e.get('message', ''))[:80]}")
    return f"HTTP {response.status_code} " + " | ".join(parts)


class HcmClient:
    def __init__(self, settings, transport=None):
        self.s = settings
        self.http = httpx.Client(base_url=settings.hcm_url, timeout=60, transport=transport)
        self._request_info = None

    def _login(self) -> dict:
        r = self.http.post("/user/oauth/token", headers={"Authorization": "Basic ZWdvdi11c2VyLWNsaWVudDo="}, data={
            "username": self.s.hcm_username, "password": self.s.hcm_password, "grant_type": "password",
            "scope": "read", "tenantId": self.s.hcm_tenant, "userType": "EMPLOYEE"})
        if r.status_code != 200:
            raise HcmError(f"HCM sign-in failed: HTTP {r.status_code}")
        body = r.json()
        user = body["UserRequest"]
        return {"apiId": "Rainmaker", "authToken": body["access_token"],
                "userInfo": {k: user.get(k) for k in ("id", "uuid", "userName", "type", "tenantId", "roles")}}

    def _post(self, path: str, body: dict, params: dict = None) -> dict:
        if self._request_info is None:
            self._request_info = self._login()
        r = self.http.post(path, params=params, json={"RequestInfo": self._request_info, **body})
        if r.status_code not in (200, 202):
            raise HcmError(f"{path}: {_safe_error(r)}")
        return r.json()

    def _stored(self, path: str, key: str, out_key: str, client_reference_id: str, tries: int = 6) -> bool:
        page = {"tenantId": self.s.hcm_tenant, "limit": 1, "offset": 0}
        for _ in range(tries):
            found = self._post(path, {key: {"clientReferenceId": [client_reference_id]}}, page).get(out_key) or []
            if found:
                return True
            time.sleep(2)
        return False

    def _stored_in_project(self, path: str, key: str, out_key: str, project_id: str, client_reference_id: str,
                           since_ms: int, tries: int = 8) -> bool:
        """Look for the record among the project's recent ones. This search reads what HCM actually stored."""
        page = {"tenantId": self.s.hcm_tenant, "limit": 200, "offset": 0, "lastChangedSince": since_ms}
        for _ in range(tries):
            found = self._post(path, {key: {"projectId": [project_id]}}, page).get(out_key) or []
            if any(r.get("clientReferenceId") == client_reference_id for r in found):
                return True
            time.sleep(2)
        return False

    def _address(self, boundary_code: str) -> dict:
        return {"tenantId": self.s.hcm_tenant, "clientReferenceId": str(uuid.uuid4()), "type": "PERMANENT",
                "locality": {"code": boundary_code}}

    def save_delivery(self, project_id: str, boundary_code: str, product_variant_id: str, quantity: float,
                      status: str, date_of_birth: str, gender: str, when_ms: int) -> dict:
        """Register a beneficiary in the programme's project and save one delivery against it.

        Creates an individual with a placeholder name and no contact details, a project beneficiary and a task.
        Returns the task's ids and whether HCM confirmed it stored the task.
        """
        tenant = self.s.hcm_tenant
        note = {"schema": "Task", "version": 1, "fields": [{"key": "source", "value": "integrated-delivery"}]}
        started = int(time.time() * 1000) - 60000
        ind_ref, ben_ref, task_ref = (str(uuid.uuid4()) for _ in range(3))
        self._post("/individual/v1/_create", {"Individual": {
            "tenantId": tenant, "clientReferenceId": ind_ref, "name": {"givenName": "Beneficiary", "familyName": ind_ref[:8]},
            "dateOfBirth": date_of_birth, "gender": gender or "OTHER", "address": [self._address(boundary_code)],
            "identifiers": [{"identifierType": "DEFAULT", "identifierId": str(uuid.uuid4()),
                             "clientReferenceId": str(uuid.uuid4())}]}})
        if not self._stored("/individual/v1/_search", "Individual", "Individual", ind_ref):
            raise HcmError("HCM accepted the individual but did not store it")
        self._post("/project/beneficiary/v1/_create", {"ProjectBeneficiary": {
            "tenantId": tenant, "projectId": project_id, "clientReferenceId": ben_ref,
            "beneficiaryClientReferenceId": ind_ref, "dateOfRegistration": when_ms}})
        if not self._stored_in_project("/project/beneficiary/v1/_search", "ProjectBeneficiary", "ProjectBeneficiaries",
                                       project_id, ben_ref, started):
            raise HcmError("HCM accepted the registration but did not store it")
        created = self._post("/project/task/v1/_create", {"Task": {
            "tenantId": tenant, "projectId": project_id, "clientReferenceId": task_ref,
            "projectBeneficiaryClientReferenceId": ben_ref, "status": status, "address": self._address(boundary_code),
            "plannedStartDate": when_ms, "plannedEndDate": when_ms, "actualStartDate": when_ms,
            "actualEndDate": when_ms, "createdDate": when_ms, "additionalFields": note,
            "resources": [{"tenantId": tenant, "clientReferenceId": str(uuid.uuid4()),
                           "productVariantId": product_variant_id, "quantity": quantity,
                           "isDelivered": status in ("DELIVERED", "ADMINISTRATION_SUCCESS")}]}})
        stored = self._stored_in_project("/project/task/v1/_search", "Task", "Tasks", project_id, task_ref, started)
        return {"task_id": (created.get("Task") or {}).get("id"), "client_reference_id": task_ref, "stored": stored}
