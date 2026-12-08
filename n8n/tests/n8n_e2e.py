"""End-to-end run of the three exported workflows inside a real n8n (2.50.x), fully offline.

A local server stands in for GitHub raw files, company pages, job boards and the Claude API
(recorded responses). Slack nodes are swapped for pass-through Code nodes and the approval is
auto-approved; everything else is the exported workflow as shipped.

Usage: N8N_BIN=/path/to/node_modules/.bin/n8n python n8n/tests/n8n_e2e.py
(Needs Node.js 24+ on PATH for n8n 2.x.)
"""
from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

ROOT = Path(__file__).resolve().parents[2]
WF = ROOT / "n8n" / "workflows"
FIX = ROOT / "fixtures"
INDEX = json.loads((FIX / "index.json").read_text())
PORT = 8787
BASE = f"http://127.0.0.1:{PORT}"
MODEL = json.loads((Path(__file__).parent / "recorded_claude.json").read_text())
OVERRIDES: dict[str, tuple[int, str]] = {}
CALLS = {"claude": 0}


class Mock(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="text/plain"):
        b = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path in ("/data/accounts_input.csv", "/outputs/accounts_scored.csv"):
            return self.send(200, (ROOT / u.path.lstrip("/")).read_text(), "text/csv")
        if u.path.startswith("/config/"):
            return self.send(200, (ROOT / u.path.lstrip("/")).read_text(), "application/json")
        if u.path == "/fetch":
            url = unquote(parse_qs(u.query)["url"][0])
            if url in OVERRIDES:
                code, body = OVERRIDES[url]
                return self.send(code, body, "text/html" if not body.startswith("{") else "application/json")
            rel = INDEX.get(url)
            if not rel:
                return self.send(404, "Not found")
            return self.send(200, (FIX / rel).read_text(), "application/json" if rel.endswith(".json") else "text/html")
        return self.send(404, "Not found")

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if self.path == "/anthropic/v1/messages":
            CALLS["claude"] += 1
            text = body["messages"][0]["content"]
            key = next(k for k in MODEL if not k.startswith('_') and k in text)
            out = {"content": [{"type": "text", "text": json.dumps(MODEL[key])}], "usage": {"input_tokens": 900, "output_tokens": 140}}
            return self.send(200, json.dumps(out), "application/json")
        return self.send(404, "Not found")


def swap_slack(wf):
    for n in wf["nodes"]:
        if n["type"] == "n8n-nodes-base.slack":
            approval = n["parameters"].get("operation") == "sendAndWait"
            n.update({"type": "n8n-nodes-base.code", "typeVersion": 2,
                      "parameters": {"jsCode": "return $input.all().map(i => ({ json: { data: { approved: true, respondedAt: '2026-12-08T16:00:00Z' } } }));" if approval
                                     else "return $input.all().map(i => ({ json: { slack_posted: true, ...i.json } }));"}})
            n.pop("webhookId", None)


def set_config(wf, **kv):
    for n in wf["nodes"]:
        if n["name"] == "Config":
            for a in n["parameters"]["assignments"]["assignments"]:
                if a["name"] in kv:
                    a["value"] = kv[a["name"]]


def n8n(env, *args):
    r = subprocess.run([env["N8N_BIN"], *args], env=env, capture_output=True, text=True, timeout=600)
    if r.returncode != 0:
        print(r.stdout[-3000:], r.stderr[-3000:])
        raise SystemExit(f"n8n {' '.join(args)} failed")
    return r.stdout + "\n" + r.stderr


def run(env, tmp, wf, wid, reimport=True):
    wf = copy.deepcopy(wf)
    wf["id"] = wid
    p = Path(tmp) / f"{wid}.json"
    p.write_text(json.dumps(wf))
    if reimport:
        n8n(env, "import:workflow", f"--input={p}")
    out = n8n(env, "execute", f"--id={wid}", "--rawOutput")
    start = out.find('{"data"')
    if start < 0:
        start = out.find("{\n")
    try:
        return json.JSONDecoder().raw_decode(out[start:])[0]
    except json.JSONDecodeError:
        print(out[:6000])
        raise


def node_items(result, name, output=None):
    """Items a node emitted (all outputs, or one output index)."""
    runs = result["data"]["resultData"]["runData"].get(name, [])
    items = []
    for r in runs:
        branches = (r.get("data") or {}).get("main", []) or []
        for i, branch in enumerate(branches):
            if output is None or i == output:
                items += [x["json"] for x in (branch or [])]
    return items


