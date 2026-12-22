"""Client for the FieldWatch engine. It never logs, and no error it raises contains the token."""
import os
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

import requests

DEFAULT_URL = "http://localhost:8080"
TIMEOUT = (3, 20)
PAGE_SIZE = 200  # the engine's maximum
MAX_FLAGS = 1000
SEVERITIES = ("high", "medium", "low")

FIELD_NAMES = {
    "context.finding": "finding",
    "context.action_type": "action type",
    "context.outcome": "outcome",
    "reason_code": "reason",
    "note": "note",
    "row_version": "flag version",
}

# The engine should never send these. This is a second guard, on the words in an evidence key.
PRIVATE_WORDS = frozenset(
    "name names lat latitude lon lng long longitude gps geo location locations coordinate coordinates point points "
    "child children beneficiary beneficiaries household households phone mobile email address age dob birth gender".split()
)


class ApiError(Exception):
    """A failure whose text can be shown to the user as it is."""

    def __init__(self, message: str, status: Optional[int] = None, code: str = ""):
        super().__init__(message)
        self.status = status
        self.code = code


class StaleFlag(ApiError):
    """The flag changed after it was loaded."""


class EngineClient:
    is_demo = False

    def __init__(self, base_url: str, token: str, session: Optional[requests.Session] = None):
        self._base_url = base_url.rstrip("/")
        self._token = token.strip()
        self._session = session or requests.Session()
        self._is_engine = False

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> "EngineClient":
        return cls(env.get("FIELDWATCH_API_URL") or DEFAULT_URL, env.get("FIELDWATCH_ACCESS_TOKEN", ""))

    def health(self) -> Dict[str, Any]:
        """Also confirms that this address is the engine, so the token is not sent to some other service."""
        self._is_engine = False
        try:
            body = self._send("GET", "/health")
        except ApiError as e:
            if e.status is None:
                raise
            raise ApiError("The service at FIELDWATCH_API_URL is not a healthy FieldWatch engine. " + str(e), e.status) from None
        if not isinstance(body, dict) or "status" not in body or "data" not in body:
            raise ApiError("The service at FIELDWATCH_API_URL is not the FieldWatch engine.")
        self._is_engine = True
        return body

    def summary(self) -> Dict[str, Any]:
        return self._api("GET", "/api/flags/summary")

    def flags(self, status: Sequence[str] = (), area: Optional[str] = None) -> Tuple[List[Dict[str, Any]], int]:
        """Matching flags, sorted, and how many the engine has in total."""
        params: Dict[str, Any] = {"limit": PAGE_SIZE}
        if status:
            params["status"] = ",".join(status)
        if area:
            params["area"] = area_path(area)
        found: Dict[int, Dict[str, Any]] = {}  # by id: a flag can shift between pages while we read
        while True:
            page = self._api("GET", "/api/flags", params=params)
            found.update((item["id"], item) for item in page["items"])
            cursor = page.get("next_cursor")
            if not cursor or not page["items"] or len(found) >= MAX_FLAGS:
                return sort_flags(found.values()), page["total"]
            params["cursor"] = cursor

    def flag(self, flag_id: int) -> Dict[str, Any]:
        return self._api("GET", "/api/flags/%d" % flag_id)

    def activity(self, flag_id: int) -> Dict[str, Any]:
        return self._api("GET", "/api/flags/%d/activity" % flag_id)

    def transition(self, flag_id: int, action: str, row_version: int, context: Optional[Dict[str, Any]] = None,
                   reason_code: Optional[str] = None, note: Optional[str] = None) -> Dict[str, Any]:
        body: Dict[str, Any] = {"action": action, "row_version": row_version}
        if context:
            body["context"] = context
        if reason_code:
            body["reason_code"] = reason_code
        if note:
            body["note"] = note
        return self._api("POST", "/api/flags/%d/transition" % flag_id, json=body)

    def _api(self, method: str, path: str, **kwargs: Any) -> Any:
        if not self._token:
            raise ApiError("Set FIELDWATCH_ACCESS_TOKEN, then restart this app.")
        if not re.fullmatch(r"[\x21-\x7e]+", self._token):
            raise ApiError("FIELDWATCH_ACCESS_TOKEN has characters that cannot be sent. Check it, then restart this app.")
        if not self._is_engine:
            self.health()
        return self._send(method, path, auth=self._authorize, **kwargs)

    def _authorize(self, request: requests.PreparedRequest) -> requests.PreparedRequest:
        # An auth callable, because a ~/.netrc entry would replace a plain header.
        request.headers["Authorization"] = "Bearer " + self._token
        return request

    def _send(self, method: str, path: str, **kwargs: Any) -> Any:
        try:
            response = self._session.request(method, self._base_url + path, timeout=TIMEOUT, allow_redirects=False, **kwargs)
        except requests.RequestException:
            message = "Could not reach the engine. Check that it is running and that FIELDWATCH_API_URL is right."
            if method != "GET":
                message = "The engine did not answer, so the change may or may not be saved. Reload the flag before trying again."
            raise ApiError(message) from None
        try:
            body = response.json()
        except ValueError:
            body = None
        if not 200 <= response.status_code < 300:
            raise _error(response.status_code, body)
        if body is None:
            raise ApiError("The engine sent an answer this page cannot read.", response.status_code)
        return body


def _error(status: int, body: Any) -> ApiError:
    body = body if isinstance(body, dict) else {}
    code = str(body.get("code") or "")
    message = str(body.get("message") or "The engine could not do that (HTTP %d)." % status)
    if status == 401:
        message += " The engine did not accept FIELDWATCH_ACCESS_TOKEN."
    fields = body.get("fields")
    if isinstance(fields, list) and fields:
        message += " Check: " + ", ".join(FIELD_NAMES.get(str(f), str(f)) for f in fields) + "."
    return (StaleFlag if status == 409 else ApiError)(message, status, code)


def area_path(area: str) -> str:
    return area.strip().rstrip("/") + "/"


def parse_time(value: Optional[str]) -> Optional[datetime]:
    """Read the engine's UTC times. Python 3.9 accepts neither 'Z' nor nanoseconds."""
    if not value:
        return None
    text = re.sub(r"\.(\d+)", lambda m: "." + m.group(1)[:6].ljust(6, "0"), value.replace("Z", "+00:00"))
    return datetime.fromisoformat(text)


def sort_flags(items: Any) -> List[Dict[str, Any]]:
    """Highest severity first, then newest event first."""
    oldest = datetime.min.replace(tzinfo=timezone.utc)
    newest_first = sorted(items, key=lambda f: parse_time(f.get("event_at")) or oldest, reverse=True)
    return sorted(newest_first, key=lambda f: SEVERITIES.index(f["severity"]) if f["severity"] in SEVERITIES else len(SEVERITIES))


def safe_evidence(evidence: Optional[Dict[str, Any]]) -> Tuple[Dict[str, Any], int]:
    """Evidence that may be shown, and how many entries were held back."""
    shown = {}
    for key, value in (evidence or {}).items():
        words = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", key).lower()
        private = PRIVATE_WORDS.intersection(re.split(r"[^a-z]+", words))
        if not private and not isinstance(value, (dict, list)):
            shown[key] = value
    return shown, len(evidence or {}) - len(shown)
