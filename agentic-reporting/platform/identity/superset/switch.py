#!/usr/bin/env python3
"""Moves a Superset's database to a volume, and turns Keycloak sign-in on or off.

    python3 switch.py move DIR    save the database, then keep it on a volume. Sign-in stays as it is
    (access owner)                ./access apply --tool superset
    python3 switch.py dashboards DIR FILE.zip    imports and publishes the dashboards people will see, and checks each role gets figures
    python3 switch.py on DIR      Keycloak sign-in. Refuses until the database is on a volume, every access rule is on, and each role has a dashboard with figures
    python3 switch.py backup DIR  a checked copy of the database while it runs, in state/superset/. It holds password hashes
    python3 switch.py off DIR     back to Superset's own password form. Nothing is lost. The volume and the settings for its database stay
    python3 switch.py undo DIR    back to before `move`: database inside the container, write-ahead logging off, usage log in the database again

DIR is the folder with the Superset's compose.yaml, such as services/export/superset. The one file written there is compose.override.yaml, which
docker compose reads by itself, so everyday commands keep working. SUPERSET_PUBLIC_URL is the address people use (default: 8517).
Every step counts dashboards, charts, datasets, people, roles and row rules before and after, and puts the old state back if one is missing.
"""
import json, os, re, sqlite3, subprocess, sys, tempfile, time, urllib.error, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dashboards as boards

ME = Path(__file__).resolve().parent
URL = os.environ.get("SUPERSET_PUBLIC_URL", os.environ.get("SUPERSET_URL", "http://127.0.0.1:8517"))
PASSWORD = os.environ.get("SUPERSET_ADMIN_FILE", str(ME.parents[2] / "services/export/.secrets/superset_admin"))  # only to compare the rules
DB = "/app/superset_home/superset.db"
COUNT = f"""
import sqlite3, json
c = sqlite3.connect('file:{DB}?mode=ro', uri=True)
print(json.dumps({{t: c.execute('select count(*) from ' + t).fetchone()[0] for t in ('dashboards','slices','tables','dbs','ab_user','ab_role','row_level_security_filters','report_schedule')}} | {{'roles': [r[0] for r in c.execute('select name from ab_role')], 'ok': c.execute('pragma integrity_check').fetchone()[0]}}))"""


_b = Path(os.environ.get("BRIDGE_DIR", ME.parents[1] / "bridge"))
# "Make a report", mounted from the bridge owner's own files, so a new version needs only a restart.
BRIDGE = {_b / "superset-plugin/report_bridge_superset.py": "/app/pythonpath/report_bridge_superset.py", _b / "state/report_bridge_key": "/app/pythonpath/report_bridge_key", _b / "superset-plugin/config_lines.py": "/identity/bridge_lines.py"}
BRIDGE = {f: t for f, t in BRIDGE.items() if f.exists()}          # without the bridge, Superset simply has no "Make a report" button


def run(*a, cwd=None, check=True, **k):
    r = subprocess.run(a, cwd=cwd, text=True, capture_output=True, **k)
    if check and r.returncode: raise RuntimeError(f"{' '.join(a[:5])}: {(r.stderr or r.stdout).strip()[-500:]}")
    return r.stdout.strip()


def by_hand(project):
    """Files somebody put into the running container (a plugin, a changed config). A new container would lose them, so `move` keeps them here and mounts them."""
    return ME.parent / "state/superset" / project / "pythonpath"


def override(signin, project):
    lines = ["# Written by platform/identity/superset/switch.py. Without this file Superset starts with an empty database.", "services:", "  superset:"]
    if signin:
        lines += ["    image: hack-superset:6.1.0-signin", f"    build: !override {{ context: {ME} }}"]
    lines += ["    logging: { driver: json-file, options: { max-size: 10m, max-file: '3' } }"]
    lines += ["    environment:", "      SUPERSET_CONFIG_PATH: /identity/team_config.py", "      PYTHONPATH: /app/pythonpath:/identity"]
    if signin: lines += ["      IDENTITY_CLIENT: /identity/client.json", f"      SUPERSET_PUBLIC_URL: {URL}"]
    lines += ["    volumes:", "      - home:/app/superset_home"] + [f"      - {f}:/app/pythonpath/{f.name}:ro" for f in sorted(by_hand(project).glob("*"))]
    lines += [f"      - {ME / 'team_config.py'}:/identity/team_config.py:ro"] + [f"      - {f}:{t}:ro" for f, t in BRIDGE.items()]
    if signin:
        lines += [f"      - {p}:/identity/{n}:ro" for p, n in ((ME / "superset_signin.py", "superset_signin.py"), (ME.parent / "lib/python/hcm_identity.py", "hcm_identity.py"), (ME.parent / "state/clients/superset.json", "client.json"))]
    return "\n".join(lines + ["volumes: { home: {} }", ""])


