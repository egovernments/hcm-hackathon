"""A scripted stand-in for DockerRunner (no Docker, no database) plus fabricated inventory data."""
import copy
import json

from backup import inventory

TOC_OK = """;
; Archive created at 2026-12-22 10:00:00 UTC
;     dbname: fixture_db
;     TOC Entries: 41
;     Compression: gzip
;     Dump Version: 1.15-0
;     Format: CUSTOM
;     Integer: 4 bytes
;     Offset: 8 bytes
;     Dumped from database version: 15.17 (Debian 15.17-1.pgdg13+1)
;     Dumped by pg_dump version: 15.17 (Debian 15.17-1.pgdg13+1)
;
;
; Selected TOC Entries:
"""
ROLES = [{"name": n, "superuser": False, "createdb": False, "createrole": False, "replication": False, "bypassrls": False,
          "conn_limit": c, "can_login": True} for n, c in (("anomaly_engine", 10), ("anomaly_loader", 4))] + [
    {"name": "anomaly_admin", "superuser": True, "createdb": True, "createrole": True, "replication": True,
     "bypassrls": True, "conn_limit": -1, "can_login": True}]


def sample_inventory():
    return {
        "database_owner": "anomaly_admin", "schemas": ["app", "meta", "public", "src"],
        "schema_owners": {"app": "anomaly_admin", "meta": "anomaly_admin", "public": "pg_database_owner", "src": "anomaly_admin"},
        "tables": {"src.t": 3, "app.flags": 2, "meta.schema_migrations": 4}, "table_owners": {"src.t": "anomaly_admin"},
        "columns": {"src.t": "abc"}, "constraints": {"src.t": 1}, "sequences": {"app.flags_id_seq": 2},
        "roles": sorted(ROLES, key=lambda r: r["name"]), "schema_privileges": {"anomaly_engine@src": "U"},
        "table_privileges": {"anomaly_engine@src@SELECT": "1/1"},
        "database_privileges": {"anomaly_admin": "ctC", "anomaly_engine": "c", "anomaly_loader": "ct"},
        "public_database_privileges": "", "migrations": ["V001", "V002", "V003", "V004"],
    }


class FakeRunner:
    container = "niramaya-backup-test-db"
    user = "postgres"
    password_env = None

    def __init__(self, inv=None, dump=b"PGDMP-fake-archive-bytes" * 50, toc=TOC_OK, dump_rc=0, toc_rc=0, restore=(0, 0),
                 facts=None, server_num=150017, existing_dbs=(), roles=None, inv_after_restore=None, inv_after_dump=None):
        self.inv = inv or sample_inventory()
        self.inv_after_dump = inv_after_dump
        self.inv_after_restore = inv_after_restore
        self.dump, self.toc_text, self.dump_rc, self.toc_rc, self.restore_result = dump, toc, dump_rc, toc_rc, restore
        self.facts = facts or {"running": True, "ports": [55435], "volumes": [], "networks": ["niramaya_backup_test_net"],
                               "project": "niramaya-backup-test", "name": self.container}
        self.server_num, self.existing = server_num, set(existing_dbs)
        self.roles = roles if roles is not None else ROLES
        self.calls: list[str] = []
        self.created: set[str] = set()
        self.dropped: list[str] = []
        self.inv_calls = 0

    def _current_inv(self, db):
        if db in self.created and self.inv_after_restore is not None:
            return self.inv_after_restore
        if db not in self.created and self.inv_after_dump is not None and self.inv_calls > 1:
            return self.inv_after_dump
        return self.inv

    # -- runner interface
    def sql(self, db, sql):
        self.calls.append(f"sql:{db}:{sql[:60]}")
        if sql == inventory.INVENTORY_SQL:
            self.inv_calls += 1
            inv = self._current_inv(db)
            return json.dumps({k: v for k, v in inv.items() if k != "migrations"})
        if sql == inventory.HAS_LEDGER_SQL:
            return "t" if self.inv.get("migrations") is not None else "f"
        if sql == inventory.LEDGER_SQL:
            return json.dumps(self._current_inv(db)["migrations"])
        if "server_version_num" in sql and "||" in sql:
            return "15.17 (Debian 15.17-1.pgdg13+1)|%d" % self.server_num
        if "server_version_num" in sql:
            return str(self.server_num)
        if "FROM pg_roles" in sql:
            return json.dumps(self.roles)
        if "count(*) FROM pg_database" in sql:
            return "1" if any(f"'{d}'" in sql for d in self.existing | self.created) else "0"
        if sql == inventory.DATABASES_SQL:
            return json.dumps(sorted({"postgres"} | self.existing | self.created))
        if sql.startswith("CREATE DATABASE"):
            self.created.add(sql.split('"')[1])
            return ""
        if sql.startswith("DROP DATABASE"):
            name = sql.split('"')[1]
            self.created.discard(name)
            self.dropped.append(name)
            return ""
        if sql == "SELECT 1":
            return "1"
        return ""

    def tool_versions(self):
        return "pg_dump (PostgreSQL) 15.17 | pg_restore (PostgreSQL) 15.17"

    def dump_to(self, db, fileobj):
        self.calls.append("dump")
        fileobj.write(self.dump)
        return self.dump_rc

    def toc(self, path):
        self.calls.append("toc")
        return self.toc_rc, self.toc_text

    def restore_from(self, db, path):
        self.calls.append(f"restore:{db}")
        return self.restore_result

    def inspect_target(self):
        self.calls.append("inspect")
        return copy.deepcopy(self.facts)
