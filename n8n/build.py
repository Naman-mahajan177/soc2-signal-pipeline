"""Builds the importable n8n workflow files in n8n/workflows/ from the Code node sources in n8n/src/.

The tests in n8n/tests/ run the same source files, so the JavaScript inside each exported workflow is
the JavaScript that was tested. Run after editing anything in src/:  python n8n/build.py
"""
from __future__ import annotations

import json
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE / "src"
OUT = HERE / "workflows"
REPO_RAW = "https://raw.githubusercontent.com/Naman-mahajan177/soc2-signal-pipeline/main"
NS = uuid.UUID("6f1c1d1e-0000-4000-8000-000000000001")


def uid(*parts: str) -> str:
    return str(uuid.uuid5(NS, "/".join(parts)))


def code(*files: str) -> str:
    return "\n".join((SRC / f).read_text() for f in files)


class WF:
    def __init__(self, name: str):
        self.name, self.nodes, self.conn = name, [], {}

    def add(self, name, type_, version, pos, params, **extra):
        node = {"parameters": params, "id": uid(self.name, name), "name": name, "type": type_,
                "typeVersion": version, "position": list(pos)}
        node.update(extra)
        self.nodes.append(node)
        return name

    def link(self, src, dst, src_out=0, dst_in=0):
        outs = self.conn.setdefault(src, {"main": []})["main"]
        while len(outs) <= src_out:
            outs.append([])
        outs[src_out].append({"node": dst, "type": "main", "index": dst_in})

    def note(self, name, pos, w, h, text, color=7):
        self.add(name, "n8n-nodes-base.stickyNote", 1, pos, {"content": text, "height": h, "width": w, "color": color})

    def dump(self, filename, tz="America/New_York"):
        wf = {"name": self.name, "nodes": self.nodes, "connections": self.conn, "active": False,
              "settings": {"executionOrder": "v1", "timezone": tz, "saveManualExecutions": True},
              "pinData": {}, "meta": {"templateCredsSetupCompleted": False}, "tags": []}
        (OUT / filename).write_text(json.dumps(wf, indent=2, ensure_ascii=False) + "\n")


def setnode(fields: dict, include_other=False):
    a = []
    for k, v in fields.items():
        t = "number" if isinstance(v, (int, float)) else "string"
        a.append({"id": uid("set", k), "name": k, "value": v, "type": t})
    p = {"assignments": {"assignments": a}, "options": {}}
    if include_other:
        p["includeOtherFields"] = True
    return p


def http_get(url, fmt=None, prop=None):
    p = {"url": url, "options": {}}
    if fmt:
        p["options"]["response"] = {"response": {"responseFormat": fmt, **({"outputPropertyName": prop} if prop else {})}}
    return p


def slack_post(channel_expr, text_expr):
    return {"select": "channel", "channelId": {"__rl": True, "mode": "name", "value": channel_expr},
            "text": text_expr, "otherOptions": {"includeLinkToWorkflow": False}}


def sequencer(path, body_expr):
    return {"method": "POST", "url": "={{ $('Config').first().json.sequencer_api_base }}" + path,
            "sendBody": True, "specifyBody": "json", "jsonBody": body_expr, "options": {}}


def if_true(expr):
    return {"conditions": {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "loose"},
                           "conditions": [{"id": uid("if", expr), "leftValue": expr, "rightValue": "",
                                           "operator": {"type": "boolean", "operation": "true", "singleValue": True}}],
                           "combinator": "and"}, "options": {}}


def if_equals(expr, value):
    return {"conditions": {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "strict"},
                           "conditions": [{"id": uid("if", expr, value), "leftValue": expr, "rightValue": value,
                                           "operator": {"type": "string", "operation": "equals"}}],
                           "combinator": "and"}, "options": {}}


CODE = "n8n-nodes-base.code"
HTTP = "n8n-nodes-base.httpRequest"
SLACK = "n8n-nodes-base.slack"


