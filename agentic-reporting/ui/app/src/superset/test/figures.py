# The numbers in an Excel file, by sheet, as JSON. figures.py FILE
import json, sys, openpyxl
w = openpyxl.load_workbook(sys.argv[1], data_only=True, read_only=True)
print(json.dumps({s.title: {"text": " ".join(str(c) for r in s.iter_rows(values_only=True) for c in r if isinstance(c, str)), "numbers": [c for r in s.iter_rows(values_only=True) for c in r if isinstance(c, (int, float)) and not isinstance(c, bool)]} for s in w.worksheets}))
