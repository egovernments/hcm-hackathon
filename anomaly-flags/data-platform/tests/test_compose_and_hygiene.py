import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
REPO = ROOT.parent
COMPOSE = yaml.safe_load((ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
DB = COMPOSE["services"]["db"]


def test_dedicated_names_and_pinned_family():
    assert COMPOSE["name"] == "niramaya-anomaly"
    assert DB["container_name"] == "niramaya-anomaly-db"
    assert DB["image"] == "postgres:15.17"
    assert DB["environment"]["POSTGRES_DB"] == "anomaly"
    assert COMPOSE["volumes"]["niramaya_anomaly_pgdata"]["name"] == "niramaya_anomaly_pgdata"
    assert COMPOSE["networks"]["niramaya_anomaly_net"]["name"] == "niramaya_anomaly_net"
    assert DB["networks"] == ["niramaya_anomaly_net"] and set(COMPOSE["networks"]) == {"niramaya_anomaly_net"}


def test_never_touches_another_projects_resources():
    text = (ROOT / "docker-compose.yml").read_text(encoding="utf-8").lower()
    for other in ("ai-validator", "pgvector", "55432"):
        assert other not in text.replace("55432 belongs to another project's configuration", "")


def test_port_is_localhost_only_and_not_the_other_projects_port():
    assert DB["ports"] == ["127.0.0.1:55433:5432"]


def test_volume_is_named_and_no_bind_mounts_or_host_access():
    assert DB["volumes"] == ["niramaya_anomaly_pgdata:/var/lib/postgresql/data"]
    for k in ("privileged", "network_mode", "pid", "ipc", "cap_add", "devices", "extra_hosts"):
        assert k not in DB
    assert "no-new-privileges:true" in DB["security_opt"]


def test_password_comes_from_a_required_variable_not_a_literal():
    pw = DB["environment"]["POSTGRES_PASSWORD"]
    assert re.fullmatch(r"\$\{ANOMALY_ADMIN_PASSWORD:\?[^}]+\}", pw)
    assert DB["environment"]["POSTGRES_USER"] == "anomaly_admin"
    assert "scram-sha-256" in DB["environment"]["POSTGRES_INITDB_ARGS"]


def test_resilience_and_log_safety_settings():
    assert DB["restart"] == "unless-stopped" and DB["mem_limit"] == "1g"
    assert DB["healthcheck"]["test"][0] == "CMD-SHELL" and "pg_isready" in DB["healthcheck"]["test"][1]
    cmd = " ".join(DB["command"])
    assert "log_statement=none" in cmd and "password_encryption=scram-sha-256" in cmd


def test_env_example_has_names_only_and_covers_required_variables():
    lines = [l for l in (ROOT / ".env.example").read_text(encoding="utf-8").splitlines() if l and not l.startswith("#")]
    kv = dict(l.split("=", 1) for l in lines)
    for needed in ("ANOMALY_ADMIN_PASSWORD", "ANOMALY_LOADER_PASSWORD", "ANOMALY_ENGINE_PASSWORD", "PSEUDONYM_KEY",
                   "SRC_PGHOST", "SRC_PGUSER", "SRC_PGPASSWORD", "SRC_PGSSLROOTCERT", "BACKUP_DIR"):
        assert needed in kv
    for k, v in kv.items():
        if k != "BACKUP_DIR":
            assert v == "", f"{k} must be empty in the example"
    assert not (ROOT / ".env").exists()


def test_gitignore_blocks_secrets_dumps_and_keys():
    gi = (REPO / ".gitignore").read_text(encoding="utf-8").splitlines()
    for p in (".env", "*.env", "!.env.example", "*.dump", "*.key", "*.pem", "*.crt", "*.cer", "backups/"):
        assert p in gi


SECRET_PATTERNS = [
    re.compile(r"postgres(ql)?://[^\s:@]+:[^\s@]+@", re.I),                 # URL with embedded password
    re.compile(r"(PASSWORD|SECRET|API_KEY|TOKEN)[ \t]*[=:][ \t]*[\"']?(?!\$\{|\s|\"|')[A-Za-z0-9/+_\-]{6,}", re.I),
    re.compile(r"PASSWORD\s+'[^']+'", re.I),                                  # SQL: ... PASSWORD 'literal'
    re.compile(r"(?<!sha256:)\b[0-9a-f]{64}\b"),                                          # 32-byte hex key pasted in
]


def test_no_secret_like_values_in_any_committed_data_platform_file():
    for f in ROOT.rglob("*"):
        if not f.is_file() or f.suffix in {".pyc"} or "__pycache__" in f.parts or ".pytest_cache" in f.parts:
            continue
        if f.name == "test_compose_and_hygiene.py" or f.name == "test_pseudonym.py":
            continue
        text = f.read_text(encoding="utf-8", errors="ignore")
        for pat in SECRET_PATTERNS:
            assert not pat.search(text), (f.name, pat.pattern)


# ---------------------------------------------------------------- disposable test instance + preflight script
TEST = yaml.safe_load((ROOT / "docker-compose.test.yml").read_text(encoding="utf-8"))
TDB = TEST["services"]["testdb"]


def test_test_instance_shares_nothing_with_the_persistent_database():
    assert TEST["name"] == "niramaya-anomaly-test" and TEST["name"] != COMPOSE["name"]
    assert TDB["container_name"] == "niramaya-anomaly-test-db" and TDB["container_name"] != DB["container_name"]
    assert TDB["ports"] == ["127.0.0.1:55434:5432"]
    assert TDB["networks"] == ["niramaya_anomaly_test_net"] and set(TEST["networks"]) == {"niramaya_anomaly_test_net"}
    assert TEST["networks"]["niramaya_anomaly_test_net"]["name"] == "niramaya_anomaly_test_net"
    assert TDB["image"] == DB["image"] == "postgres:15.17"
    raw = (ROOT / "docker-compose.test.yml").read_text(encoding="utf-8")
    for forbidden in ("niramaya_anomaly_pgdata", "55433", "niramaya-anomaly-db", "niramaya_anomaly_net"):
        assert forbidden not in yaml.safe_dump(TEST), forbidden
    assert "niramaya_anomaly_pgdata" not in raw      # not even in a comment


def test_test_instance_has_no_volumes_at_all_only_tmpfs():
    assert "volumes" not in TEST and "volumes" not in TDB
    assert TDB["tmpfs"] == ["/var/lib/postgresql/data"]
    for k in ("privileged", "network_mode", "cap_add", "devices", "pid", "ipc"):
        assert k not in TDB
    assert TDB["restart"] == "no"


def test_test_instance_password_is_a_required_variable_distinct_from_the_admin_one():
    pw = TDB["environment"]["POSTGRES_PASSWORD"]
    assert re.fullmatch(r"\$\{ANOMALY_TEST_PG_PASSWORD:\?[^}]+\}", pw)
    assert "ANOMALY_TEST_PG_PASSWORD" in (ROOT / ".env.example").read_text(encoding="utf-8")


PREFLIGHT = (ROOT / "scripts" / "docker_preflight.sh").read_text(encoding="utf-8")


def test_preflight_script_is_read_only():
    code = "\n".join(l for l in PREFLIGHT.splitlines() if not l.strip().startswith("#"))
    for verb in (r"docker\s+(run|start|stop|restart|kill|rm|rmi|pull|create|exec|cp|load|save|build|push|commit)\b",
                 r"docker\s+(volume|network|container|image|system|builder)\s+(create|rm|remove|prune|load)\b",
                 r"docker\s+compose(\s+(-f|--env-file|-p)\s+\S+)*\s+(up|down|start|stop|create|rm|pull|build|run|exec)\b",
                 r"\bdocker\s+inspect\s+(?![^\n]*--format)", r"\benv\s*$", r"\bprintenv\b", r"\bcat\s+[^|\n]*\.env"):
        assert not re.search(verb, code, re.M), verb
    for c in re.findall(r"docker (?:container |volume |network |image )?inspect [^\n]*", code):
        assert "--format" in c or ">/dev/null" in c, c


def test_preflight_checks_every_name_port_tag_and_compose_requirement():
    for needle in ("niramaya-anomaly-db", "niramaya-anomaly-test-db", "niramaya_anomaly_pgdata", "niramaya_anomaly_net",
                   "niramaya_anomaly_test_net", "5543[34]", "postgres:15.17", "config --quiet", "docker-compose.test.yml",
                   "env -u ANOMALY_ADMIN_PASSWORD", "env -u ANOMALY_TEST_PG_PASSWORD", "manifest inspect"):
        assert needle in PREFLIGHT, needle


def test_the_repo_never_documents_or_scripts_a_volume_destroying_command():
    pat = re.compile(r"(down\s+(-\w*v\w*|--volumes)|--volumes\b(?!\s*$)|volume\s+(rm|prune)|system\s+prune|rm\s+(-\w*v\w*))", re.I)
    for f in ROOT.rglob("*"):
        if f.suffix in {".md", ".sh", ".yml", ".ps1", ".sql"} and f.is_file():
            for line in f.read_text(encoding="utf-8").splitlines():
                if "never" in line.lower() or "NEVER" in line:
                    continue
                if pat.search(line) and "config --volumes" not in line:
                    raise AssertionError((f.name, line.strip()))


# ---------------------------------------------------------------- backup/restore drill instance
BK = yaml.safe_load((ROOT / "docker-compose.backup-test.yml").read_text(encoding="utf-8"))
BDB = BK["services"]["backupdb"]


def test_backup_test_instance_has_its_own_names_port_network_and_no_volumes():
    assert BK["name"] == "niramaya-backup-test" and BDB["container_name"] == "niramaya-backup-test-db"
    assert BDB["image"] == "postgres:15.17" and BDB["ports"] == ["127.0.0.1:55435:5432"]
    assert BDB["networks"] == ["niramaya_backup_test_net"] and set(BK["networks"]) == {"niramaya_backup_test_net"}
    assert BK["networks"]["niramaya_backup_test_net"]["name"] == "niramaya_backup_test_net"
    assert "volumes" not in BK and "volumes" not in BDB and BDB["tmpfs"] == ["/var/lib/postgresql/data"]
    assert BDB["restart"] == "no"
    for k in ("privileged", "network_mode", "cap_add", "devices", "pid", "ipc", "extra_hosts"):
        assert k not in BDB


def test_backup_test_instance_cannot_reference_any_other_niramaya_resource_or_env_file():
    raw = (ROOT / "docker-compose.backup-test.yml").read_text(encoding="utf-8")
    body = "\n".join(l for l in raw.splitlines() if not l.strip().startswith("#"))
    for forbidden in ("niramaya_anomaly_pgdata", "niramaya_anomaly_net", "niramaya_anomaly_test_net", "niramaya-anomaly",
                      "55433", "55434", "ANOMALY_ADMIN_PASSWORD", "ANOMALY_TEST_PG_PASSWORD", "niramaya-anomaly.env"):
        assert forbidden not in body, forbidden
    assert "niramaya-anomaly.env" not in raw                       # not even named in a comment
    assert re.fullmatch(r"\$\{BACKUP_TEST_PG_PASSWORD:\?[^}]+\}", BDB["environment"]["POSTGRES_PASSWORD"])
    ports = {p.split(":")[1] for s in (COMPOSE, TEST, BK) for sv in s["services"].values() for p in sv["ports"]}
    assert len(ports) == 3                                           # 55433 / 55434 / 55435 are all distinct


# ---------------------------------------------------------------- role-configuration restore rehearsal instance
RR = yaml.safe_load((ROOT / "docker-compose.restore-role-test.yml").read_text(encoding="utf-8"))
RDB = RR["services"]["roletestdb"]


def test_restore_role_test_instance_is_bootstrapped_like_the_real_one_but_fully_separate():
    assert RR["name"] == "niramaya-restore-role-test" and RDB["container_name"] == "niramaya-restore-role-test-db"
    assert RDB["image"] == "postgres:15.17" and RDB["ports"] == ["127.0.0.1:55436:5432"]
    assert RDB["environment"]["POSTGRES_USER"] == DB["environment"]["POSTGRES_USER"] == "anomaly_admin"   # same bootstrap role
    assert RDB["networks"] == ["niramaya_restore_role_test_net"] and set(RR["networks"]) == {"niramaya_restore_role_test_net"}
    assert "volumes" not in RR and "volumes" not in RDB and RDB["tmpfs"] == ["/var/lib/postgresql/data"]
    assert RDB["restart"] == "no"
    for k in ("privileged", "network_mode", "cap_add", "devices", "pid", "ipc", "extra_hosts"):
        assert k not in RDB
    assert re.fullmatch(r"\$\{RESTORE_ROLE_TEST_PG_PASSWORD:\?[^}]+\}", RDB["environment"]["POSTGRES_PASSWORD"])


def test_restore_role_test_instance_references_nothing_that_belongs_to_another_project():
    raw = (ROOT / "docker-compose.restore-role-test.yml").read_text(encoding="utf-8")
    body = "\n".join(l for l in raw.splitlines() if not l.strip().startswith("#"))
    for forbidden in ("niramaya_anomaly_pgdata", "niramaya_anomaly_net", "niramaya_anomaly_test_net", "niramaya_backup_test_net",
                      "niramaya-anomaly", "niramaya-backup", "55433", "55434", "55435", "ANOMALY_ADMIN_PASSWORD",
                      "ANOMALY_TEST_PG_PASSWORD", "BACKUP_TEST_PG_PASSWORD"):
        assert forbidden not in body, forbidden
    assert "niramaya-anomaly.env" not in raw
    ports = {p.split(":")[1] for s in (COMPOSE, TEST, BK, RR) for sv in s["services"].values() for p in sv["ports"]}
    assert len(ports) == 4
