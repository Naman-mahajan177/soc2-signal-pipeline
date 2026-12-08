// Workflow 02 (reply triage): rules path, Claude path with recorded model outputs, and the output checks.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { runNode } = require('./harness');
const ROOT = path.join(__dirname, '..', '..');
const LIBS = ['lib_copy_rules.js'];
const config = { claude_model: 'claude-haiku-5-5', claude_price_in_per_mtok: 0.10, claude_price_out_per_mtok: 0.50 };
const clients = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/clients.json'), 'utf8'));

// Recorded model outputs (what a well-behaved model returns), shared with the n8n end-to-end test.
const REC = JSON.parse(fs.readFileSync(path.join(__dirname, 'recorded_claude.json'), 'utf8'));
const sign = '\n\nNaman';
const MODEL = Object.fromEntries(Object.entries({ 'dana.reyes@northwind-health.example.com': 'Dana Reyes', 'sam.ortiz@ledgerline.example.com': 'Sam Ortiz',
  'li.wei@harborclaims.example.com': 'Li Wei', 'm.okafor@civicdispatch.example.com': 'Maya Okafor', 'tom.becker@quillrisk.example.com': 'Tom Becker',
  'ana.silva@meridianbio.example.com': 'Ana Silva' }).map(([e, n]) => [e, REC[n]]));
const claudeResponse = (out) => ({ json: { content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 900, output_tokens: 140 } } });

async function pipeline(samples, modelFor) {
  const nodes = { 'Config': samples.map(s => ({ json: { ...config, ...s.json } })), 'Get clients.json': [{ json: clients }] };
  const norm = await runNode(LIBS, 'wf02_normalize.js', { nodes });
  const toLlm = norm.filter(i => i.json.needs_llm), direct = norm.filter(i => !i.json.needs_llm);
  nodes['Build Claude request'] = await runNode(LIBS, 'wf02_build_claude_request.js', { nodes, input: toLlm });
  const responses = nodes['Build Claude request'].map(i => modelFor(i.json));
  const checked = await runNode(LIBS, 'wf02_check_claude.js', { nodes, input: responses });
  return { norm, direct, checked, requests: nodes['Build Claude request'] };
}

(async () => {
  const samples = await runNode([], 'wf02_samples.js', {});
  const { direct, checked, requests } = await pipeline(samples, (r) => claudeResponse(MODEL[r.lead_email]));
  const all = [...direct, ...checked].map(i => i.json);
  const by = (e) => all.find(r => r.lead_email === e || r.bounced_address === e);
  // Rules path: no model call
  assert.strictEqual(direct.length, 3);
  assert.strictEqual(by('k.brandt@fernway.example.com').route, 'suppress');
  const ooo = by('j.park@oakline.example.com'); assert.ok(ooo.route === 'pause' && ooo.pause_until === '2027-01-05', JSON.stringify(ooo));
  const bounce = all.find(r => r.category === 'bounce'); assert.ok(bounce.route === 'suppress' && bounce.bounced_address === 'ops@brightpath.example.com');
  // Quoted history stripped before the model sees it
  assert.ok(!requests[0].json.claude_request.messages[0].content.includes('Saw Northwind is hiring'));
  // Claude path
  const dana = by('dana.reyes@northwind-health.example.com');
  assert.strictEqual(dana.route, 'approve'); assert.ok(/Wednesday at 11am ET or Thursday at 2pm ET/.test(dana.draft_reply), dana.draft_reply);
  assert.ok(dana.respond_by === '2026-12-08T19:20:00.000Z', dana.respond_by);   // 10:20 ET + 4 business hours
  assert.strictEqual(by('sam.ortiz@ledgerline.example.com').route, 'approve');
  assert.strictEqual(by('li.wei@harborclaims.example.com').route, 'approve');
  const nda = by('m.okafor@civicdispatch.example.com'); assert.ok(nda.route === 'review' && /client decides/.test(nda.review_reason));
  const ref = by('tom.becker@quillrisk.example.com'); assert.ok(ref.route === 'approve' && /Priya Shah/.test(ref.slack_text));
  const later = by('ana.silva@meridianbio.example.com'); assert.ok(later.route === 'approve' && later.follow_up_after === '2027-02-15');
  const cost = checked.reduce((s, i) => s + i.json.claude_cost_usd, 0);
  console.log(`routes: ${all.map(r => `${r.company || r.lead_email}=${r.route}`).join(', ')}`);
  console.log(`Claude calls: ${checked.length}, cost per reply about $${(cost / checked.length).toFixed(5)}`);

  // Guardrails: a model that invents a result, misquotes, or picks an unapproved answer goes to a person.
  const bad = (r) => {
    const o = { ...MODEL[r.lead_email] };
    if (r.lead_email.startsWith('dana')) o.draft_reply = 'Hi Dana,\n\nTeams like yours cut questionnaire time by 70% with us. Does {slot_1} work?' + sign;
    if (r.lead_email.startsWith('sam')) o.evidence_quote = 'we love the product';
    if (r.lead_email.startsWith('li.wei')) o.answer_key = 'nda_terms';
    if (r.lead_email.startsWith('ana')) return { json: { content: [{ type: 'text', text: 'Sure! Here is the classification: interested' }], usage: {} } };
    return claudeResponse(o);
  };
  const g = (await pipeline(samples, bad)).checked.map(i => i.json);
  const gb = (e) => g.find(r => r.lead_email === e);
  assert.ok(gb('dana.reyes@northwind-health.example.com').route === 'review' && /numeric outcome/.test(gb('dana.reyes@northwind-health.example.com').review_reason));
  assert.ok(/evidence quote/.test(gb('sam.ortiz@ledgerline.example.com').review_reason));
  assert.ok(/not an approved answer/.test(gb('li.wei@harborclaims.example.com').review_reason));
  assert.ok(/not JSON/.test(gb('ana.silva@meridianbio.example.com').review_reason));
  console.log('guardrails: invented number, wrong quote, unapproved answer and non-JSON output all routed to a person');
  console.log('\n--- Slack approval preview ---\n' + dana.slack_text + '\n');
  fs.writeFileSync(path.join(__dirname, '..', 'samples', 'wf02_slack_examples.txt'),
    all.filter(r => r.slack_text).map(r => `[${r.route}] ${r.slack_text}`).join('\n\n') + '\n');
})().catch(e => { console.error(e); process.exit(1); });
