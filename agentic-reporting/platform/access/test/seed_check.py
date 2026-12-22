"""Compares policy.yaml with visibility.json, and checks a second YAML reader (Python, YAML 1.1) sees the same policy."""
import json, sys, yaml, jsonschema
p = yaml.safe_load(open('policy.yaml')); jsonschema.Draft7Validator(json.load(open('policy.schema.json'))).validate(p)
v = json.load(open('../../app/packs/campaign/visibility.json'))
for kind, sec in (('measures', 'measures'), ('dimensions', 'splits')):
    seen = {}
    for g in p[sec].values():
        for k in g['keys']:
            assert k not in seen, f'{k} is in two groups'
            seen[k] = g['partners']
    print(kind, '| not in the policy:', sorted(set(v[kind]) - set(seen)), '| only in the policy:', sorted(set(seen) - set(v[kind])))
    print('  partners differ:', [(k, v[kind][k], seen[k]) for k in v[kind] if k in seen and v[kind][k] != (seen[k] != 'never')])
print('policy is valid')
