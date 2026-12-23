"""Read the planning data for one small area from the hackathon database (read-only).

What is real and what is added:
  real   programmes, their boundary hierarchies and delivery rules; households, members and dates of birth;
         staff, their roles and the programme each is assigned to; pick-up points; stock received
  added  a programme marked "added" in sandbox_area.json (no delivery history exists for it);
         worker transport, range, cold chain and daily limits; pick-up point locations, which the data
         does not hold and are estimated as the centre of the households each one serves

Rows are kept in memory only. Nothing read here is written to disk.
"""
import json
import re
from collections import defaultdict
from datetime import date
from pathlib import Path

from . import grid
from .domain import Facility, Household, Member, Programme, State, Worker

AREA_FILE = Path(__file__).resolve().parents[1] / "sandbox_area.json"


def _age_months(born, today: date):
    if born is None:
        return None
    months = (today.year - born.year) * 12 + today.month - born.month - (1 if today.day < born.day else 0)
    return months if months >= 0 else None


def _rules(project_type: dict) -> list:
    """HCM dose criteria of the first delivery of the first cycle, flattened to one product per rule."""
    try:
        criteria = project_type["cycles"][0]["deliveries"][0]["doseCriteria"]
    except (KeyError, IndexError, TypeError):
        return []
    out = []
    for c in criteria:
        variants = c.get("ProductVariants") or [{}]
        out.append({"condition": c.get("condition", ""), "product": variants[0].get("name"),
                    "productVariantId": variants[0].get("productVariantId"), "quantity": variants[0].get("quantity", 1)})
    return out


def fetch(database_url: str, cfg: dict) -> dict:
    """Run the read-only queries and return plain rows."""
    import psycopg  # imported here so the sample data source needs no database driver
    from psycopg import sql

    schema = cfg["schema"]
    if not re.fullmatch(r"[a-z_][a-z0-9_]*", schema):
        raise ValueError("schema in sandbox_area.json must be a plain lower-case name")

    def q(text: str):
        """The query with the schema name put in as a quoted identifier."""
        return sql.SQL(text).format(s=sql.Identifier(schema))

    real = [p for p in cfg["programmes"] if not p.get("added")]
    localities = sorted({code for p in real for code in p["localities"]})
    staff_boundaries = sorted({code for p in real for code in p["staffBoundaries"]})
    types = sorted({p["projectType"] for p in real})
    rows = {}
    with psycopg.connect(database_url, options="-c default_transaction_read_only=on", connect_timeout=20) as conn:
        cur = conn.cursor()
        cur.execute(q("""select h.clientreferenceid, h.numberofmembers, a.latitude, a.longitude, a.localitycode
                        from {s}.address a join {s}.household h on h.addressid = a.id
                        where a.localitycode = any(%s) and not h.isdeleted
                          and a.latitude is not null and a.latitude <> 0"""), (localities,))
        rows["households"] = cur.fetchall()
        cur.execute(q("""select p.id, p.projecttype, pa.boundary, p.additionaldetails->'projectType',
                               p.additionaldetails->>'hierarchyType'
                        from {s}.project_address pa join {s}.project p on p.id = pa.projectid
                        where pa.boundary = any(%s) and p.projecttype = any(%s) and not p.isdeleted"""),
                    (staff_boundaries, types))
        rows["projects"] = cur.fetchall()
        project_ids = [r[0] for r in rows["projects"]]
        cur.execute(q("""select ps.projectid, ps.staffid, array_remove(array_agg(distinct sk.type), null)
                        from {s}.project_staff ps
                        left join {s}.individual i on i.useruuid = ps.staffid
                        left join {s}.individual_skill sk on sk.individualid = i.id and not sk.isdeleted
                        where ps.projectid = any(%s) and not ps.isdeleted group by 1, 2"""), (project_ids,))
        rows["staff"] = cur.fetchall()
        cur.execute(q("""select pf.projectid, f.id, f.usage from {s}.project_facility pf
                        join {s}.facility f on f.id = pf.facilityid
                        where pf.projectid = any(%s) and not pf.isdeleted"""), (project_ids,))
        rows["facilities"] = cur.fetchall()
        facility_ids = sorted({r[1] for r in rows["facilities"]})
        cur.execute(q("""select s.receiverid, s.productvariantid, pv.sku, s.transactiontype, sum(s.quantity)
                        from {s}.stock s left join {s}.product_variant pv on pv.id = s.productvariantid
                        where s.receiverid = any(%s) and not s.isdeleted group by 1, 2, 3, 4"""), (facility_ids,))
        rows["stock"] = cur.fetchall()

        def members(household_refs):
            cur.execute(q("""select hm.householdclientreferenceid, i.clientreferenceid, i.dateofbirth, i.gender
                            from {s}.household_member hm
                            join {s}.individual i on i.clientreferenceid = hm.individualclientreferenceid
                            where hm.householdclientreferenceid = any(%s) and not hm.isdeleted and not i.isdeleted"""),
                        (household_refs,))
            return cur.fetchall()

        rows["members"] = members(select_households(cfg, rows["households"]))
    return rows


