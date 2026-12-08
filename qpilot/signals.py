"""Buying signals.

1. Hiring: open GRC / security-compliance / customer-trust roles whose description
   mentions questionnaires, RFP security sections or due diligence. Read from the
   public job-board APIs of Greenhouse, Lever and Ashby (no auth, no scraping).
2. Trust-center platform: which vendor hosts the trust center. Vendors that sell
   their own questionnaire automation lower priority (possible incumbent).
"""
from __future__ import annotations

import html as htmllib
import re
from dataclasses import dataclass
from datetime import date, datetime, timezone

ATS_ENDPOINTS = {
    "greenhouse": "https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true",
    "lever": "https://api.lever.co/v0/postings/{board}?mode=json",
    "ashby": "https://api.ashbyhq.com/posting-api/job-board/{board}",
}

TITLE_RX = re.compile(r"\b(GRC|governance|compliance|customer trust|trust|security assurance|security analyst|information security)\b", re.I)
DESC_RX = re.compile(r"(security questionnaires?|questionnaires?|RFPs?|RFIs?|due diligence|vendor (?:security )?reviews?|customer security (?:reviews?|inquiries))", re.I)

# Trust-center hosts. Value = (platform, sells questionnaire automation?)
TRUST_PLATFORMS = {
    "safebase.io": ("SafeBase (Drata)", True),
    "trust.vanta.com": ("Vanta Trust Center", True),
    "app.vanta.com": ("Vanta Trust Center", True),
    "conveyor.com": ("Conveyor", True),
    "app.conveyor.com": ("Conveyor", True),
    "drata.com": ("Drata", True),
    "secureframe.com": ("Secureframe", True),
    "whistic.com": ("Whistic", True),
    "trust.delve.co": ("Delve", False),
}


@dataclass
class HiringSignal:
    title: str = ""
    url: str = ""
    posted: str = ""  # ISO date or ""
    source: str = ""  # "ats:<name>" or "manual"
    matched: str = ""  # keyword that matched in the description


def _parse_date(value) -> str:
    if not value:
        return ""
    if isinstance(value, (int, float)):  # Lever: epoch ms
        return datetime.fromtimestamp(value / 1000, tz=timezone.utc).date().isoformat()
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        return str(value)[:10]


def _normalize_jobs(ats: str, payload) -> list[dict]:
    """Map each ATS schema to {title, url, posted, text}."""
    jobs = []
    if ats == "greenhouse":
        for j in (payload or {}).get("jobs", []):
            jobs.append({"title": j.get("title", ""), "url": j.get("absolute_url", ""),
                         "posted": _parse_date(j.get("updated_at")),
                         "text": re.sub(r"<[^>]+>", " ", htmllib.unescape(j.get("content", "")))})
    elif ats == "lever":
        for j in payload or []:
            lists = " ".join(l.get("content", "") for l in j.get("lists", []))
            jobs.append({"title": j.get("text", ""), "url": j.get("hostedUrl", ""),
                         "posted": _parse_date(j.get("createdAt")),
                         "text": (j.get("descriptionPlain", "") or "") + " " + re.sub(r"<[^>]+>", " ", lists)})
    elif ats == "ashby":
        for j in (payload or {}).get("jobs", []):
            jobs.append({"title": j.get("title", ""), "url": j.get("jobUrl", ""),
                         "posted": _parse_date(j.get("publishedAt")),
                         "text": j.get("descriptionPlain", "") or re.sub(r"<[^>]+>", " ", j.get("descriptionHtml", ""))})
    return jobs


def hiring_from_ats(fetcher, ats: str, board: str) -> HiringSignal | None:
    if not ats or not board or ats not in ATS_ENDPOINTS:
        return None
    payload = fetcher.get_json(ATS_ENDPOINTS[ats].format(board=board))
    best = None
    for j in _normalize_jobs(ats, payload):
        if not TITLE_RX.search(j["title"]):
            continue
        m = DESC_RX.search(j["text"])
        if not m:
            continue
        sig = HiringSignal(j["title"], j["url"], j["posted"], f"ats:{ats}", m.group(0))
        if best is None or sig.posted > best.posted:
            best = sig
    return best


def freshness_days(posted: str, today: date) -> int | None:
    try:
        return (today - date.fromisoformat(posted)).days
    except (TypeError, ValueError):
        return None


def detect_trust_platform(html: str) -> tuple[str, bool]:
    for host, (name, sells_qa) in TRUST_PLATFORMS.items():
        if host in html:
            return name, sells_qa
    return "", False


def detect_ats(html: str) -> tuple[str, str]:
    """Find the ATS board from a careers page so new accounts need no manual ATS lookup."""
    for ats, rx in {
        "greenhouse": r"(?:boards|job-boards)\.greenhouse\.io/(?:embed/job_board\?for=)?([A-Za-z0-9_-]+)",
        "lever": r"jobs\.lever\.co/([A-Za-z0-9_-]+)",
        "ashby": r"jobs\.ashbyhq\.com/([A-Za-z0-9_.-]+)",
    }.items():
        m = re.search(rx, html)
        if m:
            return ats, m.group(1)
    return "", ""
