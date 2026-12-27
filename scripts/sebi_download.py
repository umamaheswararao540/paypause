#!/usr/bin/env python3
"""Download SEBI's registered Investment Advisers, Research Analysts, etc. into registry.json.

It opens a real browser window, reads the SEBI list page by page and clicks "Next".

  pip install playwright
  playwright install chromium
  python sebi_download.py                 Investment Advisers and Research Analysts
  python sebi_download.py --only ra       only one of them (ia or ra)
  python sebi_download.py --manual "Stock Broker"   you open the list, the script reads all its pages
"""
import argparse, csv, datetime, json, pathlib, re, sys, time

INDEX = "https://www.sebi.gov.in/sebiweb/other/OtherAction.do?doRecognised=yes"
LIST = "https://www.sebi.gov.in/sebiweb/other/OtherAction.do?doRecognisedFpi=yes&intmId="
TYPES = {"ia": ("Investment Adviser", LIST + "13"), "ra": ("Research Analyst", LIST + "14")}
FIELDS = {"name": "name", "registration no": "registration_no", "validity": "valid_till",
          "trade name": "trade_name", "contact person": "contact_person", "e-mail": "email", "telephone": "telephone",
          "fax no": "fax", "address": "address", "correspondence address": "correspondence_address",
          "exchange name": "exchange_name", "website": "website"}
# Only these go into registry.json, which is published. Contact details stay in your CSV file.
PUBLIC = ["name", "registration_no", "type", "valid_till", "trade_name"]
COLUMNS = PUBLIC + [k for k in FIELDS.values() if k not in PUBLIC]

def label_of(part):
    return part.strip().rstrip(":").rstrip(".").strip().lower()

def parse(text):
    """Visible page text -> records. Each record starts at the label 'Name'."""
    parts = [p.strip() for p in re.split(r"[\n\t]+", text) if p.strip()]
    records, current = [], None
    for i, part in enumerate(parts):
        label = label_of(part)
        if label not in FIELDS:
            continue
        if label == "name":
            current = {}
            records.append(current)
        key = FIELDS[label]
        if current is not None and key and i + 1 < len(parts) and label_of(parts[i + 1]) not in FIELDS:
            value = parts[i + 1]
            if "address" in key:      # an address can run over several lines
                for more in parts[i + 2:i + 5]:
                    if label_of(more) in FIELDS:
                        value = " ".join(parts[i + 1:parts.index(more, i + 2)])
                        break
            current.setdefault(key, value)
    good, bad = [], []
    for r in records:
        ok = r.get("name") and re.match(r"^IN[A-Z/]", r.get("registration_no", ""))
        (good if ok else bad).append(r)
    return good, bad

def total_on_page(text):
    m = re.search(r"\bof\s+([\d,]+)\s+(?:records|entries)", text, re.I)
    return int(m.group(1).replace(",", "")) if m else None

NEXT_JS = """() => {
  const items = [...document.querySelectorAll('a, button, input[type=button]')].filter(e => e.offsetParent);
  const next = items.find(e => /^next/i.test(e.title || '') || /^(next|›|>)$/i.test((e.textContent || e.value || '').trim()));
  if (!next || next.disabled || /disabled/i.test(next.className + ' ' + (next.parentElement?.className || ''))) return false;
  next.click();
  return true;
}"""

def page_records(page):
    try:
        text = page.inner_text("body")
    except Exception:      # the page is reloading
        return [], ""
    return parse(text)[0], text

def wait_for_new(page, previous, seconds=45):
    end = time.time() + seconds
    while time.time() < end:
        time.sleep(0.5)
        records, text = page_records(page)
        if records and [r["registration_no"] for r in records] != previous:
            time.sleep(0.5)
            return page_records(page)
    return [], ""

