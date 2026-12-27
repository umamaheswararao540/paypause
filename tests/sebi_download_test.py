"""Runs scripts/sebi_download.py against a small stand-in for SEBI's paged list."""
import csv, json, pathlib, subprocess, sys, tempfile
ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = """<body><div id=c></div><div>Records <span id=n></span></div><ul><li><a href='#' title='Next' id=nx>&gt;</a></li></ul><script>
let p=0, TOTAL=%d;
function card(t,v){return `<div class=card-view><div class=title><span>${t}</span></div><div class=value><span>${v}</span></div></div>`}
function draw(){let h='';for(let i=p*25;i<Math.min((p+1)*25,%d);i++)h+=card('Name','Firm '+i)+card('Registration No.','INH'+String(i).padStart(9,'0'))
 +card('Contact Person','Someone')+card('E-mail','a@b.in')+card('Telephone','0891000000')+card('Address','1 Road,<br>City')+card('Validity','Jan 01, 2026 - Perpetual');
 c.innerHTML=h; n.textContent=`${p*25+1} to ${Math.min((p+1)*25,TOTAL)} of ${TOTAL} records`;}
nx.onclick=e=>{e.preventDefault(); if((p+1)*25<%d){p++; setTimeout(draw,300)}}; draw();</script>"""
def run(total, served):
    with tempfile.TemporaryDirectory() as d:
        d = pathlib.Path(d); (d / "m.html").write_text(HTML % (total, served, served))
        out = d / "registry.json"
        r = subprocess.run([sys.executable, ROOT / "scripts/sebi_download.py", "--only", "ra", "--headless", "--delay", "0.1",
                            "--url", (d / "m.html").as_uri(), "--out", out], cwd=d, capture_output=True, text=True, timeout=200)
        rows = list(csv.DictReader(open(d / "sebi_research_analyst.csv", encoding="utf-8-sig"))) if r.returncode == 0 else []
        if rows:
            assert rows[0]["email"] == "a@b.in" and rows[0]["contact_person"] == "Someone" and rows[0]["address"] == "1 Road, City", rows[0]
        return r, json.loads(out.read_text()) if out.exists() else None
r, reg = run(60, 60)
assert r.returncode == 0, r.stdout + r.stderr
assert len(reg["entries"]) == 60 and reg["entries"][59]["name"] == "Firm 59" and reg["entries"][0]["valid_till"].startswith("Jan")
assert not {"email", "address", "telephone", "contact_person"} & set(reg["entries"][0])
print("PASS all pages read (60 of 60); registry.json has no contact details")
r, reg = run(100, 50)
assert r.returncode == 1 and reg is None and "INCOMPLETE" in r.stdout, r.stdout
print("PASS an incomplete download is not saved")
# a repeated row and a row without a number are explained, and do not block saving
base = HTML
HTML = base.replace("'Firm '+i", "'Firm '+(i==7?6:i)").replace("String(i).padStart(9,'0')", "String(i==7?6:i).padStart(9,'0')")
HTML = HTML.replace("card('Registration No.','INH'+", "card('Registration No.',(i==40?'':'INH')+")
r, reg = run(60, 60)
assert r.returncode == 0, r.stdout + r.stderr
assert len(reg["entries"]) == 58 and "1 rows are repeated" in r.stdout and "page 2: Firm 40" in r.stdout, r.stdout
print("PASS repeated and unreadable rows are reported")
