"""Check hcm_report_templates.json: schema, references and generic base templates.

Usage: python3 check_report_templates.py [templates.json] [--codes]
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
FORBIDDEN_KEYS = {"sourceFile", "sourceHeader", "formula"}
SPECIFIC_WORDS = set(
    "smc itn azm bednet bednets spaq voucher vouchers province district lga ward state county commune "
    "chiefdom phu village municipality colline locality region".split()
)


def walk(node, path=""):
    if isinstance(node, dict):
        for key, value in node.items():
            yield path, key, value
            yield from walk(value, f"{path}/{key}")
    elif isinstance(node, list):
        for index, value in enumerate(node):
            yield from walk(value, f"{path}/{index}")


def strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for key, value in node.items():
            yield key
            yield from strings(value)
    elif isinstance(node, list):
        for value in node:
            yield from strings(value)


def key_of(entry):
    return entry if isinstance(entry, str) else entry["key"]


def operands(of):
    for item in of:
        if isinstance(item, str):
            yield item
        elif isinstance(item, list):
            yield from item


def check(doc):
    errors, warnings = [], []
    value_sets, filters, columns, datasets = doc["valueSets"], doc["filters"], doc["columns"], doc["datasets"]
    templates = doc["templates"]

    for path, key, _ in walk(doc):
        if key in FORBIDDEN_KEYS:
            errors.append(f"{path}: '{key}' is not allowed")

    for kind, library in (("filter", filters), ("column", columns)):
        for key, item in library.items():
            if "valueSet" in item and item["valueSet"] not in value_sets:
                errors.append(f"{kind} {key}: unknown valueSet {item['valueSet']}")

    for key, column in columns.items():
        personal = column.get("personalData")
        if isinstance(personal, dict) and personal["when"] not in columns:
            errors.append(f"column {key}: personalData depends on unknown column {personal['when']}")

    for name, dataset in datasets.items():
        join = dataset.get("join")
        if join and dataset["tenantColumn"].split(".")[-1] not in join["on"]:
            errors.append(f"dataset {name}: join does not include the tenant column")
        for key in list(dataset["columns"]) + list(dataset["boundaryColumns"]):
            if key not in columns:
                errors.append(f"dataset {name}: unknown column {key}")

    codes = [t["code"] for t in templates]
    for code in {c for c in codes if codes.count(c) > 1}:
        errors.append(f"template {code}: duplicate code")
    bases = {t["code"]: t for t in templates if t["kind"] == "base"}

    for template in templates:
        code = template["code"]
        if template["kind"] == "preset":
            if template.get("extends") not in bases:
                errors.append(f"template {code}: extends unknown base {template.get('extends')}")
                continue
            template = {**bases[template["extends"]], **template}
        else:
            words = {w for s in strings(template) for w in re.split(r"[^a-z0-9]+", s.lower())}
            for word in sorted(words & SPECIFIC_WORDS):
                errors.append(f"base {code}: campaign- or area-specific word '{word}'")

        dataset = datasets.get(template["dataset"])
        if dataset is None:
            errors.append(f"template {code}: unknown dataset {template['dataset']}")
            continue
        available = dataset["source"] is not None or "builder" in dataset
        if template["enabled"] and not available:
            errors.append(f"template {code}: enabled but dataset {template['dataset']} has no source")

        filter_keys = {key_of(f) for f in template["filters"]}
        for key in sorted(filter_keys - set(filters)):
            errors.append(f"template {code}: unknown filter {key}")
        for key in sorted(set(template.get("params", {})) - filter_keys):
            errors.append(f"template {code}: param {key} is not one of its filters")

        all_columns = set()
        for sheet in template["sheets"]:
            where = f"template {code} sheet {sheet['key']}"
            sheet_columns = [key_of(c) for c in sheet["columns"]]
            all_columns.update(sheet_columns)
            measures = {m["key"] for m in sheet.get("measures", [])}
            for key in sheet_columns:
                if key not in columns:
                    errors.append(f"{where}: unknown column {key}")
                elif key in measures or key in dataset["boundaryColumns"]:
                    continue
                elif key not in dataset["columns"]:
                    errors.append(f"{where}: column {key} is not in dataset {template['dataset']}")
                elif dataset["columns"][key] is None and template["enabled"]:
                    warnings.append(f"{where}: column {key} has no source in dataset {template['dataset']}")
            for key in sheet.get("groupBy", []) + [s["key"] for s in sheet.get("sort", [])] + sorted(measures):
                if key not in sheet_columns:
                    errors.append(f"{where}: {key} is used but is not a column of the sheet")
            for measure in sheet.get("measures", []):
                for key in operands(measure["of"]):
                    if key not in sheet_columns:
                        errors.append(f"{where}: measure {measure['key']} uses {key}, not a column of the sheet")
            split = sheet.get("splitBy")
            if split and split not in sheet_columns and split not in filter_keys:
                errors.append(f"{where}: splitBy {split} is neither a column nor a filter")
            for key in sorted(set(sheet.get("params", {})) - filter_keys):
                errors.append(f"{where}: param {key} is not one of the template's filters")
            if sheet["layout"] == "pivot" and "pivotBy" not in sheet:
                errors.append(f"{where}: pivot layout needs pivotBy")
        for rule in template.get("alerts", []) + template.get("insights", []):
            if rule["measure"] not in all_columns:
                errors.append(f"template {code}: rule on {rule['measure']}, not a column of the template")

    return errors, warnings


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    path = Path(args[0]) if args else HERE / "hcm_report_templates.json"
    doc = json.loads(path.read_text())

    errors = []
    try:
        import jsonschema

        schema = json.loads((HERE / "hcm_report_templates.schema.json").read_text())
        validator = jsonschema.Draft202012Validator(schema)
        errors = [f"schema {'/'.join(map(str, e.path))}: {e.message[:160]}" for e in validator.iter_errors(doc)]
    except ImportError:
        print("note: jsonschema is not installed, schema validation skipped")

    if not errors:
        more, warnings = check(doc)
        errors += more
    else:
        warnings = []

    label_codes = sorted({v for _, k, v in walk(doc) if isinstance(v, str) and k.endswith("Code")} | {
        c for _, k, v in walk(doc) if k == "tagCodes" for c in v
    })
    if "--codes" in argv:
        print("\n".join(label_codes))
    for line in warnings:
        print("warning:", line)
    for line in errors:
        print("error:", line)
    templates = doc["templates"]
    print(
        f"{len(templates)} templates ({sum(t['kind'] == 'base' for t in templates)} base, "
        f"{sum(not t['enabled'] for t in templates)} disabled), {len(doc['columns'])} columns, "
        f"{len(doc['datasets'])} datasets, {len(label_codes)} localization codes, "
        f"{len(warnings)} warnings, {len(errors)} errors"
    )
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