def _primary(cfg: dict) -> dict:
    return next(p for p in cfg["programmes"] if p.get("primary"))


def select_households(cfg: dict, household_rows: list) -> list:
    """The households the plan is built on: the primary programme's records in the chosen cells."""
    cells, wanted = set(cfg["cells"]), set(_primary(cfg)["localities"])
    refs = sorted(r[0] for r in household_rows if r[4] in wanted and grid.cell(r[2], r[3]) in cells)
    return refs[: cfg["maxHouseholds"]]


def assemble(cfg: dict, rows: dict, today: date) -> State:
    """Turn the rows into the service's records. Pure: no database access."""
    state = State(source_note=f"Hackathon sandbox, schema {cfg['schema']}, {len(cfg['cells'])} cell(s). "
                              "Anonymised copy of real campaign data; held in memory only.")
    cells_by_locality, points_by_locality = defaultdict(set), defaultdict(list)
    for _ref, _size, lat, lon, locality in rows["households"]:
        cells_by_locality[locality].add(grid.cell(lat, lon))
        points_by_locality[locality].append((lat, lon))

    projects = defaultdict(list)                      # project type -> [(id, boundary, projectType json, hierarchy)]
    for pid, ptype, boundary, pt, hierarchy in rows["projects"]:
        projects[ptype].append((pid, boundary, pt if isinstance(pt, dict) else json.loads(pt or "{}"), hierarchy))
    programme_of_project = {}
    for p in cfg["programmes"]:
        if p.get("added"):
            continue
        own = projects.get(p["projectType"], [])
        with_rules = next((x for x in own if _rules(x[2])), None)
        for x in own:
            programme_of_project[x[0]] = p["id"]
        state.programmes[p["id"]] = Programme(
            id=p["id"], name=p["name"], intervention=p["projectType"],
            hierarchy_type=(with_rules or [None] * 4)[3] or "", needs_cold_chain=p["needsColdChain"],
            beneficiary_type=((with_rules or [None, None, {}])[2].get("beneficiaryType") or "INDIVIDUAL"),
            rules=_rules(with_rules[2]) if with_rules else [], carry_units=p["carryUnits"],
            boundaries={code: set(cells_by_locality[code]) for code in p["localities"]},
            hcm_project_id=p.get("hcmProjectId"),
            hcm_boundary_code=(cfg.get("hcm") or {}).get("boundaryCode"), hcm_variants=p.get("hcmProductVariants") or {})
    for p in cfg["programmes"]:
        if p.get("added"):
            like = state.programmes[p["sameAreaAs"]]
            state.programmes[p["id"]] = Programme(
                id=p["id"], name=p["name"], intervention=p["projectType"], hierarchy_type=p["hierarchyType"],
                beneficiary_type=p["beneficiaryType"], rules=p["rules"], needs_cold_chain=p["needsColdChain"],
                carry_units=p["carryUnits"], boundaries={c: set(cells) for c, cells in like.boundaries.items()},
                hcm_project_id=p.get("hcmProjectId"),
            hcm_boundary_code=(cfg.get("hcm") or {}).get("boundaryCode"), hcm_variants=p.get("hcmProductVariants") or {})

    # households: the primary programme's records are planned; other programmes' records in the same
    # cells are kept only as possible duplicates
    primary = _primary(cfg)
    planned = set(select_households(cfg, rows["households"]))
    locality_programme = {code: p["id"] for p in cfg["programmes"] if not p.get("added") for code in p["localities"]}
    members = defaultdict(list)
    for household_ref, individual_ref, born, gender in rows["members"]:
        members[household_ref].append(Member(individual_ref, _age_months(born, today), gender))
    for ref, size, lat, lon, locality in rows["households"]:
        cell = grid.cell(lat, lon)
        is_planned = ref in planned
        if not is_planned and (locality in primary["localities"] or cell not in cfg["cells"]):
            continue
        state.households[ref] = Household(
            id=ref, lat=lat, lon=lon, member_count=max(size or 0, len(members[ref])), members=members[ref],
            cell=cell, match_cell=grid.cell(lat, lon, grid.MATCH_RES),
            source_programme=locality_programme.get(locality), planned=is_planned)

    # pick-up points, located at the centre of the households they serve
    stock = defaultdict(lambda: defaultdict(dict))
    names = {}
    for p in state.programmes.values():
        for r in p.rules:
            if r.get("productVariantId"):
                names[r["productVariantId"]] = r["product"]
    for facility_id, variant_id, sku, kind, total in rows["stock"]:
        stock[facility_id][names.get(variant_id) or sku or variant_id][kind] = float(total or 0)
    boundary_of_project = {pid: boundary for own in projects.values() for pid, boundary, _, _ in own}
    home = {}                                          # programme id -> a facility of that programme
    for project_id, facility_id, usage in rows["facilities"]:
        boundary = boundary_of_project[project_id]
        points = [pt for code, pts in points_by_locality.items() if code.startswith(boundary) for pt in pts]
        if not points or facility_id in state.facilities:
            continue
        lat, lon = sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points)
        available = {product: round(max(kinds.values()) * cfg.get("stockScale", 1.0))
                     for product, kinds in stock[facility_id].items()}
        state.facilities[facility_id] = Facility(id=facility_id, name=f"{usage} {facility_id[-4:]}", kind=usage,
                                                 lat=lat, lon=lon, stock=available, location_estimated=True)
        home.setdefault(programme_of_project[project_id], facility_id)
    for p in cfg["programmes"]:
        if p.get("added") and p.get("stock") and home.get(p["sameAreaAs"]):
            state.facilities[home[p["sameAreaAs"]]].stock.update(p["stock"])

    # workers: roles and programme from HCM, the rest from the capability table
    by_role = cfg["capabilities"]["byRole"]
    staff = defaultdict(lambda: {"roles": set(), "programmes": set()})
    for project_id, staff_id, roles in rows["staff"]:
        staff[staff_id]["roles"] |= set(roles or [])
        staff[staff_id]["programmes"].add(programme_of_project[project_id])
    chosen = defaultdict(int)
    def multi_skilled_first(s):
        return (not any("alsoQualifiedFor" in by_role.get(r, {}) for r in staff[s]["roles"]), s)

    for staff_id in sorted(staff, key=multi_skilled_first):
        role = next((r for r in by_role if r in staff[staff_id]["roles"]), None)
        if role is None:
            continue                                   # supervisors, warehouse managers and others do not deliver
        cap, programmes = by_role[role], sorted(staff[staff_id]["programmes"])
        extra = "alsoQualifiedFor" in cap
        if not extra and all(chosen[p] >= cfg["workersPerProgramme"] for p in programmes):
            continue
        for p in programmes:
            chosen[p] += 1
        interventions = [state.programmes[p].intervention for p in programmes]
        interventions += [state.programmes[x].intervention for x in cap.get("alsoQualifiedFor", []) if x in state.programmes]
        state.workers[staff_id] = Worker(
            id=staff_id, role=role, interventions=interventions, transport=cap["transport"], range_km=cap["rangeKm"],
            cold_chain=cap["coldChain"], carry_capacity=cap["carryCapacity"], max_visits_per_day=cap["maxVisitsPerDay"])
    return state


def load_sandbox(settings) -> State:
    if not settings.database_url:
        raise RuntimeError("DATA_SOURCE=sandbox needs DATABASE_URL")
    cfg = json.loads(AREA_FILE.read_text())
    return assemble(cfg, fetch(settings.database_url, cfg), date.today())
