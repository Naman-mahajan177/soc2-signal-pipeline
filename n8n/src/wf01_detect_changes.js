// Node: Detect changes
// Re-classifies SOC 2 wording and hiring signals, recomputes only the hiring points of the score
// (same rules as qpilot/score.py, weights read from config/scoring.json), and emits one item per change.
const cfg = $('Config').first().json;
const scoring = $('Get scoring.json').first().json;
const W = scoring.weights, TIERS = scoring.tiers;
const today = cfg.as_of || new Date().toISOString().slice(0, 10);
const input = parseCSV($('Get accounts_input.csv').first().json.csv);
const scored = parseCSV($('Get accounts_scored.csv').first().json.csv);
const prevByDomain = Object.fromEntries(scored.map(r => [r.domain.toLowerCase(), r]));
const inputByDomain = Object.fromEntries(input.map(r => [r.domain.toLowerCase(), r]));

// 1. Fold fetch results into per-account state. itemMatching(i) pairs each response with the
//    request that produced it, so a failed or reordered fetch never lands on the wrong account.
const state = {};
const errors = [];
$input.all().forEach((it, i) => {
  const src = $('Build fetch list').itemMatching(i).json;
  const res = it.json;
  const st = state[src.domain] ||= { pagesOk: 0, pagesFailed: 0, failedUrls: [], soc2: null, ats: null };
  const code = res.statusCode;
  const body = res.body ?? res.data ?? '';
  const ok = !res.error && (code === undefined || (code >= 200 && code < 300)) && body !== '';
  // A guessed trust path that does not exist (404) is expected, not an error.
  if (!ok && !(src.guess && code === 404)) errors.push({ company: src.company, url: src.source_url, why: res.error ? String(res.error.message || res.error) : `HTTP ${code}` });
  if (src.kind === 'page') {
    if (ok) { st.pagesOk++; st.soc2 = checkPage(typeof body === 'string' ? body : JSON.stringify(body), src.source_url, st.soc2); }
    else if (!src.guess) { st.pagesFailed++; st.failedUrls.push(src.source_url); }
  } else if (src.kind === 'ats') {
    if (ok) {
      let payload = body;
      try { if (typeof body === 'string') payload = JSON.parse(body); } catch (e) { payload = null; }
      st.ats = payload ? { ok: true, signal: hiringFromPayload(src.ats, payload) } : { ok: false };
    } else st.ats = { ok: false };
  }
});

