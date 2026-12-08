// Workflow 01 (account signal watcher): quiet run, aging run, and a run with real-world changes.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { runNode } = require('./harness');
const ROOT = path.join(__dirname, '..', '..');
const FIX = path.join(ROOT, 'fixtures');
const index = JSON.parse(fs.readFileSync(path.join(FIX, 'index.json'), 'utf8'));
const LIBS = ['lib_csv.js', 'lib_soc2.js', 'lib_signals.js'];

const baseConfig = {
  repo_raw_base: 'local', fetch_proxy: '', slack_channel: '#pilot-signals',
  greenhouse_api: 'https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true',
  lever_api: 'https://api.lever.co/v0/postings/{board}?mode=json',
  ashby_api: 'https://api.ashbyhq.com/posting-api/job-board/{board}',
};
const shared = (asOf) => ({
  'Config': [{ json: { ...baseConfig, as_of: asOf } }],
  'Get accounts_input.csv': [{ json: { csv: fs.readFileSync(path.join(ROOT, 'data/accounts_input.csv'), 'utf8') } }],
  'Get accounts_scored.csv': [{ json: { csv: fs.readFileSync(path.join(ROOT, 'outputs/accounts_scored.csv'), 'utf8') } }],
  'Get scoring.json': [{ json: JSON.parse(fs.readFileSync(path.join(ROOT, 'config/scoring.json'), 'utf8')) }],
});
// Stand-in for the HTTP Request node (full response, never error): fixture or 404.
function fetchAll(items, overrides = {}) {
  return items.map(({ json }) => {
    if (json.source_url in overrides) return { json: overrides[json.source_url] };
    const rel = index[json.source_url];
    if (!rel) return { json: { statusCode: 404, body: 'Not found' } };
    return { json: { statusCode: 200, body: fs.readFileSync(path.join(FIX, rel), 'utf8') } };
  });
}
async function run(asOf, overrides) {
  const nodes = shared(asOf);
  const fetchList = await runNode(LIBS, 'wf01_build_fetch_list.js', { nodes });
  nodes['Build fetch list'] = fetchList;
  const responses = fetchAll(fetchList, overrides);
  const out = await runNode(LIBS, 'wf01_detect_changes.js', { nodes, input: responses });
  const digest = await runNode([], 'wf01_format_digest.js', { nodes, input: out });
  return { fetchList, out: out.map(i => i.json), digest };
}

(async () => {
  // A. Same day as the pipeline run, same sources: nothing to report, no Slack message.
  let r = await run('2026-12-05');
  const watched = new Set(r.fetchList.map(i => i.json.company));
  assert.ok(!watched.has('Machinify') && !watched.has('LangChain') && !watched.has('Elicit'), 'size/category exclusions are not watched');
  assert.ok(watched.has('Tennr') && watched.has('Monaco'), 'baseline exclusions are watched');
  assert.strictEqual(r.out.filter(a => a.type !== 'run_summary').length, 0, JSON.stringify(r.out, null, 1));
  assert.strictEqual(r.digest.length, 0, 'quiet run posts nothing');
  console.log(`A quiet run: ${r.fetchList.length} requests, ${watched.size} accounts, 0 alerts, no Slack post`);

  // B. 25 days later: Ambience's role crosses 90 days, +3 becomes +2, P1 drops to P2.
  r = await run('2026-12-30');
  const amb = r.out.find(a => a.company === 'Ambience Healthcare');
  assert.ok(amb && amb.type === 'signal_aged' && amb.old_tier === 'P1' && amb.new_tier === 'P2' && amb.new_score === 6, JSON.stringify(amb));
  console.log(`B aging run: ${r.out.filter(a => a.type !== 'run_summary').map(a => `${a.company} ${a.type} ${a.old_tier}->${a.new_tier}`).join('; ')}`);

  // C. Changes on the web.
  const gwx = JSON.parse(fs.readFileSync(path.join(FIX, index['https://api.ashbyhq.com/posting-api/job-board/govworx']), 'utf8'));
  const zone = JSON.parse(fs.readFileSync(path.join(FIX, index['https://boards-api.greenhouse.io/v1/boards/zonecompanysoftwareconsultingllc/jobs?content=true']), 'utf8'));
  zone.jobs = [...(zone.jobs || []), { title: 'GRC Manager', absolute_url: 'https://job-boards.greenhouse.io/zone/jobs/999', updated_at: '2026-12-03T09:00:00-08:00',
    content: '&lt;p&gt;Own customer security questionnaires and audit evidence.&lt;/p&gt;' }];
  const overrides = {
    'https://api.ashbyhq.com/posting-api/job-board/govworx': { statusCode: 200, body: JSON.stringify({ ...gwx, jobs: [] }) },            // role closed
    'https://boards-api.greenhouse.io/v1/boards/zonecompanysoftwareconsultingllc/jobs?content=true': { statusCode: 200, body: JSON.stringify(zone) }, // new role
    'https://tennr.com/security': { statusCode: 200, body: '<h1>Security</h1><p>Tennr completed its SOC 2 Type II examination in November 2026.</p>' }, // own page now confirms
    'https://www.himarley.com/security-and-compliance': { statusCode: 503, body: '' },                                                      // page down
    'https://hebbia.com/security': { statusCode: 200, body: '<p>Security at Hebbia</p><p>Our SOC 2 Type II audit is in progress.</p>' },     // wording regressed
  };
  r = await run('2026-12-05', overrides);
  const by = (c) => r.out.find(a => a.company === c);
  assert.strictEqual(by('GovWorx').type, 'signal_gone'); assert.strictEqual(by('GovWorx').new_tier, 'P3');
  assert.strictEqual(by('Zone & Co').type, 'new_hiring_signal'); assert.strictEqual(by('Zone & Co').new_score, 6); assert.strictEqual(by('Zone & Co').new_tier, 'P2');
  assert.strictEqual(by('Tennr').type, 'newly_eligible'); assert.ok(/headcount unknown/.test(by('Tennr').message), 'other exclusion reasons kept');
  assert.strictEqual(by('Hi Marley').type, 'fetch_failed', 'failed confirming page is unknown, not lost');
  assert.strictEqual(by('Hebbia').type, 'baseline_lost');
  assert.strictEqual(r.digest.length, 1);
  console.log('C change run: ' + r.out.filter(a => a.type !== 'run_summary').map(a => `${a.company} ${a.type}`).join('; '));
  console.log('\n--- Slack digest preview ---\n' + r.digest[0].json.text + '\n');
  fs.writeFileSync(path.join(__dirname, '..', 'samples', 'wf01_digest_example.txt'), r.digest[0].json.text + '\n');
})().catch(e => { console.error(e); process.exit(1); });
