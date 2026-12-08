#!/usr/bin/env bash
# Offline tests for the n8n workflows. Node 18+ for the unit tests; the last two steps need n8n (Node 24+).
set -euo pipefail
cd "$(dirname "$0")/../.."
python n8n/build.py >/dev/null
git diff --quiet -- n8n/workflows 2>/dev/null || echo "note: workflows/ rebuilt from src/"
for t in parity wf01 wf02 wf03; do node "n8n/tests/test_$t.js"; echo; done
if [ -n "${N8N_MODULES:-}" ]; then
  node n8n/tests/check_params.js n8n/workflows/*.json
  N8N_BIN="$N8N_MODULES/.bin/n8n" python n8n/tests/n8n_e2e.py
fi