class Superset:
    def __init__(self, d):
        self.dir = Path(d).resolve()
        if not (self.dir / "compose.yaml").exists(): sys.exit(f"No compose.yaml in {self.dir}")
        self.file = self.dir / "compose.override.yaml"
        self.id = self.compose("ps", "-aq", "superset")
        if not self.id: sys.exit("That Superset is not running.")

    def compose(self, *a): return run("docker", "compose", *a, cwd=self.dir)
    def mounts(self): return {m["Destination"]: m for m in json.loads(run("docker", "inspect", self.id, "--format", "{{json .Mounts}}"))}
    def count(self): return json.loads(run("docker", "exec", self.id, "python", "-c", COUNT))
    @property
    def project(self): return json.loads(self.compose("config", "--format", "json"))["name"]
    def volume(self): return self.project + "_home"

    def only_bridge_lines(self):
        """Is the config in the container the image's own plus the bridge's lines? team_config.py adds those lines itself."""
        f, image = "/app/pythonpath/superset_config.py", run("docker", "inspect", self.id, "--format", "{{.Image}}")
        own, now = run("docker", "run", "--rm", "--network", "none", "--entrypoint", "cat", image, f), run("docker", "exec", self.id, "cat", f) if self.running() else self.read(f)
        rest = now[len(own):].strip() if now.startswith(own) else None
        code = lambda t: [l.strip() for l in t.splitlines() if l.strip() and not l.startswith("#")]
        ours = next((k for k, v in BRIDGE.items() if v.endswith("bridge_lines.py")), None)
        return rest is not None and (not rest or (ours is not None and code(rest) == code(ours.read_text())))

    def running(self): return run("docker", "inspect", self.id, "--format", "{{.State.Running}}") == "true"
    def read(self, path):
        import io, tarfile
        r = subprocess.run(["docker", "cp", f"{self.id}:{path}", "-"], capture_output=True)
        with tarfile.open(fileobj=io.BytesIO(r.stdout)) as t: return t.extractfile(t.getmembers()[0]).read().decode().strip()

    def save_by_hand(self):
        keep, mounted = by_hand(self.project), self.mounts()
        for l in run("docker", "diff", self.id).splitlines():
            m = re.fullmatch(r"[AC] (/app/pythonpath/([\w.-]+\.py|[\w-]+))", l)
            if not m or m[1] in mounted or m[1] in BRIDGE.values() or m[2] == "__pycache__": continue
            if m[2] == "superset_config.py" and self.only_bridge_lines(): continue
            keep.mkdir(parents=True, exist_ok=True, mode=0o700)
            run("docker", "cp", f"{self.id}:{m[1]}", str(keep / m[2])); (keep / m[2]).chmod(0o600)
            print(f"   kept {m[1]}, which was put into the container by hand")

    def start(self):
        """Makes the container again from the files as they are now, and waits until it answers."""
        self.compose("up", "-d", "--no-build", "superset")
        self.id = self.compose("ps", "-aq", "superset")
        self.ready()

    def ready(self):
        for _ in range(100):
            try:
                if urllib.request.urlopen(f"{URL}/health", timeout=5).status == 200: return
            except OSError: pass
            time.sleep(3)
        raise RuntimeError("Superset does not answer after five minutes")

    def same(self, before):
        now = self.count()
        # Starting Superset may add things of its own; it must never lose any.
        lost = [k for k, v in before.items() if isinstance(v, int) and now[k] < v] + sorted(set(before["roles"]) - set(now["roles"]))
        if lost or now["ok"] != "ok": raise RuntimeError(f"missing after the change: {lost or now['ok']}")
        print("   still there:", ", ".join(f"{v} {k}" for k, v in now.items() if isinstance(v, int)))