def scrape(page, kind, delay, outdir):
    """Returns (unique entries, rows seen on SEBI's pages, SEBI's total, rows that could not be read)."""
    found, previous, total, number, seen, unreadable = {}, [], None, 0, 0, []
    records, text = wait_for_new(page, previous)
    while records:
        number += 1
        total = total or total_on_page(text)
        bad = parse(text)[1]
        seen += len(records) + len(bad)
        unreadable += [{**r, "page": number} for r in bad]
        for r in records:
            found[(r["registration_no"].upper(), r["name"].upper())] = {**r, "type": kind}
        print(f"  page {number}: {seen}" + (f" of {total}" if total else "") + " rows", flush=True)
        if total and (seen >= total or number > total // 10 + 5):
            break
        previous = [r["registration_no"] for r in records]
        time.sleep(delay)                      # be gentle with SEBI's server
        if not page.evaluate(NEXT_JS):
            break
        records, text = wait_for_new(page, previous)
    if not found:
        (outdir / "debug_page.html").write_text(page.content(), encoding="utf-8")
        print(f"  No records could be read. The page is saved in {outdir / 'debug_page.html'}.")
    return list(found.values()), seen, total, unreadable

def save(entries, out):
    """Merge into registry.json, replacing earlier entries of the types downloaded now."""
    old = []
    if out.exists():
        old = json.loads(out.read_text(encoding="utf-8")).get("entries", [])
    types = {e["type"] for e in entries}
    merged = [e for e in old if e.get("type") not in types] + [{k: e[k] for k in PUBLIC if k in e} for e in entries]
    out.write_text(json.dumps({"updated": datetime.date.today().isoformat(),
                               "source": "https://www.sebi.gov.in (Recognised Intermediaries)",
                               "entries": merged}, ensure_ascii=False), encoding="utf-8")
    return len(merged)

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", choices=TYPES)
    ap.add_argument("--manual", metavar="TYPE", help="open the list yourself in the browser, e.g. \"Stock Broker\"")
    ap.add_argument("--delay", type=float, default=2.0, help="seconds between pages")
    ap.add_argument("--allow-partial", action="store_true", help="save even if some rows are missing")
    ap.add_argument("--headless", action="store_true")
    ap.add_argument("--url", help=argparse.SUPPRESS)
    ap.add_argument("--out", help="default: ../data/registry.json or ./registry.json")
    args = ap.parse_args()
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        sys.exit("Run first:  pip install playwright   then:  playwright install chromium")

    data = pathlib.Path(__file__).resolve().parent.parent / "data"
    out = pathlib.Path(args.out) if args.out else (data if data.is_dir() else pathlib.Path.cwd()) / "registry.json"
    outdir = pathlib.Path.cwd()
    if args.manual:
        jobs = [(args.manual, INDEX)]
    else:
        jobs = [TYPES[k] for k in ([args.only] if args.only else TYPES)]
    if args.url:
        jobs = [(jobs[0][0], args.url)]

    problems = 0
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=args.headless)
        page = browser.new_page()
        for kind, url in jobs:
            print(f"\n{kind}: opening SEBI…")
            try:
                page.goto(url, timeout=90000, wait_until="domcontentloaded")
            except Exception as e:
                print(f"  Could not open the page: {str(e).splitlines()[0]}")
                problems += 1
                continue
            if args.manual:
                input(f"  In the browser, open the '{kind}' list. When you see the names, press Enter here… ")
                page = page.context.pages[-1]
            entries, seen, total, unreadable = scrape(page, kind, args.delay, outdir)
            if not entries:
                problems += 1
                continue
            stem = re.sub(r"\W+", "_", kind.lower())
            with open(outdir / f"sebi_{stem}.csv", "w", newline="", encoding="utf-8-sig") as f:
                w = csv.DictWriter(f, COLUMNS)
                w.writeheader(); w.writerows(entries)
            repeats = seen - len(unreadable) - len(entries)
            if repeats:
                print(f"  {repeats} rows are repeated on SEBI's pages (same name and number); kept once.")
            if unreadable:
                print(f"  {len(unreadable)} rows had no usable name or registration number:")
                for r in unreadable[:15]:
                    print(f"    page {r['page']}: {r.get('name', '?')} | {r.get('registration_no', 'no number')}")
            if total and seen < total and not args.allow_partial:
                print(f"  INCOMPLETE: read {seen} of {total} rows. registry.json not changed for this type.")
                print("  Run again, or add --allow-partial to save what was read.")
                problems += 1
                continue
            if not total:
                print("  SEBI's total count was not found; compare the number above with SEBI's page.")
            print(f"  saved. registry now has {save(entries, out)} entries: {out}")
        browser.close()
    sys.exit(1 if problems else 0)

if __name__ == "__main__":
    main()
