// Workflow 03 (pre-send gate): the submission's own five contacts and copy, plus blocking and passing cases.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { runNode } = require('./harness');
const ROOT = path.join(__dirname, '..', '..');
const LIBS = ['lib_csv.js', 'lib_soc2.js', 'lib_signals.js', 'lib_copy_rules.js'];
const clients = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/clients.json'), 'utf8'));
const scoredCsv = fs.readFileSync(path.join(ROOT, 'outputs/accounts_scored.csv'), 'utf8');

async function gate(batch, asOf = '2026-12-05', cl = clients) {
  const nodes = { 'Config': batch.map(b => ({ json: { as_of: asOf, ...b.json } })), 'Get clients.json': [{ json: cl }], 'Get accounts_scored.csv': [{ json: { csv: scoredCsv } }] };
  const out = await runNode(LIBS, 'wf03_gate.js', { nodes });
  const digest = await runNode([], 'wf03_digest.js', { nodes, input: out });
  return { out: out.map(i => i.json), digest };
}

(async () => {
  const batch = await runNode([], 'wf03_samples.js', {});
  const { out, digest } = await gate(batch);
  const by = (c) => out.find(o => o.company === c && !o.title.includes('synthetic'));
  // Copy as submitted: every body within 80 words, every subject within 4, no copy failures.
  for (const o of out.filter(o => !o.title.includes('synthetic'))) {
    assert.ok(o.body_words <= 80, `${o.company} body ${o.body_words} words`);
    assert.ok(!o.reasons.some(r => / copy:/.test(r)), `${o.company}: ${o.reasons}`);
    assert.strictEqual(o.verdict, 'HOLD', `${o.company} has no verified email, so it must be held`);
  }
  assert.ok(by('Rogo').reasons.some(r => /posted 122 days ago/.test(r)), 'stale Rogo signal caught');
  assert.ok(by('Hebbia').reasons.some(r => /hiring date unverified/.test(r)) && by('Hebbia').reasons.some(r => /cross-client/.test(r)));
  assert.ok(by('Ambience Healthcare').reasons.some(r => /review flag open: headcount sources disagree/.test(r)));
  assert.ok(!by('GovWorx').reasons.some(r => /signal|account/.test(r)), 'GovWorx only waits on the email');
  const a = out.find(o => o.name === 'Test Row A'), b = out.find(o => o.name === 'Test Row B');
  assert.strictEqual(a.verdict, 'BLOCK'); for (const k of ['account excluded', 'guaranteed outcome', 'numeric outcome', 'customer proof', 'link']) assert.ok(a.reasons.some(r => r.includes(k)), k);
  assert.strictEqual(b.verdict, 'BLOCK'); for (const k of ['role address', 'catch-all', 'subject over 4 words', 'greets "Pat"']) assert.ok(b.reasons.some(r => r.includes(k)), k);
  console.log('submission batch: ' + out.map(o => `${o.company}${o.title.includes('synthetic') ? ' (synthetic)' : ''}=${o.verdict} ${o.body_words}w`).join(', '));

  // After verification and a human clearing the review flags, the same copy passes.
  const cleared = JSON.parse(JSON.stringify(clients));
  cleared.clients['qpilot-demo'].review_cleared_domains = ['ambiencehealthcare.com', 'himarley.com'];
  const verified = batch.filter(i => ['GovWorx', 'Hi Marley', 'Ambience Healthcare'].includes(i.json.company))
    .map(i => ({ json: { ...i.json, email: `first.last@${i.json.domain}`, email_status: 'VALID' } }));
  const v = await gate(verified, '2026-12-05', cleared);
  assert.ok(v.out.every(o => o.verdict === 'PASS'), JSON.stringify(v.out.map(o => [o.company, o.reasons])));
  // Same batch on 30 Dec: Ambience's role is 92 days old, so the hiring line needs a re-check.
  const late = await gate(verified, '2026-12-30', cleared);
  assert.strictEqual(late.out.find(o => o.company === 'Ambience Healthcare').verdict, 'FIX');
  console.log('after verification: PASS for GovWorx, Hi Marley, Ambience; on 30 Dec Ambience flips to FIX (signal 92 days old)');
  console.log('\n--- Slack digest preview ---\n' + digest[0].json.text + '\n');
  fs.writeFileSync(path.join(__dirname, '..', 'samples', 'wf03_digest_example.txt'), digest[0].json.text + '\n');
})().catch(e => { console.error(e); process.exit(1); });