def main():
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Mock)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    tmp = tempfile.mkdtemp()
    env = {**os.environ, "N8N_USER_FOLDER": tmp, "NO_PROXY": "127.0.0.1,localhost", "no_proxy": "127.0.0.1,localhost",
           "N8N_DIAGNOSTICS_ENABLED": "false", "DB_SQLITE_POOL_SIZE": "1",
           "N8N_BIN": os.environ.get("N8N_BIN", "n8n")}
    ok = True

    # ---- 01 watcher
    wf1 = json.loads((WF / "01_account_signal_watcher.json").read_text())
    swap_slack(wf1)
    set_config(wf1, repo_raw_base=BASE, fetch_proxy=f"{BASE}/fetch?url={{url}}", as_of="2026-12-05",
               greenhouse_api=f"{BASE}/fetch?url=" + "https%3A%2F%2Fboards-api.greenhouse.io%2Fv1%2Fboards%2F{board}%2Fjobs%3Fcontent%3Dtrue",
               ashby_api=f"{BASE}/fetch?url=" + "https%3A%2F%2Fapi.ashbyhq.com%2Fposting-api%2Fjob-board%2F{board}")
    r = run(env, tmp, wf1, "wf01quiet0000001")
    alerts = [a for a in node_items(r, "Detect changes") if a["type"] != "run_summary"]
    posted = node_items(r, "Post to Slack")
    print(f"01 quiet run: {len(node_items(r, 'Fetch pages and job boards'))} fetches, {len(alerts)} alerts, slack posts {len(posted)}")
    ok &= not alerts and not posted
    OVERRIDES["https://tennr.com/security"] = (200, "<p>Tennr completed its SOC 2 Type II examination in November 2026.</p>")
    OVERRIDES["https://www.himarley.com/security-and-compliance"] = (503, "")
    r = run(env, tmp, wf1, "wf01chng00000001")
    alerts = [a for a in node_items(r, "Detect changes") if a["type"] != "run_summary"]
    posted = node_items(r, "Post to Slack")
    print("01 change run: " + ", ".join(f"{a['company']}={a['type']}" for a in alerts) + f"; slack posts {len(posted)}")
    ok &= {a["company"]: a["type"] for a in alerts} == {"Tennr": "newly_eligible", "Hi Marley": "fetch_failed"} and len(posted) == 1
    # Same day, same changes again: Remove Duplicates (history in n8n's database) must stop repeat alerts.
    r = run(env, tmp, wf1, "wf01chng00000001", reimport=False)
    kept = [a for a in node_items(r, "Alert once per change", output=0) if a["type"] != "run_summary"]
    posted = node_items(r, "Post to Slack")
    print(f"01 repeat run: {len(kept)} alerts after dedupe, slack posts {len(posted)}")
    ok &= not kept and not posted

    # ---- 02 reply triage
    wf2 = json.loads((WF / "02_reply_triage.json").read_text())
    swap_slack(wf2)
    set_config(wf2, repo_raw_base=BASE, sequencer_api_base=f"{BASE}/sequencer")
    for n in wf2["nodes"]:
        if n["name"] == "Claude: classify and draft":
            n["parameters"]["url"] = f"{BASE}/anthropic/v1/messages"
            n["parameters"]["authentication"] = "none"
    r = run(env, tmp, wf2, "wf02triage000001")
    routed = {}
    for i, key in enumerate(("approve", "review", "suppress", "pause")):
        runs = r["data"]["resultData"]["runData"]["Route"][0]["data"]["main"]
        for item in (runs[i] if i < len(runs) and runs[i] else []):
            routed[item["json"].get("company") or item["json"]["lead_email"]] = key
    sends = node_items(r, "Sequencer: send reply")
    print("02 routes: " + ", ".join(f"{k}={v}" for k, v in routed.items()) + f"; Claude calls {CALLS['claude']}; approved replies built {len(sends)}")
    want = {"Northwind Health AI": "approve", "Ledgerline": "approve", "Harbor Claims": "approve", "Civic Dispatch": "review",
            "Quill Risk": "approve", "Meridian Bio AI": "approve", "Fernway": "suppress", "Oakline": "pause", "Brightpath": "suppress"}
    ok &= routed == want and CALLS["claude"] == 6 and len(sends) == 5

    # ---- 03 gate
    wf3 = json.loads((WF / "03_presend_gate.json").read_text())
    swap_slack(wf3)
    set_config(wf3, repo_raw_base=BASE, as_of="2026-12-05")
    r = run(env, tmp, wf3, "wf03gate00000001")
    verdicts = {f"{g['company']}{' (synthetic)' if 'synthetic' in g['title'] else ''}": g["verdict"] for g in node_items(r, "Gate checks")}
    print("03 verdicts: " + ", ".join(f"{k}={v}" for k, v in verdicts.items()) + f"; slack posts {len(node_items(r, 'Post gate results'))}")
    ok &= list(verdicts.values()) == ["HOLD"] * 5 + ["BLOCK", "BLOCK"]

    server.shutdown()
    print("E2E", "PASSED" if ok else "FAILED")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
