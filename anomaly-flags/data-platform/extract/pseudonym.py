"""Identifier pseudonymisation: HMAC-SHA-256 with a secret key held OUTSIDE the repository.

Two identity categories, each with its OWN HMAC domain and its OWN visible prefix, so the same raw value can never produce the
same pseudonym in two categories (a worker id and a beneficiary id that happen to be equal stay unlinkable):
  workers       pseudonymize_worker()       prefix p1_  domain niramaya/worker/v1       (createdby, clientcreatedby, staffid, STAFF stock parties)
  beneficiaries pseudonymize_beneficiary()  prefix b1_  domain niramaya/beneficiary/v1  (project_beneficiary.beneficiaryid)
Only EQUALITY is preserved, which is what DUPLICATE_BENEFICIARY needs; the raw beneficiary id is never stored anywhere.

* Same function for createdby, clientcreatedby, project_staff.staffid and staff-type stock parties.
* Deterministic, so the same worker maps to the same pseudonym in every import, as long as the key is unchanged.
* No raw-id -> pseudonym mapping is persisted anywhere. Facility ids never go through this function.
* The key is read from PSEUDONYM_KEY (hex, >= 32 bytes) or PSEUDONYM_KEY_FILE (path to a file holding the hex).
  Error messages never include the key or any id.

Later, ids received from DIGIT APIs (e.g. the logged-in user's uuid) MUST be passed through pseudonymize_worker() with the
same key before being compared with src data, so the two sides meet on the pseudonym and the raw id stays in memory only.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import re
from typing import Mapping

PREFIX = "p1_"                     # pseudonym scheme version (change only together with a documented key/scheme rotation)
BENEFICIARY_PREFIX = "b1_"
_DOMAIN = b"niramaya/worker/v1\x00"
_BENEFICIARY_DOMAIN = b"niramaya/beneficiary/v1\x00"
_KEYCHECK = b"niramaya/key-check/v1"
MIN_KEY_BYTES = 32
# Stock party types are an explicit closed set. Anything else is rejected (fail closed), never guessed.
STAFF_PARTY_TYPES = frozenset({"STAFF"})          # workers: pseudonymised
FACILITY_PARTY_TYPES = frozenset({"WAREHOUSE"})   # facilities: kept raw, never run through the worker pseudonym
_HEX_RE = re.compile(r"^[0-9a-fA-F]+$")


class PseudonymError(ValueError):
    pass


def load_key(env: Mapping[str, str] | None = None) -> bytes:
    env = os.environ if env is None else env
    value = env.get("PSEUDONYM_KEY")
    path = env.get("PSEUDONYM_KEY_FILE")
    if value and path:
        raise PseudonymError("set only one of PSEUDONYM_KEY and PSEUDONYM_KEY_FILE")
    if path:
        try:
            with open(path, "r", encoding="utf-8") as fh:
                value = fh.read().strip()
        except OSError:
            raise PseudonymError("PSEUDONYM_KEY_FILE cannot be read") from None
    if not value:
        raise PseudonymError("pseudonymisation key is not configured (PSEUDONYM_KEY or PSEUDONYM_KEY_FILE)")
    value = value.strip()
    if not _HEX_RE.match(value) or len(value) % 2:
        raise PseudonymError("pseudonymisation key must be hex")
    key = bytes.fromhex(value)
    if len(key) < MIN_KEY_BYTES:
        raise PseudonymError(f"pseudonymisation key must be at least {MIN_KEY_BYTES} bytes")
    if len(set(key)) < 8:
        raise PseudonymError("pseudonymisation key looks degenerate")
    return key


def normalize(raw) -> str | None:
    if raw is None:
        return None
    s = str(raw).strip().lower()
    if not s or len(s) > 128:
        return None
    return s


def facility_id(raw) -> str | None:
    """Facility (warehouse) identifiers are kept EXACTLY as received: no case-folding and no trimming, so they still join with
    the unmodified `facilityid` column and with the source. Blank or oversized values give None (they cannot be real ids)."""
    if raw is None:
        return None
    s = str(raw)
    if not s.strip() or len(s) > 128:
        return None
    return s


def _pseudonym(prefix: str, domain: bytes, raw, key: bytes) -> str | None:
    s = normalize(raw)
    if s is None:
        return None
    return prefix + hmac.new(key, domain + s.encode("utf-8"), hashlib.sha256).hexdigest()


def pseudonymize_worker(raw, key: bytes) -> str | None:
    return _pseudonym(PREFIX, _DOMAIN, raw, key)


def pseudonymize_beneficiary(raw, key: bytes) -> str | None:
    """Beneficiary identifier -> domain-separated pseudonym. Same raw id (after trim/lower-casing) -> same pseudonym, for as long
    as the key is unchanged; a blank or oversized id gives None (it cannot be a real id and must not be grouped with others)."""
    return _pseudonym(BENEFICIARY_PREFIX, _BENEFICIARY_DOMAIN, raw, key)


def key_fingerprint(key: bytes) -> str:
    """Non-reversible short check value stored with each import batch so a changed key is detected, never the key itself."""
    return hmac.new(key, _KEYCHECK, hashlib.sha256).hexdigest()[:16]


class UnknownPartyType(ValueError):
    """Raised for a stock party whose type is not explicitly recognised. Carries no value: the type text is never echoed."""


def pseudonymize_party(raw, party_type, key: bytes) -> str | None:
    """Stock sender/receiver, FAIL CLOSED: STAFF -> worker pseudonym; WAREHOUSE -> the facility id exactly as received;
    any other or missing type raises UnknownPartyType. No id and no type means no party (None)."""
    t = None if party_type is None else str(party_type).strip().upper()
    if t in STAFF_PARTY_TYPES:
        return pseudonymize_worker(raw, key)
    if t in FACILITY_PARTY_TYPES:
        return facility_id(raw)
    if raw is None and party_type is None:
        return None
    raise UnknownPartyType()
