#!/usr/bin/env python3
"""Turn SEBI intermediary lists (CSV or XLSX) into data/registry.json.
Needs a name column and a registration number column. XLSX needs: pip install openpyxl
Usage: python3 scripts/import_sebi.py list1.xlsx [list2.csv ...]"""
import csv, datetime, json, pathlib, re, sys

ALIASES = {
    "name": ["name", "name of the intermediary", "entity name"],
    "registration_no": ["registration_no", "registration no", "registration number", "reg no"],
    "type": ["type", "category"], "upi_id": ["upi_id", "upi id"], "valid_till": ["valid_till", "validity"],
}
clean = lambda v: re.sub(r"\s+", " ", str(v if v is not None else "")).strip()

def rows(path):
    if path.lower().endswith(".xlsx"):
        import openpyxl
        for sheet in openpyxl.load_workbook(path, read_only=True, data_only=True):
            yield from ([clean(c) for c in r] for r in sheet.iter_rows(values_only=True))
    else:
        with open(path, newline="", encoding="utf-8-sig") as f:
            yield from ([clean(c) for c in r] for r in csv.reader(f))

def read(path):
    columns = None
    for r in rows(path):
        if columns is None:  # skip title lines until the header row
            heads = [h.lower().rstrip(". ").replace(".", "") for h in r]
            found = {key: heads.index(n) for key, names in ALIASES.items() for n in names if n in heads}
            if "name" in found and "registration_no" in found:
                columns = found
            continue
        item = {k: r[i] for k, i in columns.items() if i < len(r)}
        if item.get("name") and item.get("registration_no"):
            yield item

def main(paths):
    entries = {}
    for p in paths:
        before = len(entries)
        for item in read(p):
            entries[item["registration_no"].upper()] = item
        print(f"{p}: {len(entries) - before} new entries")
    if not entries:
        sys.exit("No name and registration number columns found. registry.json was not changed.")
    out = pathlib.Path(__file__).resolve().parent.parent / "data" / "registry.json"
    out.write_text(json.dumps({"updated": datetime.date.today().isoformat(), "source": "SEBI registered intermediaries lists",
                               "entries": list(entries.values())}, ensure_ascii=False), encoding="utf-8")
    print(f"{len(entries)} entries written")

if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1:])
