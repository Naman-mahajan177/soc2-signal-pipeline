# n8n workflows

Three workflows that run the parts of the memo (Section 06) that happen every day once the campaign is live.
The Python pipeline builds the list; these keep it correct, guard what gets sent, and handle what comes back.

| File | Runs | Does | Memo line it implements |
|---|---|---|---|
| `workflows/01_account_signal_watcher.json` | Weekdays 7:30am ET | Re-reads every watched account's SOC 2 pages and job boards; posts only changes: new or closed GRC role (with new score and tier), role aged past 90 or 180 days, excluded account now eligible, baseline lost, page unreadable | "P2 / P3 accounts are re-scored; a new hiring post promotes an account to P1" |
| `workflows/02_reply_triage.json` | On every reply (webhook) | Rules handle bounces, unsubscribes, out-of-office; Claude Haiku sorts the rest and drafts from the client's approved answer bank; checks the draft; a person approves in Slack before it sends | "Replies triaged within 4 US business hours", "objections answered only from a client-approved answer bank", "unsubscribe suppressed across the client's mailboxes at once" |
| `workflows/03_presend_gate.json` | On every batch before sequencing | PASS / FIX / HOLD / BLOCK per contact: account eligibility and review flags, email verification status, role and personal addresses, suppression, cross-client collisions, copy rules, freshness of the hiring line | "Verified contacts only; catch-alls held", "only CONFIRMED rows with empty review flags", "copy checked against claims" |

Per-client settings (Slack channel, approved claims, answer bank, banned phrases, suppression, review sign-offs) live in
`config/clients.json`. A new client is a new entry there, not a new workflow.

## What the sample runs show

- **Watcher** (`samples/wf01_digest_example.txt`): on the pipeline's own date it posts nothing. 25 days later it flags that
  Ambience's GRC role passes 90 days, which drops it from P1 to P2. With simulated web changes it catches a closed role
  (GovWorx P1 to P3), a new role (Zone & Co P3 to P2), an excluded company that now states Type II (Tennr), wording that
  regressed to "in progress" (Hebbia), and a page that failed to load (Hi Marley, marked "check", not "lost").
- **Reply triage** (`samples/wf02_slack_examples.txt`): nine synthetic replies (fictional people, example.com domains) reach the
  right route. Six go to Claude; the other three never cost a model call. A draft that invents a number, misquotes the reply,
  picks an unapproved answer or returns non-JSON goes to a person with the reason instead of to the approval card.
- **Pre-send gate** (`samples/wf03_digest_example.txt`): run on the submission's own five contacts and copy. All five are held
  because no email is verified yet. All five bodies are 80 words or fewer. It also flags that Rogo's hiring line quotes a
  role posted 122 days ago and Hebbia's has no verified date, so both need a check before sending.

## Import and set up

1. In n8n: Workflows, Import from File, pick a file from `workflows/`.
2. Open **Config** and set `repo_raw_base` to this repository's raw URL
   (`https://raw.githubusercontent.com/<user>/soc2-signal-pipeline/main`). The workflows read `config/` and `outputs/` from there.
3. Pick a Slack credential on each Slack node. For 02, add a Header Auth credential on the Claude node
   (name `x-api-key`, value your Anthropic key).
4. 02 and 03: the sequencer calls (`Sequencer: ...`) are disabled until `sequencer_api_base` points at the client's sequencer.
   Maildoso provides the mailboxes; the sequencer is the client's choice, so these four requests are the only part to map.
5. Run the manual trigger first: each workflow has sample data wired to it.

Slack approval cards use n8n's send-and-wait buttons, so the n8n instance must be reachable from the browser of whoever approves.

## How it was tested

- `src/` holds the JavaScript of every Code node; `build.py` writes it into the workflow files, so the exported code is the tested code.
- `tests/test_parity.js`: the JavaScript SOC 2 classifier and job-board matcher give the same result as the Python pipeline on all
  22 fixture pages, 3 job boards and 13 edge-case sentences.
- `tests/test_wf01.js`, `test_wf02.js`, `test_wf03.js`: scenario tests of each workflow's logic.
- `tests/check_params.js`: resolves every node's parameters with n8n's own `NodeHelpers` and reports any key n8n would drop.
- `tests/n8n_e2e.py`: imports and executes all three workflows inside n8n 2.50.7, offline. A local server stands in for GitHub,
  company pages, job boards and the Claude API (recorded responses). Slack nodes are swapped for pass-through nodes; everything
  else runs as exported, including the dedupe history that stops a change from alerting twice.

```bash
bash n8n/tests/run_all.sh                                        # Node 18+
N8N_MODULES=/path/to/node_modules bash n8n/tests/run_all.sh      # plus the n8n checks (n8n 2.x needs Node 24+)
```

## Limits

- The Claude path is tested with recorded model outputs, not live calls. Cost per reply at 900 input and 140 output tokens on
  Claude Haiku 5.5 is about $0.0002.
- The reply deadline uses a fixed UTC offset per client (ET as UTC-5); it does not shift for daylight saving.
- Hiring signals entered by hand (companies not on Greenhouse, Lever or Ashby) are aged by the watcher but not re-checked for closure.
- Nothing here has run against live mailboxes or a live sequencer.
