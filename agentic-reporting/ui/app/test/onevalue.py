"""The files' own rule on parts and measures given on stdin, for onevalue.test.mjs: {sections, measures, partner, some} -> [[title, measure, measures…]]."""
import json, sys
sys.path.insert(0, sys.argv[1])
from exporter import onevalue, policy
from exporter.lens import Refused
out = []
for x in json.load(sys.stdin):
    w = type("W", (), {"measures": {k: {} for k in x["measures"]}, "label": lambda self, k: "label of " + k})()
    def ask(_m):
        if x["some"] is None: raise Refused("no")
        return x["some"]
    out.append([[s.get("title"), s.get("note") or "", s.get("query")] for s in onevalue.sections(x["sections"], {}, w, policy.config(), x["partner"], ask)])
print(json.dumps(out))
