"""Dump the Python classifier and ATS-signal results for every fixture, for the JS parity test."""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from qpilot.soc2 import check_page
from qpilot.signals import _normalize_jobs, TITLE_RX, DESC_RX

root = Path(__file__).resolve().parents[2] / "fixtures"
index = json.loads((root / "index.json").read_text())
out = {"pages": {}, "ats": {}}
for url, rel in index.items():
    p = root / rel
    if rel.startswith("pages/"):
        r = check_page(p.read_text(encoding="utf-8"), url)
        out["pages"][rel] = {"status": r.status, "quote": r.quote, "frameworks": sorted(r.frameworks)}
    else:
        ats = "greenhouse" if "greenhouse" in rel else "lever" if "lever" in rel else "ashby"
        best = None
        for j in _normalize_jobs(ats, json.loads(p.read_text())):
            if TITLE_RX.search(j["title"]) and (m := DESC_RX.search(j["text"])):
                if best is None or j["posted"] > best["posted"]:
                    best = {"title": j["title"], "url": j["url"], "posted": j["posted"], "matched": m.group(0)}
        out["ats"][rel] = {"ats": ats, "best": best}
json.dump(out, sys.stdout, indent=1, ensure_ascii=False)
