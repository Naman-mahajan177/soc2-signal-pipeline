# SOC 2 Type II baseline + buying-signal scorer

Prototype for the outbound pilot in the case study. It implements the part of the workflow
where data quality is won or lost: **is the account eligible, why now, and how sure are we.**

For each company it:

1. **Verifies the baseline.** Reads company-authored pages and keeps only sentences where the
   company itself says it has a SOC 2 Type II (Type 2) report. Audits "in progress",
   Type I only, "SOC 2 compliant" with no type, and claims about a hosting provider are
   rejected. Every pass carries the exact sentence and its URL.
2. **Reads buying signals.** Pulls open roles from the public Greenhouse, Lever and Ashby job-board
   APIs and keeps GRC / compliance / trust roles whose description mentions security
   questionnaires, RFPs or due diligence. Records title, URL and posting date.
3. **Flags incumbents.** Detects trust-center platforms that sell their own questionnaire
   automation (SafeBase/Drata, Vanta, Conveyor and others) and lowers priority.
4. **Filters and scores.** Hard filters (US HQ, 50 to 500 employees, baseline met, not a
   category vendor), then an additive score where every point has a written reason.
5. **Routes doubt to a human.** Conflicting headcounts, undated signals and ambiguous SOC 2
   wording land in `review_queue.csv` instead of the send list.

## n8n workflows (`n8n/`)

The pipeline above builds and scores the list. Three n8n workflows run the daily operation around it, each implementing a
line of the launch memo: an **account signal watcher** (re-reads pages and job boards each weekday and posts only changes in
score and tier), **reply triage** (rules plus Claude Haiku, drafts only from the client's approved answer bank, a person
approves in Slack) and a **pre-send gate** (PASS / FIX / HOLD / BLOCK per contact before anything is sequenced). The
watcher uses a JavaScript port of the classifier above, parity-tested on every fixture. All three were imported and executed
offline inside n8n 2.50.7. Details, setup and test commands: [`n8n/README.md`](n8n/README.md).

## Run it

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

# 1) Offline, reproducible: uses recorded fixtures of the verified source text
python -m qpilot.cli --input data/accounts_input.csv --fixtures fixtures --as-of 2026-12-05

# 2) Live web (same input, real pages and job-board APIs)
python -m qpilot.cli --input data/accounts_input.csv

# 3) Live + Claude fallback for ambiguous wording (needs ANTHROPIC_API_KEY, pip install anthropic)
python -m qpilot.cli --input data/accounts_input.csv --llm

python -m pytest -q   # 13 tests: classifier edge cases, ATS schemas, scoring, end-to-end
```

## Input (`data/accounts_input.csv`)

| Column | Meaning |
|---|---|
| company, domain | Account; dedupe key is the domain |
| hq_city, hq_country | HQ as found; country drives the US filter |
| employees, employees_source, employees_conflict | Headcount used, where from, and any source that disagrees |
| vertical, regulated_buyer (yes/partial/no), ai_product (yes/no) | Who the account sells to |
| ats, ats_board | Optional. Auto-detected from the careers page when blank |
| security_urls | Company-authored sources a human confirmed (own press release, help center, letter). On-domain pages are tried automatically |
| manual_hiring_* | Used only when the company's job board is not on a public ATS API |
| grc_platform_known | Tooling named in their own job posts (e.g. Vanta) |
| exclude_reason | Human override with a reason, kept in the output |

## Output (`outputs/`)

- `accounts_scored.csv`: one row per unique domain with tier, score, every score reason,
  inclusion or exclusion reason, SOC 2 status + exact quote + URL, frameworks found,
  hiring signal (title, URL, date, source), trust platform, review flags, check date.
- `review_queue.csv`: rows a human must look at before anything is sent.
- `run_log.json`: counts, tier split, HTTP requests, fetch errors, LLM calls, tokens and cost.

## Scoring (`config/scoring.json`, editable per client)

| Signal | Points |
|---|---|
| GRC / trust role mentioning questionnaires, posted in last 90 days | +3 |
| Same, 91 to 180 days | +2 |
| Same, date unverified or older | +1 |
| Sells to regulated buyers (health, financial services, insurance, public sector) | +2 (partial +1) |
| Must also answer for other frameworks (HIPAA, HITRUST, ISO 27001/42001, FedRAMP, CJIS, PCI, SOC 1) | +1 |
| AI product (buyers now add AI and data-use sections) | +1 |
| 100 to 500 employees | +1 |
| Uses a platform that sells questionnaire automation | -1 |

Tiers: P1 >= 7, P2 5 to 6, P3 <= 4.

## Limitations

- Fixtures are minimal reproductions of the sentences verified on 2026-12-05, not full page captures.
  Two posting dates in fixtures are derived from "posted N days ago" labels and are marked as such.
- JavaScript-rendered trust centers (SafeBase, Vanta) may return little text to `requests`; these
  fall to NOT_FOUND and need either the `--llm` path on a rendered page or a manual check.
- Headcount and HQ are inputs, not scraped: free sources disagree (see `employees_conflict`).
  At scale they come from an enrichment provider with a two-source rule.
- ATS response shapes follow each vendor's public job-board API; verify on the first live run.
- Hiring signals only cover companies on Greenhouse, Lever or Ashby; others use the manual columns.