# --------------------------------------------------------------------------------------------
def wf01():
    w = WF("01 Account signal watcher (SOC 2 pilot)")
    libs = ("lib_csv.js", "lib_soc2.js", "lib_signals.js")
    w.note("About", (-420, -360), 520, 600,
           "## Account signal watcher\n"
           "Re-reads every watched account each weekday morning and posts **only what changed** since the last pipeline run:\n\n"
           "- **New hiring signal** on Greenhouse, Lever or Ashby, with the new score and tier\n"
           "- **Signal gone** (role closed) or **aged** past 90 or 180 days, with the tier it drops to\n"
           "- **Newly eligible**: an excluded account's own page now states SOC 2 Type II\n"
           "- **Baseline lost** or **page unreadable** for an account already in sequence\n\n"
           "Same classifier and scoring rules as the Python pipeline (`qpilot/`), ported to JavaScript and parity-tested on every fixture. "
           "Weights come from `config/scoring.json`, so client rule changes need no edit here.\n\n"
           "**Setup:** set `repo_raw_base` in Config, pick a Slack credential. Optional `fetch_proxy` (e.g. a scraping API URL with `{url}`) for script-rendered trust pages.\n\n"
           "Quiet days post nothing. Each change alerts once (Remove Duplicates keeps history).", 5)
    w.add("Run now (test)", "n8n-nodes-base.manualTrigger", 1, (0, 0), {})
    w.add("Weekdays 7:30am ET", "n8n-nodes-base.scheduleTrigger", 1.2, (0, 200),
          {"rule": {"interval": [{"field": "weeks", "weeksInterval": 1, "triggerAtDay": [1, 2, 3, 4, 5], "triggerAtHour": 7, "triggerAtMinute": 30}]}})
    w.add("Config", "n8n-nodes-base.set", 3.4, (220, 100), setnode({
        "repo_raw_base": REPO_RAW, "as_of": "", "slack_channel": "#pilot-signals", "fetch_proxy": "",
        "greenhouse_api": "https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true",
        "lever_api": "https://api.lever.co/v0/postings/{board}?mode=json",
        "ashby_api": "https://api.ashbyhq.com/posting-api/job-board/{board}"}))
    w.add("Get accounts_input.csv", HTTP, 4.2, (440, 100), http_get("={{ $('Config').first().json.repo_raw_base }}/data/accounts_input.csv", "text", "csv"))
    w.add("Get accounts_scored.csv", HTTP, 4.2, (660, 100), http_get("={{ $('Config').first().json.repo_raw_base }}/outputs/accounts_scored.csv", "text", "csv"))
    w.add("Get scoring.json", HTTP, 4.2, (880, 100), http_get("={{ $('Config').first().json.repo_raw_base }}/config/scoring.json", "json"))
    w.add("Build fetch list", CODE, 2, (1100, 100), {"jsCode": code(*libs, "wf01_build_fetch_list.js")})
    w.add("Fetch pages and job boards", HTTP, 4.2, (1320, 100), {
        "url": "={{ $json.url }}", "sendHeaders": True,
        "headerParameters": {"parameters": [{"name": "User-Agent", "value": "Mozilla/5.0 (compatible; account-watcher/1.0)"}]},
        "options": {"batching": {"batch": {"batchSize": 5, "batchInterval": 500}}, "timeout": 20000,
                    "response": {"response": {"fullResponse": True, "neverError": True, "responseFormat": "text"}}}},
        onError="continueRegularOutput")
    w.add("Detect changes", CODE, 2, (1540, 100), {"jsCode": code(*libs, "wf01_detect_changes.js")})
    w.add("Alert once per change", "n8n-nodes-base.removeDuplicates", 2, (1760, 100), {
        "operation": "removeItemsSeenInPreviousExecutions", "logic": "removeItemsWithAlreadySeenKeyValues",
        "dedupeValue": "={{ $json.alert_key }}", "options": {"scope": "node"}})
    w.add("Format Slack digest", CODE, 2, (1980, 100), {"jsCode": code("wf01_format_digest.js")})
    w.add("Post to Slack", SLACK, 2.3, (2200, 100), slack_post("={{ $json.channel }}", "={{ $json.text }}"))
    for a, b in [("Run now (test)", "Config"), ("Weekdays 7:30am ET", "Config"), ("Config", "Get accounts_input.csv"),
                 ("Get accounts_input.csv", "Get accounts_scored.csv"), ("Get accounts_scored.csv", "Get scoring.json"),
                 ("Get scoring.json", "Build fetch list"), ("Build fetch list", "Fetch pages and job boards"),
                 ("Fetch pages and job boards", "Detect changes"), ("Detect changes", "Alert once per change"),
                 ("Alert once per change", "Format Slack digest"), ("Format Slack digest", "Post to Slack")]:
        w.link(a, b)
    return w


