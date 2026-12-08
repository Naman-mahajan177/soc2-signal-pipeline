// ---- lib_signals: JavaScript port of the hiring-signal logic in qpilot/signals.py and the
// hiring part of qpilot/score.py ----
const TITLE_RX = /\b(GRC|governance|compliance|customer trust|trust|security assurance|security analyst|information security)\b/i;
const DESC_RX = /(security questionnaires?|questionnaires?|RFPs?|RFIs?|due diligence|vendor (?:security )?reviews?|customer security (?:reviews?|inquiries))/i;

function stripTags(h) { return decodeEntities(String(h || '')).replace(/<[^>]+>/g, ' '); }

function parseDate(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'number') return new Date(v).toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}/.test(String(v))) return String(v).slice(0, 10); // local date, as Python's fromisoformat().date()
  const d = new Date(String(v));
  return isNaN(d) ? String(v).slice(0, 10) : d.toISOString().slice(0, 10);
}

function normalizeJobs(ats, payload) {
  const jobs = [];
  if (ats === 'greenhouse') {
    for (const j of (payload && payload.jobs) || []) jobs.push({ title: j.title || '', url: j.absolute_url || '', posted: parseDate(j.updated_at), text: stripTags(j.content) });
  } else if (ats === 'lever') {
    for (const j of payload || []) {
      const lists = (j.lists || []).map(l => l.content || '').join(' ');
      jobs.push({ title: j.text || '', url: j.hostedUrl || '', posted: parseDate(j.createdAt), text: (j.descriptionPlain || '') + ' ' + stripTags(lists) });
    }
  } else if (ats === 'ashby') {
    for (const j of (payload && payload.jobs) || []) jobs.push({ title: j.title || '', url: j.jobUrl || '', posted: parseDate(j.publishedAt), text: j.descriptionPlain || stripTags(j.descriptionHtml) });
  }
  return jobs;
}

// Best (newest) matching role on the board, or null.
function hiringFromPayload(ats, payload) {
  let best = null;
  for (const j of normalizeJobs(ats, payload)) {
    if (!TITLE_RX.test(j.title)) continue;
    const m = j.text.match(DESC_RX);
    if (!m) continue;
    const sig = { title: j.title, url: j.url, posted: j.posted, source: `ats:${ats}`, matched: m[0] };
    if (!best || sig.posted > best.posted) best = sig;
  }
  return best;
}

function daysBetween(isoA, isoB) {
  const a = Date.parse(isoA + 'T00:00:00Z'), b = Date.parse(isoB + 'T00:00:00Z');
  return isNaN(a) || isNaN(b) ? null : Math.round((b - a) / 86400000);
}

// Same rule as score.py: <=90 days +3, 91-180 +2, undated or older +1, no signal 0.
function hiringPoints(signal, today, w) {
  if (!signal || !signal.title) return { pts: 0, age: null };
  const age = signal.posted ? daysBetween(signal.posted, today) : null;
  if (age !== null && age <= 90) return { pts: w.hiring_fresh_90d, age };
  if (age !== null && age <= 180) return { pts: w.hiring_91_180d, age };
  return { pts: w.hiring_undated_or_older, age };
}

function tierFor(points, tiers) { return points >= tiers.P1 ? 'P1' : points >= tiers.P2 ? 'P2' : 'P3'; }
