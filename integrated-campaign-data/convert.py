#!/usr/bin/env python3
"""Merge existing HCM campaigns into the `interventions` lists the field app
reads from project.additionalDetails.interventions. Every boundary has its own
project, so boundaries with the same campaigns share one list:

  <out>/<codes>.json      a list, ready to add to additionalDetails
  <out>/boundaries.json   which list each boundary uses, and its project id in
                          the first campaign (null when it has none)

Read-only. Needs psql. The connection comes from the usual PG* variables, so
no credential is stored here:

  export PGHOST=... PGDATABASE=... PGUSER=... PGPASSWORD=...
  ./convert.py --schema kb --out lists CMP-... CMP-...
"""
import argparse, json, os, re, subprocess, sys

NAMES = {"POLIO": "Polio", "Bednet": "Bed nets", "MR-DN": "SMC (malaria)"}


def query(sql):
    env = dict(os.environ, PGCONNECT_TIMEOUT="15",
               PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=30000")
    out = subprocess.run(["psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-c", sql],
                         env=env, capture_output=True, text=True)
    if out.returncode:
        sys.exit(out.stderr.strip())
    return [json.loads(line) for line in out.stdout.splitlines() if line]


def convert_condition(text):
    """'3<=ageandage<=11' -> '3<=age and age<=11'. The app reads the unspaced
    form as one unknown variable, so nobody would ever be eligible."""
    return re.sub(r"(?<=[A-Za-z0-9])(and|or)(?=(?:age|ageInMonths|memberCount|gender|\d)\b|(?:age|memberCount|gender)[<>=!])",
                  r" \1 ", text).strip()


def products(criterion):
    return [{"productVariantId": p["productVariantId"], "name": p.get("name") or p["productVariantId"],
             "quantity": int(p.get("quantity") or 1)} for p in criterion["ProductVariants"]]


def convert_criteria(criterion, rule, warn):
    condition = criterion.get("condition") or ""
    cap = re.search(r"maxCount\s*<=\s*(\d+)", condition)
    if not cap:
        return [{"condition": convert_condition(condition), "ProductVariants": products(criterion)}]
    # Household share with a maximum: min(ceil(members / per), cap).
    text = " ".join(rule.get("taskProcedure") or [])
    per = re.search(r"per (\d+) household members", text)
    if not per:
        sys.exit(f"{rule['code']}: no 'per N household members' in taskProcedure")
    per, cap = int(per.group(1)), int(cap.group(1))
    warn(f"condition '{condition}' converted to 1 per {per} members (from taskProcedure), at most {cap}")
    base = products(criterion)
    capped = [dict(p, quantity=p["quantity"] * cap) for p in base]
    return [{"condition": f"memberCount>{per * (cap - 1)}", "ProductVariants": capped},
            {"condition": "memberCount>=1", "perMembers": per, "ProductVariants": base}]


def convert(campaign, mdms):
    kind, number = campaign["projecttype"], campaign["campaignnumber"]
    notes = []
    warn = lambda message: notes.append(f"{number} {kind}: {message}")
    rule = campaign["rules"][0]
    source = rule
    if not any(d.get("doseCriteria") for c in rule.get("cycles") or [] for d in c.get("deliveries") or []):
        source = mdms.get(kind) or sys.exit(f"{number}: no delivery rule in the campaign or MDMS")
        warn("campaign has no delivery rule; used the MDMS project type, with the campaign's own dates")
    cycles = source["cycles"]
    first = cycles[0]["deliveries"][0]
    if any(c["deliveries"][0]["doseCriteria"] != first["doseCriteria"] for c in cycles):
        warn("cycles have different rules; only the first cycle's rule is kept")
    most = max(len(c["deliveries"]) for c in cycles)
    if most > 1:
        warn(f"{most} doses per cycle; the app delivers an intervention once, so only dose 1 is kept")
    if source is rule:
        start, end = min(c["startDate"] for c in cycles), max(c["endDate"] for c in cycles)
        if len(cycles) > 1:
            warn(f"{len(cycles)} cycles; the app delivers an intervention once, so they become one window")
    else:
        start, end = campaign["startdate"], campaign["enddate"]
    intervention = {
        "code": kind, "name": NAMES.get(kind, kind), "beneficiaryType": source["beneficiaryType"],
        "startDate": start, "endDate": end,
        "doseCriteria": [x for c in first["doseCriteria"] for x in convert_criteria(c, source, warn)],
    }
    # A setting covers everything below it, so only the lowest selected
    # boundaries are needed; their parents are listed just for the tree.
    chosen = campaign["boundaries"]
    parents = {b.get("parent") for b in chosen}
    return intervention, [b["code"] for b in chosen if b["code"] not in parents], notes


def main():
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("--schema", required=True)
    args.add_argument("--out", required=True)
    args.add_argument("campaigns", nargs="+")
    a = args.parse_args()
    if not re.fullmatch(r"[a-z_]+", a.schema) or not all(re.fullmatch(r"[A-Z0-9-]+", c) for c in a.campaigns):
        sys.exit("bad schema or campaign number")
    wanted = ",".join(f"'{c}'" for c in a.campaigns)
    rows = {r["campaignnumber"]: r for r in query(
        f"select json_build_object('campaignnumber',campaignnumber,'projecttype',projecttype,"
        f"'startdate',startdate,'enddate',enddate,'rules',campaigndetails->'deliveryRules',"
        f"'boundaries',campaigndetails->'boundaries') from {a.schema}.eg_cm_campaign_details "
        f"where campaignnumber in ({wanted}) and isactive")}
    missing = [c for c in a.campaigns if c not in rows]
    if missing:
        sys.exit(f"not found: {missing}")
    mdms = {r["code"]: r for r in query(
        f"select data from {a.schema}.eg_mdms_data where schemacode='HCM-PROJECT-TYPES.projectTypes' and isactive")}

    lists, places, notes = [], {}, []
    for number in a.campaigns:
        intervention, codes, extra = convert(rows[number], mdms)
        if any(i["code"] == intervention["code"] for i in lists):
            sys.exit(f"{number}: a second {intervention['code']} campaign; codes must be unique")
        lists.append(intervention)
        notes += extra
        for code in codes:
            places.setdefault(code, []).append(intervention["code"])
    projects = {r["b"]: r["id"] for r in query(
        f"select json_build_object('b',a.boundary,'id',p.id) from {a.schema}.project p "
        f"join {a.schema}.project_address a on a.projectid=p.id "
        f"where p.referenceid='{a.campaigns[0]}' and not coalesce(p.isdeleted,false)")}
    os.makedirs(a.out, exist_ok=True)

    def write(name, value):
        with open(os.path.join(a.out, name), "w") as f:
            json.dump(value, f, indent=2)
            f.write("\n")

    for combo in sorted({tuple(c) for c in places.values()}):
        write("+".join(combo) + ".json", [i for i in lists if i["code"] in combo])
        print(f"{'+'.join(combo)}.json: {sum(tuple(c) == combo for c in places.values())} boundaries")
    write("boundaries.json", {code: {"list": "+".join(c) + ".json", "projectId": projects.get(code)}
                              for code, c in sorted(places.items())})
    for note in notes:
        print("note:", note)


main()