def move(s):
    if "/app/superset_home" in s.mounts(): sys.exit("The database is on a volume already.")
    if s.file.exists(): sys.exit(f"{s.file} exists already. Merge it by hand: this would overwrite it.")
    before, image, vol = s.count(), run("docker", "inspect", s.id, "--format", "{{.Image}}"), s.volume()
    if run("docker", "volume", "ls", "-q", "--filter", f"name=^{vol}$"): sys.exit(f"The volume {vol} exists already. Look at what is in it first.")
    save = ME.parent / "state/superset" / f"{vol}-{time.strftime('%Y%m%d-%H%M%S')}.db"
    save.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    print("1. Stop it, so nothing changes while we copy"); old = s.id
    s.compose("stop", "superset")
    try:
        take(old, save); saved = subprocess.run([sys.executable, "-c", COUNT.replace(DB, str(save))], text=True, capture_output=True, check=True).stdout
        # Nothing is recreated unless the copy holds everything the running one did.
        if json.loads(saved) != before: raise RuntimeError(f"the saved copy differs: {saved[:300]} instead of {before}")
        print(f"2. Database saved, and its counts are the same: {save}")
        with os.fdopen(os.open(f"{save}.pythonpath.tar", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f: subprocess.run(["docker", "cp", "-a", f"{old}:/app/pythonpath", "-"], stdout=f, check=True)
        s.save_by_hand()
        run("docker", "volume", "create", "--label", f"com.docker.compose.project={vol[:-5]}", "--label", "com.docker.compose.volume=home", vol)
        copy_in(save, vol, image)
        s.file.write_text(override(False, s.project)); print("3. Start it again, with the database on a volume")
        s.start(); s.same(before)
    except Exception as e:
        print(f"It did not work: {e}\nPutting the old state back.")
        back(s, save, before); raise SystemExit(1)
    print("Done. Keep the saved copy until you are sure.")


def take(container, save):
    """The database of a stopped container, by SQLite's own backup, so that changes still waiting in a second file (-wal, -journal) come along."""
    with tempfile.TemporaryDirectory(dir=save.parent) as t:
        run("docker", "cp", f"{container}:{DB[:DB.rindex('/')]}/.", t); os.close(os.open(save, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
        a, b = sqlite3.connect(f"{t}/superset.db"), sqlite3.connect(save)
        try:
            a.backup(b); b.execute("pragma journal_mode=delete"); ok = b.execute("pragma integrity_check").fetchone()[0]
        finally: a.close(); b.close()
        if ok != "ok": raise RuntimeError(f"the saved copy is damaged: {ok}")


def copy_in(save, vol, image):
    with save.open("rb") as f:
        r = subprocess.run(["docker", "run", "--rm", "-i", "--network", "none", "-u", "root", "-v", f"{vol}:/new", "--entrypoint", "sh", image, "-c", "cat > /new/superset.db && chown -R superset /new && chmod 600 /new/superset.db"], stdin=f, capture_output=True, text=True)
    if r.returncode: raise RuntimeError(f"copying into the volume: {r.stderr[-300:]}")


def back(s, save, before):
    """Without the override file the database belongs inside the container again, so it is put there before the first start."""
    s.file.unlink(missing_ok=True)
    now = s.compose("ps", "-aq", "superset")
    if "/app/superset_home" in {m["Destination"] for m in json.loads(run("docker", "inspect", now, "--format", "{{json .Mounts}}"))}:
        s.compose("up", "--no-start", "--force-recreate", "--no-build", "superset")
        now = s.compose("ps", "-aq", "superset")
        run("docker", "cp", str(save), f"{now}:{DB}")
        # What was put in by hand goes back in too, from the copy of that folder taken before the change.
        with open(f"{save}.pythonpath.tar", "rb") as f: subprocess.run(["docker", "cp", "-a", "-", f"{now}:/app"], stdin=f, check=True, capture_output=True)
        s.compose("start", "superset"); s.id = now
        run("docker", "exec", "-u", "root", now, "sh", "-c", f"chown superset {DB}")
    else: s.compose("start", "superset")
    s.id = now


def rules():
    """Superset reads its own copy of the data, so its own rules are all that keeps people to their area. Without every one of them, nobody signs in."""
    r = subprocess.run(["node", str(ME / "rules.mjs"), URL, PASSWORD], text=True, capture_output=True)
    print(r.stdout.rstrip()[-1500:])
    if r.returncode: sys.exit(f"The access rules are not on, so Keycloak sign-in stays off. Run `./access apply --tool superset` in platform/access first. {r.stderr.strip()[-300:]}")


def no_schedules(s):
    """A scheduled report runs as its owner, so everyone on the list would get the owner's rows. They stay off."""
    r = run("docker", "exec", s.id, "python", "-c", "from superset.app import create_app; a = create_app(); print('SCHEDULES', a.config['FEATURE_FLAGS'].get('ALERT_REPORTS', a.config['DEFAULT_FEATURE_FLAGS'].get('ALERT_REPORTS')))")
    if "SCHEDULES False" not in r: raise RuntimeError("scheduled reports are switched on")


def closed():
    """Nobody gets anything without signing in: no public role with rights, no guest or embedded dashboards."""
    for path in ("/api/v1/chart/", "/api/v1/dashboard/", "/api/v1/dataset/", "/api/v1/me/"):
        try: r = urllib.request.urlopen(URL + path, timeout=20); body = r.read().decode()
        except urllib.error.HTTPError as e: continue
        if json.loads(body).get("count") or json.loads(body).get("result"): raise RuntimeError(f"{path} answers without a sign-in")


def everyone_sees(s):
    """Each role must be able to open at least one dashboard with figures. Looked at with the access owner's test accounts, as the page asks for it."""
    none = []
    for user, (fine, wrong, data) in boards.by_role(URL, s.id).items():
        print(f"   {user}: {', '.join(fine) or ('nothing with figures' if data else 'nothing, and there is no data for them in this Superset')}" + "".join(f"\n      but {w}" for w in wrong[:3]))
        if not fine and data: none.append(user)
    if none: sys.exit(f"{', '.join(none)} can't open a dashboard with figures, so Keycloak sign-in stays off.")


def dashboards(s, file):
    if "/app/superset_home" not in s.mounts(): sys.exit("Run `move` first, or they are lost with the container.")
    rules(); print("   published:", ", ".join(boards.put(boards.admin(URL, PASSWORD), file)))
    rules(); everyone_sees(s)


def on(s):
    if "/app/superset_home" not in s.mounts(): sys.exit("Run `move` first, or the dashboards are lost.")
    before = s.count()
    rules()
    need = {f"hcm_{t.lower()}_{r}" for t, r in ((p["code"], x) for p in (json.loads(f.read_text()) for f in (ME.parent / "tenants").glob("*.json")) for q in p["people"] for x in q["roles"]) if r not in ("admin", "minister")}
    if need - set(before["roles"]): sys.exit(f"Superset has no roles {sorted(need - set(before['roles']))}, so these people would be refused. Run platform/access apply first.")
    everyone_sees(s)
    was = s.file.read_text()
    s.file.write_text(override(True, s.project))
    try:
        s.compose("build", "superset"); s.start(); s.same(before)
        closed(); no_schedules(s)
        page = urllib.request.urlopen(f"{URL}/login/", timeout=20).read().decode()
        if "HCMDEMO" not in page: raise RuntimeError("the sign-in page does not offer Keycloak")
    except Exception as e:
        print(f"It did not work: {e}\nTurning it off again."); s.file.write_text(was); s.start(); s.same(before); raise SystemExit(1)
    print(f"Keycloak sign-in is on: {URL}/login/")


def backup(s):
    """SQLite's own backup: a plain copy of a running database can miss the newest changes, which wait in a second file."""
    to = ME.parent / "state/superset" / f"{s.volume()}-{time.strftime('%Y%m%d-%H%M%S')}.db"; to.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    code = f"import sqlite3,sys; a=sqlite3.connect('file:{DB}?mode=ro', uri=True, timeout=60); b=sqlite3.connect('/tmp/b.db'); a.backup(b); print(b.execute('pragma integrity_check').fetchone()[0], file=sys.stderr); b.execute('pragma journal_mode=delete'); b.close(); sys.stdout.buffer.write(open('/tmp/b.db','rb').read())"
    try:
        with os.fdopen(os.open(to, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f: r = subprocess.run(["docker", "exec", s.id, "python", "-c", code], stdout=f, stderr=subprocess.PIPE, text=True)
    finally: run("docker", "exec", s.id, "rm", "-f", "/tmp/b.db", check=False)
    if r.returncode or r.stderr.strip() != "ok": to.unlink(); raise SystemExit(f"No backup was made: {r.stderr[-300:]}")
    print(to)


def undo(s):
    """All the way back: no volume, no settings of ours, the files that were in the container before `move`. The database goes along with everything saved since."""
    tar = sorted((ME.parent / "state/superset").glob(f"{s.volume()}-*.pythonpath.tar"))
    if "/app/superset_home" not in s.mounts() or not tar: sys.exit("There is nothing to undo: `move` was not done here.")
    before = s.count(); s.compose("stop", "superset"); save = tar[-1].with_name(f"{s.volume()}-{time.strftime('%Y%m%d-%H%M%S')}.db")
    try:
        take(s.id, save); Path(f"{save}.pythonpath.tar").touch(0o600); Path(f"{save}.pythonpath.tar").write_bytes(tar[-1].read_bytes())
    except Exception: s.compose("start", "superset"); raise
    back(s, save, before); s.ready(); s.same(before)
    print(f"Back as before `move`. The volume {s.volume()} is still there, unused: before another `move`, look at it and remove it.")


def off(s):
    before = s.count(); s.file.write_text(override(False, s.project)); s.start(); s.same(before); print("Keycloak sign-in is off. The password form is back.")


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "dashboards": dashboards(Superset(sys.argv[2]), sys.argv[3]); sys.exit()
    if len(sys.argv) != 3 or sys.argv[1] not in ("move", "on", "off", "backup", "undo"): sys.exit(__doc__)
    {"move": move, "on": on, "off": off, "undo": undo, "backup": backup}[sys.argv[1]](Superset(sys.argv[2]))
