// Usage: N8N_MODULES=/path/to/node_modules node n8n/tests/check_params.js n8n/workflows/*.json
// Resolves every node's parameters with n8n's own NodeHelpers; any key n8n would drop is reported.
const M = (process.env.N8N_MODULES || 'node_modules').replace(/\/$/, '');
const { NodeHelpers } = require(M + '/n8n-workflow');
const path = M + '/n8n-nodes-base/dist/nodes/';
const map = {
  'n8n-nodes-base.slack': () => new (require(path + 'Slack/Slack.node.js').Slack)(),
  'n8n-nodes-base.httpRequest': () => new (require(path + 'HttpRequest/HttpRequest.node.js').HttpRequest)(),
  'n8n-nodes-base.set': () => new (require(path + 'Set/Set.node.js').Set)(),
  'n8n-nodes-base.if': () => new (require(path + 'If/If.node.js').If)(),
  'n8n-nodes-base.switch': () => new (require(path + 'Switch/Switch.node.js').Switch)(),
  'n8n-nodes-base.scheduleTrigger': () => new (require(path + 'Schedule/ScheduleTrigger.node.js').ScheduleTrigger)(),
  'n8n-nodes-base.removeDuplicates': () => new (require(path + 'Transform/RemoveDuplicates/RemoveDuplicates.node.js').RemoveDuplicates)(),
  'n8n-nodes-base.webhook': () => new (require(path + 'Webhook/Webhook.node.js').Webhook)(),
};
function flat(o, p = '') { const r = []; for (const [k, v] of Object.entries(o || {})) { if (v && typeof v === 'object' && !Array.isArray(v) && !('__rl' in v) && k !== 'jsonBody') r.push(...flat(v, p + k + '.')); else r.push(p + k); } return r; }
let bad = 0;
for (const f of process.argv.slice(2)) {
  const wf = require(require('path').resolve(f));
  for (const n of wf.nodes) {
    if (!map[n.type]) continue;
    let t = map[n.type]();
    if (t.nodeVersions) t = t.nodeVersions[n.typeVersion] || (() => { console.log('NO VERSION', n.type, n.typeVersion); bad++; })();
    if (!t) continue;
    const resolved = NodeHelpers.getNodeParameters(t.description.properties, n.parameters, true, false, n, t.description);
    const lost = flat(n.parameters).filter(k => { let cur = resolved; for (const part of k.split('.')) { if (cur == null) return true; cur = cur[part]; } return cur === undefined; });
    if (lost.length) { bad++; console.log(`${f.split('/').pop()} :: ${n.name} (${n.type} v${n.typeVersion}) dropped: ${lost.join(', ')}`); }
  }
}
console.log(bad ? `${bad} problem(s)` : 'all node parameters recognised');
