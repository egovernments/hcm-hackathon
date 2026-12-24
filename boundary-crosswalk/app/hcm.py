"""Boundary service client. Forwards the caller's sign-in; keeps and logs none of it."""

from __future__ import annotations

import logging

import httpx

from app.errors import CrosswalkError, not_found
from app.settings import Settings
from app.sources import RequestInfo

log = logging.getLogger(__name__)


class HcmSource:
    name = "hcm"

    def __init__(self, settings: Settings, client: httpx.Client | None = None) -> None:
        self._settings = settings
        self._client = client or httpx.Client(
            base_url=settings.hcm_url, timeout=settings.hcm_timeout_seconds
        )

    def _post(self, path: str, params: dict, body: dict, request_info: RequestInfo) -> dict:
        if not request_info.get("authToken"):
            raise CrosswalkError(401, "NOT_SIGNED_IN", "RequestInfo.authToken is required")
        try:
            response = self._client.post(
                path, params=params, json={"RequestInfo": request_info, **body}
            )
        except httpx.HTTPError as error:
            # The error text can hold the address; the type is enough to act on.
            log.warning(
                "boundary service call failed: path=%s error=%s", path, type(error).__name__
            )
            raise CrosswalkError(502, "HCM_UNREACHABLE", "HCM could not be reached") from None
        if response.status_code in (401, 403):
            raise CrosswalkError(response.status_code, "NOT_AUTHORISED", "HCM refused the sign-in")
        if response.status_code >= 400:
            # The body is not logged or returned: it can repeat the request.
            log.warning(
                "boundary service call failed: path=%s status=%s", path, response.status_code
            )
            raise CrosswalkError(502, "HCM_ERROR", f"HCM answered {response.status_code}")
        try:
            return response.json()
        except ValueError:
            raise CrosswalkError(502, "HCM_ERROR", "HCM answer was not JSON") from None

    def hierarchy_definitions(self, tenant: str, request_info: RequestInfo) -> list[dict]:
        criteria = {"tenantId": tenant, "limit": self._settings.definitions_limit, "offset": 0}
        body = self._post(
            self._settings.definitions_path,
            {},
            {"BoundaryTypeHierarchySearchCriteria": criteria},
            request_info,
        )
        return body.get("BoundaryHierarchy") or []

    def relationships(self, tenant: str, hierarchy_type: str, request_info: RequestInfo) -> list:
        params = {"tenantId": tenant, "hierarchyType": hierarchy_type, "includeChildren": "true"}
        roots = _roots(self._post(self._settings.relationships_path, params, {}, request_info))
        if not roots:
            raise not_found(f"no tree for hierarchy type {hierarchy_type} in tenant {tenant}")
        return roots

    def confirm_access(
        self, tenant: str, hierarchy_type: str, top_level: str | None, request_info: RequestInfo
    ) -> None:
        """The same call that loads a tree, cut down to its top level, with this caller's
        sign-in. HCM grants each call separately, so the definitions search is not enough."""
        params = {"tenantId": tenant, "hierarchyType": hierarchy_type, "includeChildren": "false"}
        if top_level:
            params["boundaryType"] = top_level
        if not _roots(self._post(self._settings.relationships_path, params, {}, request_info)):
            # An empty answer is not a yes: a caller HCM shows nothing gets nothing here.
            raise CrosswalkError(403, "NOT_AUTHORISED", "HCM returned no tree for this sign-in")

    def projects(
        self, tenant: str, ids: list[str], with_descendants: bool, request_info: RequestInfo
    ) -> list[dict]:
        """Searched by id with the caller's sign-in. The project service refuses a search
        with no search field, so an empty id list is answered here without a call."""
        found: list[dict] = []
        limit = self._settings.project_search_limit
        for start in range(0, len(ids), limit):
            batch = ids[start : start + limit]
            params = {
                "tenantId": tenant,
                "limit": limit,
                "offset": 0,
                "includeDescendants": "true" if with_descendants else "false",
            }
            body = {"Projects": [{"id": project_id, "tenantId": tenant} for project_id in batch]}
            answer = self._post(self._settings.project_search_path, params, body, request_info)
            found.extend(answer.get("Project") or [])
        return found

    def confirm_records_access(self, tenant: str, request_info: RequestInfo) -> None:
        """One household search, limit 1, with the caller's own sign-in. Roles named in
        RequestInfo are not looked at: they come from the caller. HCM's answer decides."""
        params = {"tenantId": tenant, "limit": 1, "offset": 0}
        try:
            self._post(
                self._settings.household_search_path, params, {"Household": {}}, request_info
            )
        except CrosswalkError as error:
            if error.status == 403 or error.code == "NOT_AUTHORISED":
                raise CrosswalkError(
                    403, "RECORDS_NOT_ALLOWED", "HCM does not let this sign-in read households"
                ) from None
            raise

    def boundaries(self, tenant: str, codes: list[str], request_info: RequestInfo) -> list[dict]:
        """The boundary entities, in batches. The boundary service answers this call for any
        caller, so it is made only for codes of a tree this caller was just allowed to read."""
        found: list[dict] = []
        size = self._settings.geometry_batch_codes
        for start in range(0, len(codes), size):
            batch = codes[start : start + size]
            params = {
                "tenantId": tenant,
                "codes": ",".join(batch),
                "limit": len(batch),
                "offset": 0,
            }
            answer = self._post(self._settings.boundary_search_path, params, {}, request_info)
            found.extend(answer.get("Boundary") or [])
        return found


def _roots(body: dict) -> list:
    return [n for entry in body.get("TenantBoundary") or [] for n in entry.get("boundary") or []]
