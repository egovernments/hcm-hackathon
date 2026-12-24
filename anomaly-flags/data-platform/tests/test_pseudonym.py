import hashlib
import hmac

import pytest

from extract import pseudonym as ps

KEY = bytes(range(1, 33))
HEXKEY = KEY.hex()


def test_known_answer_vector_independent_of_implementation():
    expected = "p1_" + hmac.new(KEY, b"niramaya/worker/v1\x00" + b"worker-1", hashlib.sha256).hexdigest()
    assert ps.pseudonymize_worker("Worker-1", KEY) == expected


def test_deterministic_and_normalised():
    a = ps.pseudonymize_worker("0F8F-AA", KEY)
    assert a == ps.pseudonymize_worker("  0f8f-aa ", KEY) == ps.pseudonymize_worker("0F8F-AA", KEY)
    assert ps.pseudonymize_worker("other", KEY) != a


def test_key_dependent_and_not_a_plain_hash():
    other = bytes(range(2, 34))
    assert ps.pseudonymize_worker("w", KEY) != ps.pseudonymize_worker("w", other)
    assert hashlib.sha256(b"w").hexdigest() not in ps.pseudonymize_worker("w", KEY)


@pytest.mark.parametrize("raw", [None, "", "   ", "x" * 129])
def test_empty_or_oversized_ids_give_none(raw):
    assert ps.pseudonymize_worker(raw, KEY) is None


def test_output_never_contains_the_raw_id():
    assert "abc-123" not in ps.pseudonymize_worker("abc-123", KEY)


def test_load_key_ok_from_env_and_file(tmp_path):
    assert ps.load_key({"PSEUDONYM_KEY": HEXKEY}) == KEY
    f = tmp_path / "k"
    f.write_text(HEXKEY + "\n")
    assert ps.load_key({"PSEUDONYM_KEY_FILE": str(f)}) == KEY


@pytest.mark.parametrize("env", [
    {}, {"PSEUDONYM_KEY": ""}, {"PSEUDONYM_KEY": "zz" * 32}, {"PSEUDONYM_KEY": "ab" * 31}, {"PSEUDONYM_KEY": "ab" * 31 + "a"},
    {"PSEUDONYM_KEY": "00" * 32}, {"PSEUDONYM_KEY": HEXKEY, "PSEUDONYM_KEY_FILE": "x"}, {"PSEUDONYM_KEY_FILE": "does/not/exist"},
])
def test_bad_key_configuration_is_rejected_without_leaking_the_key(env):
    with pytest.raises(ps.PseudonymError) as e:
        ps.load_key(env)
    msg = str(e.value)
    for v in env.values():
        if v and len(v) > 8:
            assert v not in msg


def test_fingerprint_is_stable_short_and_not_the_key():
    fp = ps.key_fingerprint(KEY)
    assert fp == ps.key_fingerprint(KEY) and len(fp) == 16
    assert fp not in HEXKEY and fp != ps.key_fingerprint(bytes(range(2, 34)))


def test_party_handling():
    assert ps.pseudonymize_party("Wh-1", "WAREHOUSE", KEY) == "Wh-1"       # facility ids are kept EXACTLY as received
    assert ps.pseudonymize_party("Wh-1", "warehouse", KEY) == "Wh-1"       # (only the party TYPE is case-insensitive)
    assert ps.pseudonymize_party("u1", "STAFF", KEY) == ps.pseudonymize_worker("u1", KEY)
    assert ps.pseudonymize_party(None, "STAFF", KEY) is None
    assert ps.pseudonymize_party(None, None, KEY) is None            # no party at all


@pytest.mark.parametrize("raw,ptype", [("u1", None), ("u1", ""), ("u1", "???"), ("u1", "SOMETHING_NEW"), ("u1", "STAFF_X"),
                                       ("u1", "FACILITY"), (None, "SOMETHING_NEW"), ("u1", 5)])
def test_party_handling_fails_closed_on_unknown_or_missing_type(raw, ptype):
    with pytest.raises(ps.UnknownPartyType) as e:
        ps.pseudonymize_party(raw, ptype, KEY)
    assert "u1" not in str(e.value) and "SOMETHING_NEW" not in str(e.value)
