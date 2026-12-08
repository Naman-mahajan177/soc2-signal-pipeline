import csv
import json
import subprocess
import sys
from datetime import date
from pathlib import Path

from qpilot.signals import HiringSignal, _normalize_jobs, detect_ats, detect_trust_platform
from qpilot.soc2 import check_page, classify_sentence
from qpilot.score import score, tier

ROOT = Path(__file__).resolve().parents[1]
CFG = json.loads((ROOT / "config/scoring.json").read_text())


# --- baseline classification -------------------------------------------------
def test_type_ii_variants_confirmed():
    for s in ["We maintain SOC 2 Type II compliance.", "SOC2 Type 2", "SOC 2® Type II examination completed",
              "SOC 2 (System and Organization Controls) Type 2 examination", "ZoneBilling is SOC 1 type II and SOC 2 type II certified."]:
        assert classify_sentence(s)[0] == "CONFIRMED_TYPE_II", s


def test_type_i_and_ii_together_counts_as_ii():
    assert classify_sentence("SOC 2 Type I & Type II certified")[0] == "CONFIRMED_TYPE_II"


def test_type_i_only():
    assert classify_sentence("Hi Marley has received the SOC 2 Type 1 certificate.")[0] == "TYPE_I_ONLY"


def test_in_progress_rejected():
    assert classify_sentence("Our SOC 2 Type II audit is in progress.")[0] == "IN_PROGRESS"
    assert classify_sentence("SOC 2 Type II: observation period started 1 October 2026.")[0] == "IN_PROGRESS"


def test_completed_report_mentioning_observation_period_still_confirmed():
    s = "The SOC 2 Type II report was issued by an independent auditor over a multi-month observation period."
    assert classify_sentence(s)[0] == "CONFIRMED_TYPE_II"


def test_provider_claim_rejected():
    s = "Hosted on enterprise-grade cloud infrastructure with SOC 2 Type II certified providers."
    assert classify_sentence(s)[0] == "TYPE_UNSTATED"
    assert classify_sentence("AWS holds a SOC 2 Type II report.")[0] == "TYPE_UNSTATED"


def test_soc2_without_type():
    assert classify_sentence("Tennr is HIPAA and SOC 2 compliant.")[0] == "TYPE_UNSTATED"


def test_newer_type_ii_page_beats_older_type_i_press_release():
    r = check_page("<p>Hi Marley has received the SOC 2 Type 1 certificate.</p>", "old")
    r = check_page("<p>Independent Assurance</p><p>SOC 2 Type II.</p>", "new", r)
    assert r.status == "CONFIRMED_TYPE_II" and r.url == "new"


def test_frameworks_and_badge_alt_text():
    r = check_page('<img alt="SOC2II"><p>HIPAA</p><p>CJIS</p>', "u")
    assert r.status == "CONFIRMED_TYPE_II"
    assert {"HIPAA", "CJIS"} <= r.frameworks


# --- signals -----------------------------------------------------------------
def test_ats_schemas_normalize():
    gh = _normalize_jobs("greenhouse", {"jobs": [{"title": "GRC Analyst", "absolute_url": "u", "updated_at": "2026-11-01T00:00:00-05:00", "content": "&lt;p&gt;Answer security questionnaires&lt;/p&gt;"}]})
    assert gh[0]["posted"] == "2026-11-01" and "security questionnaires" in gh[0]["text"]
    lv = _normalize_jobs("lever", [{"text": "Trust Lead", "hostedUrl": "u", "createdAt": 1764547200000, "descriptionPlain": "RFPs", "lists": []}])
    assert lv[0]["posted"].startswith("2025-12")
    ab = _normalize_jobs("ashby", {"jobs": [{"title": "GRC", "jobUrl": "u", "publishedAt": "2026-09-29T00:00:00Z", "descriptionPlain": "due diligence"}]})
    assert ab[0]["posted"] == "2026-09-29"


def test_detectors():
    assert detect_ats('<a href="https://jobs.ashbyhq.com/govworx">Jobs</a>') == ("ashby", "govworx")
    assert detect_ats('<a href="https://boards.greenhouse.io/rogo">') == ("greenhouse", "rogo")
    assert detect_trust_platform('<a href="https://acme.safebase.io">') == ("SafeBase (Drata)", True)


# --- scoring -----------------------------------------------------------------
def test_score_and_tier():
    row = {"regulated_buyer": "yes", "ai_product": "yes", "employees": "160", "vertical": "Health"}
    hire = HiringSignal("Senior GRC Analyst", "u", "2026-09-29", "ats:ashby", "questionnaires")
    pts, why = score(row, hire, {"HIPAA"}, True, CFG, date(2026, 12, 5))
    assert pts == 7 and tier(pts, CFG) == "P1"
    assert any("67d" in w for w in why)


# --- end to end (offline fixtures) -------------------------------------------
def test_pipeline_fixtures(tmp_path):
    cmd = [sys.executable, "-m", "qpilot.cli", "--input", "data/accounts_input.csv", "--fixtures", "fixtures",
           "--out", str(tmp_path), "--as-of", "2026-12-05"]
    subprocess.run(cmd, cwd=ROOT, check=True, capture_output=True)
    rows = {r["company"]: r for r in csv.DictReader(open(tmp_path / "accounts_scored.csv"))}
    assert len(rows) == 20
    assert sum(r["status"] == "INCLUDED" for r in rows.values()) == 15
    assert rows["Tennr"]["status"] == "EXCLUDED" and "TYPE_UNSTATED" in rows["Tennr"]["exclusion_reasons"]
    assert rows["Machinify"]["status"] == "EXCLUDED"
    assert {c for c, r in rows.items() if r["tier"] == "P1"} == {"Rogo", "Hi Marley", "GovWorx", "Ambience Healthcare"}
    for r in rows.values():
        if r["status"] == "INCLUDED":
            assert r["soc2_quote"] and r["soc2_url"], r["company"]  # every included fact has a source