# --------------------------------------------------------------------------------------------
def wf02():
    w = WF("02 Reply triage with Slack approval (SOC 2 pilot)")
    libs = ("lib_copy_rules.js",)
    w.note("About", (-460, -420), 540, 660,
           "## Reply triage\n"
           "Every reply from the sequencer lands here. Target: handled within **4 US business hours** (deadline shown on each Slack card).\n\n"
           "1. **Rules first** (no model cost): bounces and unsubscribes are suppressed across every mailbox of that client; out-of-office replies pause the lead until the return date.\n"
           "2. **Claude Haiku** sorts the rest (interested, question, objection, referral, not now, not interested, unclear) and drafts a reply **only from the client's approved claims and answer bank** (`config/clients.json`).\n"
           "3. **Checks before Slack:** the quote must be in the reply, the answer key must be approved, the draft must pass the same copy rules as the pre-send gate (no invented numbers, customers, guarantees, links; under 80 words). Anything that fails goes to a person with the reason.\n"
           "4. **A person approves in Slack**; only then the reply is sent. Objections with no approved answer go to the client first.\n\n"
           "**Setup:** Config (`repo_raw_base`, `sequencer_api_base`), a Header Auth credential for Claude (`x-api-key`), a Slack credential. "
           "Point your sequencer's reply webhook at the Production URL with `client_id` in the body or query. The four sequencer calls are disabled until you set its API.", 5)
    w.add("Reply webhook", "n8n-nodes-base.webhook", 2, (0, 0), {"httpMethod": "POST", "path": "pilot-reply", "options": {}},
          webhookId=uid("wf02", "webhook"))
    w.add("Test with sample replies", "n8n-nodes-base.manualTrigger", 1, (0, 220), {})
    w.add("Sample replies", CODE, 2, (220, 220), {"jsCode": code("wf02_samples.js")})
    w.add("Config", "n8n-nodes-base.set", 3.4, (440, 100), setnode({
        "repo_raw_base": REPO_RAW, "sequencer_api_base": "https://YOUR-SEQUENCER/api",
        "claude_model": "claude-haiku-5-5", "claude_price_in_per_mtok": 0.10, "claude_price_out_per_mtok": 0.50}, include_other=True))
    w.add("Get clients.json", HTTP, 4.2, (660, 100), http_get("={{ $('Config').first().json.repo_raw_base }}/config/clients.json", "json"), executeOnce=True)
    w.add("Normalize and pre-sort", CODE, 2, (880, 100), {"jsCode": code(*libs, "wf02_normalize.js")})
    w.add("Needs Claude?", "n8n-nodes-base.if", 2.2, (1100, 100), if_true("={{ $json.needs_llm }}"))
    w.add("Build Claude request", CODE, 2, (1320, 0), {"jsCode": code(*libs, "wf02_build_claude_request.js")})
    w.add("Claude: classify and draft", HTTP, 4.2, (1540, 0), {
        "method": "POST", "url": "https://api.anthropic.com/v1/messages", "authentication": "genericCredentialType",
        "genericAuthType": "httpHeaderAuth", "sendHeaders": True,
        "headerParameters": {"parameters": [{"name": "anthropic-version", "value": "2023-06-01"}]},
        "sendBody": True, "specifyBody": "json", "jsonBody": "={{ JSON.stringify($json.claude_request) }}",
        "options": {"timeout": 60000}}, onError="continueRegularOutput", retryOnFail=True, maxTries=2)
    w.add("Check Claude output", CODE, 2, (1760, 0), {"jsCode": code(*libs, "wf02_check_claude.js")})
    w.add("Merge", "n8n-nodes-base.merge", 3, (1980, 100), {})
    rules = []
    for key in ("approve", "review", "suppress", "pause"):
        rules.append({"conditions": {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "strict"},
                                     "conditions": [{"id": uid("route", key), "leftValue": "={{ $json.route }}", "rightValue": key,
                                                     "operator": {"type": "string", "operation": "equals"}}], "combinator": "and"},
                      "renameOutput": True, "outputKey": key})
    w.add("Route", "n8n-nodes-base.switch", 3.2, (2200, 100), {"rules": {"values": rules}, "options": {}})
    w.add("Ask for approval in Slack", SLACK, 2.3, (2440, -80), {
        "operation": "sendAndWait", "select": "channel",
        "channelId": {"__rl": True, "mode": "name", "value": "={{ $json.slack_channel }}"},
        "message": "={{ $json.slack_text }}",
        "approvalOptions": {"values": {"approvalType": "double", "approveLabel": "Approve and send", "disapproveLabel": "Hold"}},
        "options": {"limitWaitTime": {"values": {"limitType": "afterTimeInterval", "resumeAmount": 3, "resumeUnit": "hours"}}}},
        webhookId=uid("wf02", "approval"))
    w.add("Approved?", "n8n-nodes-base.if", 2.2, (2660, -80), if_true("={{ $json.data && $json.data.approved }}"))
    w.add("Build sequencer reply", CODE, 2, (2880, -160), {"jsCode": code("wf02_after_approval.js")})
    w.add("Sequencer: send reply", HTTP, 4.2, (3100, -160), sequencer("/reply", "={{ JSON.stringify($json) }}"), disabled=True)
    w.add("Post: held for manual reply", SLACK, 2.3, (2880, 20), slack_post(
        "={{ $('Merge').item.json.slack_channel }}",
        "=:hand: Not approved (held or no answer in 3 hours): reply to {{ $('Merge').item.json.lead_name || $('Merge').item.json.lead_email }} ({{ $('Merge').item.json.company }}) manually. Deadline: {{ $('Merge').item.json.respond_by }}"))
    w.add("Post: needs a person", SLACK, 2.3, (2440, 120), slack_post("={{ $json.slack_channel }}", "={{ $json.slack_text }}"))
    w.add("Sequencer: suppress lead", HTTP, 4.2, (2440, 280), sequencer("/suppress",
        "={{ JSON.stringify({ client_id: $json.client_id, email: $json.bounced_address || $json.lead_email, scope: 'all_client_mailboxes', reason: $json.category }) }}"), disabled=True)
    w.add("Post: suppression note", SLACK, 2.3, (2660, 280), slack_post("={{ $json.slack_channel }}", "={{ $json.slack_text }}"))
    w.add("Sequencer: pause lead", HTTP, 4.2, (2440, 440), sequencer("/pause",
        "={{ JSON.stringify({ client_id: $json.client_id, email: $json.lead_email, resume_on: $json.pause_until }) }}"), disabled=True)
    for a, b, *io in [("Reply webhook", "Config"), ("Test with sample replies", "Sample replies"), ("Sample replies", "Config"),
                      ("Config", "Get clients.json"), ("Get clients.json", "Normalize and pre-sort"), ("Normalize and pre-sort", "Needs Claude?"),
                      ("Needs Claude?", "Build Claude request", 0, 0), ("Needs Claude?", "Merge", 1, 1),
                      ("Build Claude request", "Claude: classify and draft"), ("Claude: classify and draft", "Check Claude output"),
                      ("Check Claude output", "Merge", 0, 0), ("Merge", "Route"),
                      ("Route", "Ask for approval in Slack", 0, 0), ("Route", "Post: needs a person", 1, 0),
                      ("Route", "Sequencer: suppress lead", 2, 0), ("Route", "Sequencer: pause lead", 3, 0),
                      ("Sequencer: suppress lead", "Post: suppression note"),
                      ("Ask for approval in Slack", "Approved?"), ("Approved?", "Build sequencer reply", 0, 0),
                      ("Approved?", "Post: held for manual reply", 1, 0), ("Build sequencer reply", "Sequencer: send reply")]:
        w.link(a, b, *(io or []))
    return w


