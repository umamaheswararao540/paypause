#!/usr/bin/env python3
"""Fetch Indian cyber-fraud headlines from Google News RSS into data/news.json."""
import datetime, json, pathlib, sys, urllib.parse, urllib.request, xml.etree.ElementTree as ET

QUERIES = {
    "UPI fraud India": ["upi"],
    "investment scam India": ["invest", "return", "profit", "లాభం"],
    "UPI AutoPay fraud India": ["autopay", "mandate"],
    "deepfake stock tips India": ["stock", "share", "deepfake"],
}

def parse(xml_bytes, keywords, limit=10):
    items = []
    for it in ET.fromstring(xml_bytes).iter("item"):
        title, url = it.findtext("title"), it.findtext("link")
        if title and url and url.startswith("https://"):
            items.append({"title": title, "url": url, "date": it.findtext("pubDate") or "", "keywords": keywords})
        if len(items) >= limit:
            break
    return items

def main():
    seen, items = set(), []
    for q, keywords in QUERIES.items():
        url = "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": q + " when:30d", "hl": "en-IN", "gl": "IN", "ceid": "IN:en"})
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "paypause-news/1.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                found = parse(r.read(), keywords)
        except Exception as e:
            print(f"skipped {q!r}: {e}", file=sys.stderr)
            continue
        for i in found:
            if i["url"] not in seen:
                seen.add(i["url"]); items.append(i)
    if not items:
        sys.exit("Nothing fetched; keeping the old news.json")
    out = pathlib.Path(__file__).resolve().parent.parent / "data" / "news.json"
    out.write_text(json.dumps({"updated": datetime.date.today().isoformat(), "items": items}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(items)} headlines")

if __name__ == "__main__":
    main()
