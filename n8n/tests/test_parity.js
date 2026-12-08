// JS classifier and ATS matcher must agree with the Python pipeline on every fixture and edge case.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { read } = require('./harness');
const ROOT = path.join(__dirname, '..', '..');
const lib = {};
new Function('lib', read('lib_soc2.js') + read('lib_signals.js') +
  '\nObject.assign(lib, {checkPage, classifySentence, hiringFromPayload, normalizeJobs});')(lib);

const ref = JSON.parse(execFileSync('python3', ['-I', path.join(__dirname, 'py_reference.py')], { cwd: ROOT, maxBuffer: 1e8 }).toString());
let n = 0;
for (const [rel, want] of Object.entries(ref.pages)) {
  const got = lib.checkPage(fs.readFileSync(path.join(ROOT, 'fixtures', rel), 'utf8'), 'u');
  assert.strictEqual(got.status, want.status, `${rel} status`);
  assert.strictEqual(got.quote, want.quote, `${rel} quote`);
  assert.deepStrictEqual([...got.frameworks].sort(), want.frameworks, `${rel} frameworks`);
  n++;
}
for (const [rel, want] of Object.entries(ref.ats)) {
  const got = lib.hiringFromPayload(want.ats, JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures', rel), 'utf8')));
  if (!want.best) assert.strictEqual(got, null, rel);
  else for (const k of ['title', 'url', 'posted', 'matched']) assert.strictEqual(got[k], want.best[k], `${rel} ${k}`);
  n++;
}
// Edge cases mirrored from tests/test_core.py
const cases = {
  'We maintain SOC 2 Type II compliance.': 'CONFIRMED_TYPE_II', 'SOC2 Type 2': 'CONFIRMED_TYPE_II',
  'SOC 2® Type II examination completed': 'CONFIRMED_TYPE_II', 'SOC 2 (System and Organization Controls) Type 2 examination': 'CONFIRMED_TYPE_II',
  'ZoneBilling is SOC 1 type II and SOC 2 type II certified.': 'CONFIRMED_TYPE_II', 'SOC 2 Type I & Type II certified': 'CONFIRMED_TYPE_II',
  'Hi Marley has received the SOC 2 Type 1 certificate.': 'TYPE_I_ONLY', 'Our SOC 2 Type II audit is in progress.': 'IN_PROGRESS',
  'SOC 2 Type II: observation period started 1 October 2026.': 'IN_PROGRESS',
  'The SOC 2 Type II report was issued by an independent auditor over a multi-month observation period.': 'CONFIRMED_TYPE_II',
  'Hosted on enterprise-grade cloud infrastructure with SOC 2 Type II certified providers.': 'TYPE_UNSTATED',
  'AWS holds a SOC 2 Type II report.': 'TYPE_UNSTATED', 'Tennr is HIPAA and SOC 2 compliant.': 'TYPE_UNSTATED',
};
for (const [s, want] of Object.entries(cases)) { assert.strictEqual(lib.classifySentence(s)[0], want, s); n++; }
let r = lib.checkPage('<p>Hi Marley has received the SOC 2 Type 1 certificate.</p>', 'old');
r = lib.checkPage('<p>Independent Assurance</p><p>SOC 2 Type II.</p>', 'new', r);
assert.ok(r.status === 'CONFIRMED_TYPE_II' && r.url === 'new');
r = lib.checkPage('<img alt="SOC2II"><p>HIPAA</p><p>CJIS</p>', 'u');
assert.ok(r.status === 'CONFIRMED_TYPE_II' && r.frameworks.includes('HIPAA') && r.frameworks.includes('CJIS'));
const gh = lib.normalizeJobs('greenhouse', { jobs: [{ title: 'GRC Analyst', absolute_url: 'u', updated_at: '2026-11-01T00:00:00-05:00', content: '&lt;p&gt;Answer security questionnaires&lt;/p&gt;' }] });
assert.ok(gh[0].posted === '2026-11-01' && gh[0].text.includes('security questionnaires'));
const lv = lib.normalizeJobs('lever', [{ text: 'Trust Lead', hostedUrl: 'u', createdAt: 1764547200000, descriptionPlain: 'RFPs', lists: [] }]);
assert.ok(lv[0].posted.startsWith('2025-12'));
n += 5;
console.log(`parity: ${n} checks passed (${Object.keys(ref.pages).length} fixture pages, ${Object.keys(ref.ats).length} job boards, ${Object.keys(cases).length} edge sentences)`);