# --------------------------------------------------------------------------------------------
def wf03():
    w = WF("03 Pre-send gate (SOC 2 pilot)")
    libs = ("lib_csv.js", "lib_soc2.js", "lib_signals.js", "lib_copy_rules.js")
    w.note("About", (-460, -380), 540, 620,
           "## Pre-send gate\n"
           "Nothing enters a sequence without a verdict: **PASS** (send), **FIX** (rewrite the copy), **HOLD** (a missing input or a person must clear it), **BLOCK** (never send).\n\n"
           "- **Account:** included in the last run, SOC 2 Type II confirmed, no open review flag (a person clears it in `review_cleared_domains`)\n"
           "- **Contact:** verifier status VALID (catch-all held), work domain matches, no role address, not suppressed, not a duplicate, not active for another client\n"
           "- **Copy:** under 80 words, subject under 5, no unfilled merge field, no link, no invented numbers, customers or guarantees, no phrase the client has not approved, greeting matches the contact\n"
           "- **Signal:** a hiring line must match a role on file that is 90 days old or newer\n\n"
           "The sample batch is the case submission's own five contacts and copy. Result: all five HOLD on unverified email, Rogo's hiring line is flagged as 122 days old, and the copy itself passes.\n\n"
           "**Setup:** Config `repo_raw_base`, Slack credential. POST a JSON array of contacts (or `{client_id, contacts}`) to the webhook.", 5)
    w.add("Contact batch webhook", "n8n-nodes-base.webhook", 2, (0, 0), {"httpMethod": "POST", "path": "presend-gate", "options": {}},
          webhookId=uid("wf03", "webhook"))
    w.add("Run gate on sample batch", "n8n-nodes-base.manualTrigger", 1, (0, 220), {})
    w.add("Sample batch", CODE, 2, (220, 220), {"jsCode": code("wf03_samples.js")})
    w.add("Config", "n8n-nodes-base.set", 3.4, (440, 100), setnode({
        "repo_raw_base": REPO_RAW, "as_of": "", "sequencer_api_base": "https://YOUR-SEQUENCER/api"}, include_other=True))
    w.add("Get clients.json", HTTP, 4.2, (660, 100), http_get("={{ $('Config').first().json.repo_raw_base }}/config/clients.json", "json"), executeOnce=True)
    w.add("Get accounts_scored.csv", HTTP, 4.2, (880, 100), http_get("={{ $('Config').first().json.repo_raw_base }}/outputs/accounts_scored.csv", "text", "csv"), executeOnce=True)
    w.add("Gate checks", CODE, 2, (1100, 100), {"jsCode": code(*libs, "wf03_gate.js")})
    w.add("Passed?", "n8n-nodes-base.if", 2.2, (1320, 0), if_equals("={{ $json.verdict }}", "PASS"))
    w.add("Sequencer: add contacts", HTTP, 4.2, (1540, -80), sequencer("/leads",
        "={{ JSON.stringify({ client_id: $json.client_id, email: $json.email, name: $json.name, company: $json.company, subject: $json.subject, body: $json.body }) }}"), disabled=True)
    w.add("Gate digest", CODE, 2, (1320, 200), {"jsCode": code("wf03_digest.js")})
    w.add("Post gate results", SLACK, 2.3, (1540, 200), slack_post("={{ $json.channel }}", "={{ $json.text }}"))
    for a, b, *io in [("Contact batch webhook", "Config"), ("Run gate on sample batch", "Sample batch"), ("Sample batch", "Config"),
                      ("Config", "Get clients.json"), ("Get clients.json", "Get accounts_scored.csv"), ("Get accounts_scored.csv", "Gate checks"),
                      ("Gate checks", "Passed?"), ("Passed?", "Sequencer: add contacts", 0, 0), ("Gate checks", "Gate digest"),
                      ("Gate digest", "Post gate results")]:
        w.link(a, b, *(io or []))
    return w


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    wf01().dump("01_account_signal_watcher.json")
    wf02().dump("02_reply_triage.json")
    wf03().dump("03_presend_gate.json")
    for f in sorted(OUT.glob("*.json")):
        d = json.loads(f.read_text())
        print(f"{f.name}: {len([n for n in d['nodes'] if 'stickyNote' not in n['type']])} nodes")
