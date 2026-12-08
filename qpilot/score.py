"""Transparent additive scoring. Every point has a reason string, so a reviewer
can see why an account is P1 without opening the code."""
from __future__ import annotations

from datetime import date

from .signals import freshness_days


def hard_filter(row: dict, soc2_status: str, cfg: dict) -> list[str]:
    f = cfg["hard_filters"]
    reasons = []
    if row.get("hq_country", "").upper() != f["hq_country"]:
        reasons.append(f"HQ not {f['hq_country']}")
    emp = _int(row.get("employees"))
    if emp is None:
        reasons.append("headcount unknown")
    elif not f["employees_min"] <= emp <= f["employees_max"]:
        reasons.append(f"headcount {emp} outside {f['employees_min']}-{f['employees_max']}")
    if soc2_status not in f["baseline_status"]:
        reasons.append(f"baseline not met ({soc2_status})")
    if row.get("domain", "").lower() in f["exclude_domains"]:
        reasons.append("vendor in the same category")
    if row.get("exclude_reason"):
        reasons.append(row["exclude_reason"])
    return reasons


def score(row: dict, hiring, frameworks: set[str], incumbent_risk: bool, cfg: dict, today: date) -> tuple[int, list[str]]:
    w = cfg["weights"]
    pts, why = 0, []
    if hiring:
        age = freshness_days(hiring.posted, today)
        if age is not None and age <= 90:
            pts += w["hiring_fresh_90d"]; why.append(f"+{w['hiring_fresh_90d']} hiring '{hiring.title}' {age}d old")
        elif age is not None and age <= 180:
            pts += w["hiring_91_180d"]; why.append(f"+{w['hiring_91_180d']} hiring '{hiring.title}' {age}d old")
        else:
            pts += w["hiring_undated_or_older"]; why.append(f"+{w['hiring_undated_or_older']} hiring '{hiring.title}' (date unverified or >180d)")
    reg = row.get("regulated_buyer", "").lower()
    if reg == "yes":
        pts += w["regulated_buyer_yes"]; why.append(f"+{w['regulated_buyer_yes']} sells to regulated buyers ({row.get('vertical')})")
    elif reg == "partial":
        pts += w["regulated_buyer_partial"]; why.append(f"+{w['regulated_buyer_partial']} partly regulated buyers ({row.get('vertical')})")
    extra = sorted(frameworks)
    if extra:
        pts += w["extra_framework"]; why.append(f"+{w['extra_framework']} more frameworks to answer for: {', '.join(extra)}")
    if row.get("ai_product", "").lower() == "yes":
        pts += w["ai_product"]; why.append(f"+{w['ai_product']} AI product (buyers add AI/data-use sections)")
    emp = _int(row.get("employees"))
    if emp is not None and 100 <= emp <= 500:
        pts += w["employees_100_500"]; why.append(f"+{w['employees_100_500']} {emp} employees")
    if incumbent_risk:
        pts += w["questionnaire_incumbent_risk"]; why.append(f"{w['questionnaire_incumbent_risk']} uses a platform that sells questionnaire automation")
    return pts, why


def tier(points: int, cfg: dict) -> str:
    t = cfg["tiers"]
    return "P1" if points >= t["P1"] else "P2" if points >= t["P2"] else "P3"


def _int(v):
    try:
        return int(str(v).replace(",", "").strip())
    except (TypeError, ValueError):
        return None
