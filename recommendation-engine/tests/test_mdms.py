"""The MDMS client against a pretend MDMS: login, reading, and saving only what changed."""
import pytest

from engine import mdms

LOCAL = {"MDMS_URL": "http://mdms", "HCM_TENANT_ID": "kb"}


class Server:
    """Answers like MDMS: a record can be read only after it was saved."""
    def __init__(self, *records, saves=True):
        self.rows, self.saves, self.calls = [{"id": str(i), "isActive": True, "data": d} for i, d in enumerate(records)], saves, []

    def __call__(self, url, body, headers=None):
        self.calls.append((url, body))
        if url.endswith("/user/oauth/token"):
            return {"access_token": "token-1", "UserRequest": {"uuid": "u-1"}}
        if "_search" in url:
            return {"mdms": self.rows}
        if self.saves:
            new = body["Mdms"]
            self.rows = [r for r in self.rows if r.get("id") != new.get("id")] + [new]
        return {}

    def writes(self):
        return [url.rsplit("/", 2)[-2] for url, _ in self.calls if "_create" in url or "_update" in url]


@pytest.fixture
def server(monkeypatch):
    def start(*records, **k):
        s = Server(*records, **k)
        monkeypatch.setattr(mdms, "post", s); monkeypatch.setattr(mdms.time, "sleep", lambda s: None)
        return s
    return start


def test_only_a_changed_record_is_written(server):
    s = server({"code": "AZT.DEFAULT", "version": 1})
    m = mdms.Mdms(LOCAL)
    assert m.save({"code": "AZT.DEFAULT", "version": 1}) == "no change" and s.writes() == []
    assert m.save({"code": "AZT.DEFAULT", "version": 2}) == "changed" and s.writes() == ["_update"]
    assert m.save({"code": "AZT.c1", "version": 1}) == "created" and s.writes() == ["_update", "_create"]
    assert sorted(r["data"]["code"] for r in m.records()) == ["AZT.DEFAULT", "AZT.c1"]


def test_a_record_that_never_arrives_is_an_error(server):
    server(saves=False)
    with pytest.raises(TimeoutError, match="persister"):
        mdms.Mdms(LOCAL).save({"code": "AZT.c1"})


def test_inactive_and_other_records_are_left_out(server):
    s = server({"code": "A", "campaignType": "AZT"}, {"code": "B", "campaignType": "SMC"}, {"code": "C", "campaignType": "AZT"})
    s.rows[2]["isActive"] = False
    assert [r["data"]["code"] for r in mdms.Mdms(LOCAL).records(campaignType="AZT")] == ["A"]


def test_a_shared_mdms_needs_the_login_and_is_only_read(server):
    s = server({"code": "A"})
    m = mdms.Mdms({"HCM_BASE_URL": "http://hcm/console/", "HCM_USERNAME": "u", "HCM_PASSWORD": "p", "HCM_TENANT_ID": "kb"})
    assert s.calls[0][0] == "http://hcm/user/oauth/token" and m.records()[0]["data"] == {"code": "A"}
    url, body = s.calls[-1]
    assert url == "http://hcm/mdms-v2/v2/_search" and body["RequestInfo"]["authToken"] == "token-1"
    with pytest.raises(PermissionError):
        m.save({"code": "A", "version": 2})
    assert s.writes() == []
