import csv, json, pathlib, shutil, subprocess, sys, tempfile
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import update_news
xml = b"<rss><channel><item><title>T</title><link>https://a.in/1</link><pubDate>x</pubDate></item><item><title>bad</title><link>javascript:1</link></item></channel></rss>"
assert [i["title"] for i in update_news.parse(xml, ["upi"])] == ["T"]
with tempfile.TemporaryDirectory() as d:
    d = pathlib.Path(d); (d / "scripts").mkdir(); (d / "data").mkdir()
    shutil.copy(ROOT / "scripts/import_sebi.py", d / "scripts")
    (d / "l.csv").write_text("Name,Registration_No,Type\nSample,INZ000000000,broker\n")
    subprocess.run([sys.executable, d / "scripts/import_sebi.py", d / "l.csv"], check=True)
    assert len(json.loads((d / "data/registry.json").read_text())["entries"]) == 1
print("PASS news parser and SEBI importer")
import openpyxl
with tempfile.TemporaryDirectory() as d:
    d = pathlib.Path(d); (d / "scripts").mkdir(); (d / "data").mkdir()
    shutil.copy(ROOT / "scripts/import_sebi.py", d / "scripts")
    wb = openpyxl.Workbook(); ws = wb.active
    ws.append(["List of Research Analysts"]); ws.append(["Name", "Registration No.", "Validity"]); ws.append(["Sample", "INH000000000", "Perpetual"])
    wb.save(d / "l.xlsx")
    subprocess.run([sys.executable, d / "scripts/import_sebi.py", d / "l.xlsx"], check=True)
    assert json.loads((d / "data/registry.json").read_text())["entries"][0]["registration_no"] == "INH000000000"
print("PASS SEBI importer reads XLSX with SEBI-style headings")
