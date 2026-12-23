"""Put the schema and rule records into a local MDMS (MDMS_URL). Safe to run again: it only writes what changed.
python mdms/load_rules.py            loads every mdms/rules/*.json"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
from engine import ruleset  # noqa: E402
from engine.mdms import CODE, Mdms  # noqa: E402

files = [Path(a) for a in sys.argv[1:]] or sorted((HERE / "rules").glob("*.json"))
records, schema = [ruleset.check(json.loads(f.read_text())) for f in files], json.loads((HERE / f"{CODE}.schema.json").read_text())
mdms = Mdms(tenant=schema["tenantId"])
old = mdms.schema()
if not old:
    mdms.write("/schema/v1/_create", SchemaDefinition=schema)
    import time
    for _ in range(40):
        if mdms.schema():
            break
        time.sleep(0.5)
    print("schema", CODE, "created" if mdms.schema() else "NOT visible after 20 seconds")
elif old["definition"] != schema["definition"]:
    sys.exit("The schema in MDMS is different from the file, and MDMS has no call to change a schema. Agree on it first.")
for f, r in zip(files, records, strict=True):
    print(f.name, "version", r["version"], "-", mdms.save(r))
