"""HTTP server: health, the rules, the day API and the supervisor screen. Standard library only."""
import json
import mimetypes
import re
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import rules as rules_mod
from . import typesets
from .clickhouse import Reader, ReadError
from .days import Days, Refused
from .hcm_auth import SESSION_HOURS, Sessions, SignInFailed
from .registry import MAIN, Campaigns
from .settings import Settings
from .store import Store

DAY = re.compile(r"^/api/days/(\d{1,3})(/[a-z/]*)?$")
RULE = re.compile(r"^[a-z_]{1,40}$")
ONE = re.compile(r"^/api/c/([a-z0-9-]{1,40})(/.*)$")  # one of the other campaigns: /api/c/<key>/days/2 ...
TYPES = "/api/rules/types"
MAX_BODY = 64 * 1024
STARTED = time.time_ns()


def _changed(store_path):
    """When any of the store files (the main campaign's and each other campaign's) was last written."""
    base = Path(store_path)
    found = [f.stat().st_mtime_ns for f in base.parent.glob(base.name + "*") if f.is_file()]
    return max(found, default=0)


def make_handler(settings: Settings, rules: dict, days: Days = None, sessions: Sessions = None, campaigns: Campaigns = None, types=None, practice=None):
    mock_dir = settings.mock_dir.resolve()
    sessions = sessions or Sessions(allowed_roles=settings.login_roles)
    main_days = days

    class Handler(BaseHTTPRequestHandler):
        def _json(self, body, status=200, cookie=None):
            data = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")  # answers hold decisions and who is signed in
            self._safe_headers()
            if cookie is not None:
                secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
                age = SESSION_HOURS * 3600 if cookie else 0
                self.send_header("Set-Cookie", f"sps_session={cookie}; HttpOnly; SameSite=Lax; Path=/; Max-Age={age}{secure}")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _safe_headers(self):
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")

        def _file(self, rel):
            target = (mock_dir / rel).resolve()
            # Serve only files inside the screen folder.
            if mock_dir not in target.parents or not target.is_file():
                return self._json({"error": "not found"}, 404)
            data = target.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(target.name)[0] or "application/octet-stream")
            self.send_header("Cache-Control", "no-cache")  # after a new version is deployed, a reload shows it
            self._safe_headers()
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            path = self.path.split("?", 1)[0]
            if path == "/health":
                return self._json({
                    "status": "ok",
                    "data_source": settings.data_source,
                    "today": days.today,
                    "days": list(days.known_days()),
                    "rules_version": rules["version"],
                    "rules": len(rules["rules"]),
                })
            if path == "/api/stamp":  # changes when anything is stored or the service starts again; holds no data
                return self._json({"started": STARTED, "changed": _changed(settings.store_path)})
            if path == "/api/rules":
                return self._json(rules)
            if path.startswith("/api/"):
                return self._api("GET", self.path)  # with its query: ?to=, ?figures=
            return self._file("index.html" if path == "/" else path.lstrip("/"))

        def do_POST(self):
            self._api("POST", self.path)

        def do_PUT(self):
            self._api("PUT", self.path)

        def do_DELETE(self):
            self._api("DELETE", self.path)

        def _body(self):
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                raise Refused("The request length is not a number.", 400) from None
            if n < 0:
                raise Refused("The request length is not a number.", 400)
            if n > MAX_BODY:
                raise Refused("Request too large.", 413)
            if not n:
                return {}
            try:
                body = json.loads(self.rfile.read(n))
            except ValueError:
                raise Refused("The request body is not valid JSON.", 400) from None
            if not isinstance(body, dict):
                raise Refused("The request body must be a JSON object.", 400)
            return body

        def _token(self):
            for part in (self.headers.get("Cookie") or "").split(";"):
                name, _, value = part.strip().partition("=")
                if name == "sps_session":
                    return value
            return ""

        def _session(self, method):
            """Who is signed in; sign in with an HCM account; sign out. The password is passed to HCM and not kept."""
            state = dict(required=settings.require_login, available=bool(settings.hcm_url), hcm_console=settings.hcm_console_url)
            if method == "GET":
                user = sessions.user(self._token())
                self.user = user
                return self._json(dict(state, signed_in=bool(user), planner_roles=list(settings.planner_roles), role=self._role(),
                                           **({"name": user["name"], "roles": user["roles"]} if user else {})))
            if method == "DELETE":
                sessions.sign_out(self._token())
                return self._json(dict(state, signed_in=False), cookie="")
            if not settings.hcm_url:
                raise Refused("Sign-in is not set up on this service.", 404)
            body = self._body()
            try:
                if "token" in body:  # the HCM Console is already signed in
                    token, user = sessions.sign_in_with_token(settings.hcm_url, settings.login_tenant, body.get("token"), body.get("user"), self.client_address[0])
                else:
                    token, user = sessions.sign_in(settings.hcm_url, settings.login_tenant, body.get("username"), body.get("password"), self.client_address[0])
            except SignInFailed as e:
                raise Refused(str(e), 401) from None
            self.user = user
            return self._json(dict(state, signed_in=True, name=user["name"], roles=user["roles"], role=self._role()), cookie=token)

        def _api(self, method, raw):
            url = urlsplit(raw)
            try:
                # A write must say it is JSON. A form on another site cannot send that, so it cannot act for a signed-in person.
                if method in ("POST", "PUT") and (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
                    raise Refused("Send the request as application/json.", 415)
                if url.path.rstrip("/") == "/api/session" and method in ("GET", "POST", "DELETE"):
                    return self._session(method)
                self.user = sessions.user(self._token())
                if settings.require_login and not self.user:
                    raise Refused("Sign in with your HCM account.", 401, sign_in=True)
                return self._json(self._route(method, url.path, parse_qs(url.query)))
            except Refused as e:
                return self._json(dict(error=str(e), **e.extra), e.status)
            except ReadError as e:
                return self._json(dict(error=str(e)), 502)

        def _may_set_types(self):
            """With ADMIN_ROLES set, only a signed-in user holding one of those HCM roles changes a campaign type's rule set."""
            if not settings.admin_roles:
                return True
            return bool(self.user) and bool(set(settings.admin_roles) & set(self.user.get("roles", [])))

        def _role(self):
            """'planner' prepares and confirms the plan; 'viewer' sees it once it is confirmed.

            With PLANNER_ROLES set, a signed-in user is a planner only with one of those HCM roles. Nobody signed in
            (possible only without REQUIRE_LOGIN) is treated as a planner, so the open demo address still works.
            """
            if not settings.planner_roles or not self.user:
                return "planner"
            return "planner" if set(settings.planner_roles) & set(self.user.get("roles", [])) else "viewer"

        def _planner(self):
            if self._role() != "planner":
                raise Refused("The district supervisor prepares the plan. You see it here once it is confirmed.", 403)
            return (self.user or {}).get("id", "")

        def _wide(self):
            """The campaigns list, another campaign, the rule sets by type and the practice campaign are not for the one who
            only sees the confirmed plan (the health facility supervisor). A system administrator still gets them."""
            if self._role() == "viewer" and not (settings.admin_roles and self._may_set_types()):
                raise Refused("This page is for the district supervisor. You see your own campaign's confirmed plan.", 403)

        def _types(self, method, rest):
            if types is None:
                raise Refused("not found", 404)
            self._wide()
            if method == "GET" and not rest:
                return dict(types.view(), can_edit=self._may_set_types(), admin_roles=list(settings.admin_roles))
            if not self._may_set_types():
                raise Refused("Only a system administrator can change the rule set of a campaign type.", 403)
            by, body, parts = (self.user or {}).get("id", ""), self._body(), rest.split("/") if rest else []
            try:
                if method == "POST" and not parts:
                    return types.add(body.get("key"), body.get("name"), by)
                if method == "PUT" and len(parts) == 1:
                    return types.save(parts[0], body, by)
                if method == "POST" and len(parts) == 2 and parts[1] == "reset":
                    return types.reset(parts[0])
                if method == "POST" and len(parts) == 2 and parts[1] == "copy":
                    return types.copy(parts[0], body.get("from"), by)
            except typesets.TypeRefused as e:
                raise Refused(str(e), 400) from None
            raise Refused("not found", 404)

        def _practice(self, method, rest):
            """The practice campaign: pick the situations before Day 1 and for a day, start the next day, start again."""
            if practice is None:
                raise Refused("The practice campaign is not switched on.", 404)
            self._wide()
            if method == "GET" and not rest:
                return dict(practice.view(), role=self._role())
            if method != "POST":
                raise Refused("not found", 404)
            self._planner()
            keys = self._body().get("situations")
            if rest == "plan":
                return practice.set_plan(keys)
            if rest == "today":
                return practice.set_today(keys)
            if rest == "next":
                return practice.next_day(keys)
            if rest == "restart":
                return practice.restart()
            raise Refused("not found", 404)

        def _route(self, method, path, query):
            days, one = main_days, ONE.match(path)
            if one:  # another campaign than the main one
                days, path = (campaigns.get(one.group(1)) if campaigns else None), "/api" + one.group(2)
                if days is None:
                    raise Refused("There is no campaign with this key.", 404)
                if days is not main_days and one.group(1) not in {a["slug"] for a in campaigns.areas()}:
                    self._wide()  # another area of the same campaign is open to everyone; another campaign is not
            elif (method, path.rstrip("/")) == ("GET", "/api/areas"):
                if campaigns is None:
                    raise Refused("not found", 404)
                return dict(campaigns=campaigns.areas())
            elif (method, path.rstrip("/")) == ("GET", "/api/campaigns"):
                if campaigns is None:
                    raise Refused("not found", 404)
                self._wide()
                return dict(campaigns=campaigns.listing(with_figures=query.get("figures", ["1"])[0] != "0"))
            elif path.rstrip("/") == "/api/practice" or path.startswith("/api/practice/"):
                return self._practice(method, path.rstrip("/")[len("/api/practice"):].lstrip("/"))
            elif path.rstrip("/") == TYPES or path.startswith(TYPES + "/"):
                return self._types(method, path.rstrip("/")[len(TYPES):].lstrip("/"))
            if days is not None and (method, path.rstrip("/")) == ("GET", "/api/campaign/summary"):
                return days.campaign()
            if days is not None and (method, path.rstrip("/")) == ("GET", "/api/plan"):
                return days.plan()
            if days is not None and path.rstrip("/") == "/api/campaign/clock":
                if method == "GET":
                    clock = days.clock()
                    return dict(clock, can_move=clock["can_move"] and self._role() == "planner")
                if method == "POST":
                    self._planner()
                    return days.move_today(self._body().get("day"))
                raise Refused("not found", 404)
            if days is not None and path.rstrip("/") == "/api/campaign/extension":
                if method == "POST":
                    body = self._body()
                    return days.extend(body.get("days"), body.get("reason", ""), by=self._planner())
                if method == "DELETE":
                    self._planner()
                    return days.undo_extension()
                raise Refused("not found", 404)
            if days is not None and path.rstrip("/").startswith("/api/rules/config"):
                rest = path.rstrip("/")[len("/api/rules/config"):].lstrip("/")
                if (method, rest) == ("GET", ""):
                    return dict(days.rules_config(), can_edit=self._role() == "planner")
                self._planner()  # the health facility supervisor reads the rules and does not change them
                if (method, rest) == ("POST", "reset"):
                    return days.reset_rules(self._body().get("rule"))
                if method == "PUT" and RULE.match(rest):
                    return days.set_rule(rest, self._body(), by=(self.user or {}).get("id", ""))
                raise Refused("not found", 404)
            m = DAY.match(path)
            if not m or days is None:
                raise Refused("not found", 404)
            day, rest = int(m.group(1)), (m.group(2) or "").rstrip("/")
            body = self._body() if method in ("POST", "PUT") else {}
            viewer = self._role() == "viewer"
            if day == 0:  # the preparation, as the plan for Day 1
                if (method, rest) == ("GET", ""):
                    return days.day0(published=viewer)
                if (method, rest) == ("POST", "/plan/confirm"):
                    self._planner()
                    return days.confirm_day0(by=(self.user or {}).get("id", ""))
                raise Refused("not found", 404)
            if (method, rest) == ("GET", ""):
                return days.view(day, published=viewer)
            if (method, rest) == ("GET", "/notices"):
                return days.notices(day, (query.get("to") or [""])[0])
            if (method, rest) == ("POST", "/notices/seen"):
                return days.notices_seen(day, body.get("to") or "facility")
            if method != "GET" and rest in ("/reset", "/runs", "/decisions", "/own", "/plan", "/plan/confirm", "/check"):
                self._planner()
            if (method, rest) == ("GET", "/live"):
                return days.live(day)
            if (method, rest) == ("GET", "/summary"):
                return days.summary(day, published=viewer)
            if (method, rest) == ("POST", "/reset"):
                return days.reset(day)
            if (method, rest) == ("POST", "/check"):
                return days.check(day, body.get("hour"))
            if (method, rest) == ("GET", "/alerts"):
                return days.alerts(day)
            if (method, rest) == ("POST", "/alerts/seen"):
                return days.alerts_seen(day)
            if (method, rest) == ("POST", "/runs"):
                return days.run(day, include_late=body.get("include_late") is True)
            if (method, rest) == ("POST", "/decisions"):
                return days.decide(day, body.get("key"), body.get("action"), body.get("note", ""), body.get("confirmed") is True, by=(self.user or {}).get("id", ""))
            if (method, rest) == ("DELETE", "/decisions"):
                return days.undo(day, (query.get("key") or [""])[0])
            if (method, rest) == ("POST", "/own"):
                return days.add_own(day, body.get("what"), body.get("team"), body.get("children", 0), body.get("up"), by=(self.user or {}).get("id", ""))
            if (method, rest) == ("DELETE", "/own"):
                return days.remove_own(day, (query.get("key") or [""])[0])
            if (method, rest) == ("PUT", "/plan"):
                return days.set_plan(day, body)
            if (method, rest) == ("POST", "/plan/validate"):
                return days.validate(day, body or None)
            if (method, rest) == ("POST", "/plan/confirm"):
                return days.confirm(day, by=(self.user or {}).get("id", ""))
            raise Refused("not found", 404)

        def log_message(self, fmt, *args):  # keep request logs short; never log headers
            print("%s %s" % (self.address_string(), fmt % args))

    return Handler


def build(settings: Settings) -> ThreadingHTTPServer:
    rules = rules_mod.load(settings.rules_path)
    shared = Store(settings.store_path)  # the main campaign's days, and the rule sets by campaign type for all campaigns
    campaigns = Campaigns()
    types = typesets.TypeSets(shared, rules, campaigns.of_types)

    def store_for(slug):
        return Store(f"{settings.store_path}.{slug}")

    if settings.data_source == "postgres":
        from . import campaign as campaign_mod
        from . import live, pg, read
        run = pg.runner(settings)

        def from_file(path, store, main):
            c = campaign_mod.load(path)
            # Which campaign day counts as today: the campaign's own dates against the calendar (India time), read on every request.
            # A demonstration on a finished campaign names the day: TODAY for the main campaign, "today" in the file of another one.
            # What a team can do in a day (assumed): the main campaign keeps its figure; another one gets it from its file or its largest daily plan.
            most = max(-(-t["target"] // len(c["days"])) for t in c["teams"])
            layer = read.ReadLayer(c, run) if main else read.ReadLayer(c, run, capacity=c.get("capacity") or max(460, round(settings.capacity_factor * most)))
            fixed = settings.today if main else c.get("today") or settings.today

            def today():
                return min(fixed or campaign_mod.day_on(c, datetime.now(read.IST).date()), len(layer.dates))

            d = Days(store, rules, facts_for=layer.day_facts, today=today, known_days=layer.days,
                     live_for=lambda day: live.postgres_live(layer, day), allow_reset=settings.demo_reset,
                     campaign=dict(key=c["campaign_id"], name=c.get("campaign_name", c["campaign_id"]),
                                   type=(settings.campaign_type if main else "") or c.get("project_type", "")),
                     hour_facts_for=lambda day, hour: layer.day_facts(day, as_of_hour=hour), types=types)
            held = {}

            def plan_info():
                """Teams, people and the stock issued to each team before Day 1. Read once: it does not change."""
                if not held:
                    try:
                        rows = run(f"SELECT referenceid, sum(quantity) FROM {c['tenant']}.stock "  # noqa: S608 - the schema name is checked when the file is loaded
                                   "WHERE referenceid = ANY(:ids) AND dateofentry < :cut GROUP BY 1",
                                   dict(ids=sorted(layer.by_project), cut=read._ms(layer.dates[min(layer.dates)])))
                        stock = {str(r[0]): int(r[1] or 0) for r in rows}
                    except Exception:  # noqa: BLE001 - the plan is still shown, with stock marked as not read
                        stock = None
                    held.update(name=c.get("campaign_name", c["campaign_id"]), source="postgres", capacity=layer.capacity, days=c["days"], teams=[
                        dict(id=t["id"], name=t["name"], target=t["target"], people=t.get("staff", 0),
                             stock_before=None if stock is None else stock.get(t["project_id"], 0)) for t in c["teams"]])
                return held

            d.plan_for = plan_info
            info = dict(state=c.get("state_name", c["tenant"]), area=c["supervisor"].get("boundary_code", ""), teams=len(c["teams"]),
                        first_day=c["days"][0]["date"], last_day=c["days"][-1]["date"], checked=bool(main or c.get("hand_checked")))
            return d, info

        days, info = from_file(settings.campaign_path, shared, True)
        campaigns.add(MAIN, days, **info)
        for path in sorted(settings.campaigns_dir.glob("*.json")) if settings.campaigns_dir.is_dir() else []:
            d, info = from_file(path, store_for(path.stem), False)
            campaigns.add(path.stem, d, **info)
    elif settings.data_source == "clickhouse":
        reader = Reader(settings)
        days = Days(shared, rules, facts_for=reader.day_facts, today=reader.today, known_days=reader.days,
                    live_for=None, allow_reset=settings.demo_reset, plan_for=None,
                    campaign=dict(key=settings.campaign_number, name=settings.campaign_number, type=settings.campaign_type), hour_facts_for=None, types=types)
        campaigns.add(MAIN, days, state=settings.tenant, area=settings.supervisor_node, teams=None, first_day=None, last_day=None, checked=False)
    else:
        days = Days(shared, rules, campaign=dict(key="sample-smc", name="Sample campaign", type=settings.campaign_type or "SMC"), types=types)
        campaigns.add(MAIN, days, state="Sample", area="Sample ward", teams=6, first_day=None, last_day=None, checked=True)
        # A second made-up campaign of another type, so the rule sets by type can be seen without a database.
        nets = Days(store_for("sample-bednet"), rules, campaign=dict(key="sample-bednet", name="Sample bed net campaign", type="BEDNET"), types=types)
        campaigns.add("sample-bednet", nets, state="Sample", area="Sample ward", teams=6, first_day=None, last_day=None, checked=True)
    practice = None
    if settings.practice:
        from .practice import Practice
        practice = Practice()
        pd = Days(store_for("practice"), rules, facts_for=practice.day_facts, today=1, known_days=practice.days, live_for=practice.live, allow_reset=True,
                  campaign=dict(key="practice", name="Practice campaign", type="SMC"), hour_facts_for=practice.hour_facts, types=types, plan_for=practice.plan_info)
        practice.attach(pd)
        campaigns.add("practice", pd, state="Practice", area="Made-up data", teams=6, first_day=None, last_day=None, checked=False, practice=True)
    if settings.hourly_check and days.hour_facts_for is not None:
        from . import hourly
        hourly.start(days)
    return ThreadingHTTPServer((settings.host, settings.port), make_handler(settings, rules, days, campaigns=campaigns, types=types, practice=practice))
