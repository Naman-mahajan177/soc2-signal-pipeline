"""Run the pipeline: verify baseline -> read signals -> filter -> score -> write outputs.

Usage:
  python -m qpilot.cli --input data/accounts_input.csv --fixtures fixtures   # offline, reproducible
  python -m qpilot.cli --input data/accounts_input.csv                       # live web
  python -m qpilot.cli --input data/accounts_input.csv --llm                 # live + Claude fallback
"""
from __future__ import annotations

import argparse
import csv
import json
from datetime import date, datetime, timezone
from pathlib import Path

from .fetch import Fetcher
from .score import hard_filter, score, tier
from .signals import HiringSignal, detect_ats, detect_trust_platform, hiring_from_ats
from .soc2 import Soc2Result, check_page, page_text, sentences

DEFAULT_PATHS = ["", "/security", "/trust", "/trust-center", "/compliance", "/security-compliance", "/careers"]

OUT_FIELDS = [
    "company", "domain", "tier", "score", "score_reasons", "status", "exclusion_reasons",
    "soc2_status", "soc2_quote", "soc2_url", "frameworks", "hq_city", "hq_country",
    "employees", "employees_source", "vertical", "hiring_title", "hiring_url", "hiring_posted",
    "hiring_source", "trust_platform", "incumbent_risk", "needs_review", "checked_at",
]


def candidate_urls(row: dict) -> list[str]:
    explicit = [u.strip() for u in row.get("security_urls", "").split(";") if u.strip()]
    base = f"https://{row['domain']}"
    return explicit + [base + p for p in DEFAULT_PATHS if base + p not in explicit]


def run(args) -> dict:
    cfg = json.loads(Path(args.config).read_text())
    today = date.fromisoformat(args.as_of or cfg.get("as_of") or date.today().isoformat())
    fetcher = Fetcher(fixtures_dir=args.fixtures, delay=args.delay)
    verifier = None
    if args.llm:
        from .llm import ClaudeVerifier
        l = cfg["llm"]
        verifier = ClaudeVerifier(l["model"], l["price_in_per_mtok"], l["price_out_per_mtok"])

    rows = list(csv.DictReader(open(args.input, newline="", encoding="utf-8")))
    seen, out = set(), []
    for row in rows:
        domain = row["domain"].lower().strip()
        if domain in seen:  # dedupe on domain, not name
            continue
        seen.add(domain)

        soc2, platform, incumbent, all_text = Soc2Result(), "", False, ""
        for url in candidate_urls(row):
            html = fetcher.get(url)
            if not html:
                continue
            soc2 = check_page(html, url, soc2)
            all_text += "\n" + page_text(html)
            p, sells = detect_trust_platform(html)
            if p:
                platform, incumbent = p, incumbent or sells
            if not row.get("ats"):
                ats, board = detect_ats(html)
                if ats:
                    row["ats"], row["ats_board"] = ats, board
            if soc2.status == "CONFIRMED_TYPE_II" and len(soc2.frameworks) >= 1 and row.get("ats"):
                break  # enough evidence; save requests

        if verifier and soc2.status in ("TYPE_UNSTATED",):
            cands = [s for s in sentences(all_text) if "soc" in s.lower()]
            status, quote = verifier.verify(row["company"], cands, all_text)
            if status.startswith("CONFIRMED"):
                soc2.status, soc2.quote = status, quote

        incumbent = incumbent or row.get("grc_platform_known", "").strip() != ""
        hiring = hiring_from_ats(fetcher, row.get("ats", ""), row.get("ats_board", ""))
        if hiring is None and row.get("manual_hiring_title"):
            hiring = HiringSignal(row["manual_hiring_title"], row.get("manual_hiring_url", ""),
                                  row.get("manual_hiring_date", ""), "manual", "")

        excl = hard_filter(row, soc2.status, cfg)
        pts, why = score(row, hiring, soc2.frameworks, incumbent, cfg, today)
        review = []
        if soc2.status not in ("CONFIRMED_TYPE_II", "NOT_FOUND"):
            review.append("baseline needs human read")
        if row.get("employees_conflict"):
            review.append(f"headcount sources disagree: {row['employees_conflict']}")
        if hiring and hiring.source == "manual" and not hiring.posted:
            review.append("hiring signal date unverified")

        out.append({
            "company": row["company"], "domain": domain,
            "tier": "" if excl else tier(pts, cfg), "score": "" if excl else pts,
            "score_reasons": " | ".join(why), "status": "EXCLUDED" if excl else "INCLUDED",
            "exclusion_reasons": "; ".join(excl), "soc2_status": soc2.status,
            "soc2_quote": soc2.quote, "soc2_url": soc2.url,
            "frameworks": ", ".join(sorted(soc2.frameworks)),
            "hq_city": row.get("hq_city", ""), "hq_country": row.get("hq_country", ""),
            "employees": row.get("employees", ""), "employees_source": row.get("employees_source", ""),
            "vertical": row.get("vertical", ""),
            "hiring_title": hiring.title if hiring else "", "hiring_url": hiring.url if hiring else "",
            "hiring_posted": hiring.posted if hiring else "", "hiring_source": hiring.source if hiring else "",
            "trust_platform": platform or row.get("grc_platform_known", ""),
            "incumbent_risk": "yes" if incumbent else "no",
            "needs_review": "; ".join(review),
            "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        })

    out.sort(key=lambda r: (r["status"] != "INCLUDED", -(r["score"] or 0), r["company"]))
    outdir = Path(args.out)
    outdir.mkdir(exist_ok=True)
    with open(outdir / "accounts_scored.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=OUT_FIELDS)
        w.writeheader()
        w.writerows(out)
    with open(outdir / "review_queue.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=OUT_FIELDS)
        w.writeheader()
        w.writerows([r for r in out if r["needs_review"] or r["status"] == "EXCLUDED"])
    log = {
        "accounts_in": len(rows), "accounts_unique": len(out),
        "included": sum(r["status"] == "INCLUDED" for r in out),
        "excluded": sum(r["status"] == "EXCLUDED" for r in out),
        "tiers": {t: sum(r["tier"] == t for r in out) for t in ("P1", "P2", "P3")},
        "http_requests": fetcher.requests_made, "fetch_errors": fetcher.errors,
        "llm_calls": verifier.calls if verifier else 0,
        "llm_tokens_in": verifier.tokens_in if verifier else 0,
        "llm_tokens_out": verifier.tokens_out if verifier else 0,
        "llm_cost_usd": round(verifier.cost_usd, 4) if verifier else 0.0,
        "mode": "fixtures" if args.fixtures else "live",
    }
    (outdir / "run_log.json").write_text(json.dumps(log, indent=2))
    return log


def main():
    ap = argparse.ArgumentParser(description="SOC 2 Type II baseline + buying-signal scorer")
    ap.add_argument("--input", required=True)
    ap.add_argument("--config", default="config/scoring.json")
    ap.add_argument("--fixtures", default=None, help="run offline against recorded fixtures")
    ap.add_argument("--out", default="outputs")
    ap.add_argument("--as-of", default=None, help="date used for signal freshness (YYYY-MM-DD)")
    ap.add_argument("--delay", type=float, default=0.5)
    ap.add_argument("--llm", action="store_true", help="Claude fallback for ambiguous SOC 2 wording")
    log = run(ap.parse_args())
    print(json.dumps(log, indent=2))


if __name__ == "__main__":
    main()