// 2. Compare with the last pipeline run.
const alerts = [];
const add = (a) => alerts.push({ json: { ...a, checked_on: today } });
for (const [domain, st] of Object.entries(state)) {
  const prev = prevByDomain[domain], row = inputByDomain[domain] || {};
  const company = prev.company;
  const included = prev.status === 'INCLUDED';

  // 2a. SOC 2 baseline
  // A confirmed account whose confirming page failed to load is "unknown", not "lost".
  const confirmingPageFailed = prev.soc2_status === 'CONFIRMED_TYPE_II' && st.failedUrls.includes(prev.soc2_url);
  if ((st.pagesOk === 0 && st.pagesFailed > 0) || (confirmingPageFailed && (!st.soc2 || st.soc2.status !== 'CONFIRMED_TYPE_II'))) {
    if (prev.soc2_status === 'CONFIRMED_TYPE_II') add({ alert_key: `${domain}|fetch_failed|${today}`, type: 'fetch_failed', severity: 'check', company, domain,
      message: `Could not re-read the page that confirmed SOC 2 Type II (${st.pagesFailed} of ${st.pagesOk + st.pagesFailed} sources failed). Status unknown today; check the page before the next send.`, evidence_url: prev.soc2_url });
  } else if (st.soc2 && st.soc2.status !== prev.soc2_status) {
    const now = st.soc2.status;
    if (now === 'CONFIRMED_TYPE_II' && !included) {
      const other = prev.exclusion_reasons.split(';').map(s => s.trim()).filter(s => s && !/baseline not met/i.test(s));
      add({ alert_key: `${domain}|newly_eligible|${st.soc2.url}`, type: 'newly_eligible', severity: 'act', company, domain,
        message: `Company page now states SOC 2 Type II: "${st.soc2.quote.replace(/[.\s]+$/, '')}". Rerun the pipeline to score it.` + (other.length ? ` Other exclusion reasons still open: ${other.join('; ')}.` : ''),
        evidence_url: st.soc2.url, old_status: prev.soc2_status, new_status: now });
    } else if (prev.soc2_status === 'CONFIRMED_TYPE_II') {
      add({ alert_key: `${domain}|baseline_lost|${now}`, type: 'baseline_lost', severity: 'act', company, domain,
        message: `Sources were read but no Type II sentence was found (best now: ${now}). Hold sends until a person reads the page; a redesigned or script-rendered page can cause this.`,
        evidence_url: prev.soc2_url, old_status: prev.soc2_status, new_status: now });
    } else {
      add({ alert_key: `${domain}|status|${now}`, type: 'status_changed', severity: 'info', company, domain,
        message: `SOC 2 wording changed from ${prev.soc2_status} to ${now}: "${st.soc2.quote.replace(/[.\s]+$/, '')}". Still below the baseline.`, evidence_url: st.soc2.url, old_status: prev.soc2_status, new_status: now });
    }
  }

  // 2b. Hiring signal and its effect on score and tier (included accounts only)
  if (!included) continue;
  const prevSig = prev.hiring_title ? { title: prev.hiring_title, url: prev.hiring_url, posted: prev.hiring_posted, source: prev.hiring_source } : null;
  const manualSig = row.manual_hiring_title ? { title: row.manual_hiring_title, url: row.manual_hiring_url, posted: row.manual_hiring_date, source: 'manual' } : null;
  let cur = prevSig;
  if (st.ats && st.ats.ok) cur = st.ats.signal || manualSig;   // board read: trust it (closed role = no signal)
  const m = (prev.score_reasons || '').match(/([+-]\d+) hiring '/);
  const oldPts = m ? parseInt(m[1], 10) : 0;
  const { pts: newPts, age } = hiringPoints(cur, today, W);
  const changedRole = (cur && cur.url) !== (prevSig && prevSig.url);
  if (newPts === oldPts && !changedRole) continue;
  const oldScore = parseInt(prev.score, 10), newScore = oldScore - oldPts + newPts;
  const oldTier = prev.tier, newTier = tierFor(newScore, TIERS);
  const move = oldTier === newTier ? `stays ${newTier}` : `${oldTier} → ${newTier}`;
  let type, message, key;
  if (cur && changedRole) {
    type = 'new_hiring_signal'; key = `${domain}|new_role|${cur.url}`;
    message = `New role "${cur.title}" (posted ${cur.posted || 'date unknown'}${age !== null ? `, ${age}d old` : ''}; matched "${cur.matched || 'manual'}"). Score ${oldScore} → ${newScore}, ${move}.`;
  } else if (!cur && prevSig) {
    type = 'signal_gone'; key = `${domain}|gone|${prevSig.url}`;
    message = `Role "${prevSig.title}" is no longer on the job board. Score ${oldScore} → ${newScore}, ${move}. Drop the hiring line from the first email.`;
  } else {
    type = 'signal_aged'; key = `${domain}|aged|${newPts}`;
    message = `Role "${cur.title}" is now ${age}d old (hiring points ${oldPts} → ${newPts}). Score ${oldScore} → ${newScore}, ${move}. Check it is still open before quoting it.`;
  }
  add({ alert_key: key, type, severity: oldTier !== newTier ? 'act' : 'info', company, domain, message,
    evidence_url: cur ? cur.url : prevSig.url, old_score: oldScore, new_score: newScore, old_tier: oldTier, new_tier: newTier });
}

const total = $input.all().filter((it, i) => !$('Build fetch list').itemMatching(i).json.guess).length;
alerts.push({ json: { alert_key: `summary|${today}|${Date.now()}`, type: 'run_summary', checked_on: today,
  accounts: Object.keys(state).length, requests: $input.all().length, errors: errors.length, error_list: errors.slice(0, 10),
  unhealthy: total > 0 && errors.length / total > 0.3 } });
return alerts;
