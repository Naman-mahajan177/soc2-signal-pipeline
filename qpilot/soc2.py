"""Baseline check: does the company itself publicly state it has a SOC 2 Type II report?

Rules (deterministic, no LLM):
- Only company-authored sources count: pages on the company domain, plus sources listed in
  the input's security_urls column after a human confirmed the company wrote them
  (its own press release, help center or letter). Third-party summaries never confirm.
- A sentence must name SOC 2 *and* Type II/2 to count as CONFIRMED.
- Sentences about audits in progress, or about a hosting provider's SOC 2, do not count.
- Every result carries the exact sentence and the URL it came from.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from bs4 import BeautifulSoup

SOC2 = r"SOC\s?-?\s?2(?:®)?"
TYPE2 = r"Type\s?(?:II|2|Two)\b"
TYPE1 = r"Type\s?(?:I|1|One)\b"

RE_TYPE2 = re.compile(
    rf"(?:{SOC2}[^.\n]{{0,40}}?{TYPE2})|(?:{TYPE2}[^.\n]{{0,25}}?{SOC2})|(?:SOC2\s?II\b)",
    re.IGNORECASE,
)
RE_TYPE1 = re.compile(rf"{SOC2}[^.\n]{{0,25}}?{TYPE1}", re.IGNORECASE)
RE_SOC2_ANY = re.compile(SOC2, re.IGNORECASE)

IN_PROGRESS = re.compile(
    r"\b(in progress|pursuing|working towards?|on the road to|observation period (?:started|began|begins|is underway)|"
    r"currently in (?:the |an )?observation|readiness|preparing for|expected (?:in|by)|plan(?:ning)? to (?:achieve|complete))\b",
    re.IGNORECASE,
)
# The SOC 2 claim belongs to someone else (cloud host, provider, subprocessor).
PROVIDER_CLAIM = re.compile(
    r"(hosted on|hosting provider|certified providers|subprocessors?|data ?cent(?:er|re)s?)"
    r"|((AWS|Amazon Web Services|Google Cloud|GCP|Azure|NetSuite)\b[^.]{0,40}\b(holds|has|is|maintains)\b)",
    re.IGNORECASE,
)

FRAMEWORKS = {
    "HITRUST": re.compile(r"\bHITRUST\b", re.I),
    "HIPAA": re.compile(r"\bHIPAA\b", re.I),
    "ISO 27001": re.compile(r"\bISO\s?/?(?:IEC)?\s?27001\b", re.I),
    "ISO 42001": re.compile(r"\bISO\s?/?(?:IEC)?\s?42001\b", re.I),
    "FedRAMP": re.compile(r"\bFedRAMP\b", re.I),
    "CJIS": re.compile(r"\bCJIS\b", re.I),
    "PCI DSS": re.compile(r"\bPCI(?:[\s-]?DSS)?\b", re.I),
    "SOC 1": re.compile(r"\bSOC\s?1\b", re.I),
}

STATUS_RANK = {
    "CONFIRMED_TYPE_II": 5,
    "IN_PROGRESS": 4,
    "TYPE_I_ONLY": 3,
    "TYPE_UNSTATED": 2,
    "NOT_FOUND": 1,
}


@dataclass
class Soc2Result:
    status: str = "NOT_FOUND"
    quote: str = ""
    url: str = ""
    frameworks: set[str] = field(default_factory=set)
    rejected: list[tuple[str, str, str]] = field(default_factory=list)  # (reason, quote, url)


def page_text(html: str) -> str:
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    # alt text often carries badge labels such as "SOC2II"
    alts = " ".join(img.get("alt", "") for img in soup.find_all("img"))
    return soup.get_text("\n") + "\n" + alts


def sentences(text: str) -> list[str]:
    parts = re.split(r"(?<!\bInc\.)(?<!\bLtd\.)(?<!\bCo\.)(?<=[.!?])\s+|\n+", text)
    return [re.sub(r"\s+", " ", p).strip() for p in parts if p and p.strip()]


def classify_sentence(s: str) -> tuple[str, str]:
    """Return (status, reason) for one sentence."""
    if RE_TYPE2.search(s):
        if IN_PROGRESS.search(s):
            return "IN_PROGRESS", "audit not complete"
        if PROVIDER_CLAIM.search(s):
            return "TYPE_UNSTATED", "claim is about a provider, not the company"
        return "CONFIRMED_TYPE_II", ""
    if RE_TYPE1.search(s):
        return "TYPE_I_ONLY", "only Type I named"
    if RE_SOC2_ANY.search(s):
        return "TYPE_UNSTATED", "SOC 2 named without report type"
    return "", ""


def check_page(html: str, url: str, result: Soc2Result | None = None) -> Soc2Result:
    result = result or Soc2Result()
    text = page_text(html)
    for name, rx in FRAMEWORKS.items():
        if rx.search(text):
            result.frameworks.add(name)
    for s in sentences(text):
        status, reason = classify_sentence(s)
        if not status:
            continue
        quote = s[:300]
        if status != "CONFIRMED_TYPE_II":
            result.rejected.append((reason, quote, url))
        if STATUS_RANK[status] > STATUS_RANK[result.status]:
            result.status, result.quote, result.url = status, quote, url
    return result
