// ---- lib_copy_rules: checks shared by the reply drafts (workflow 02) and the pre-send gate (03) ----
// block = never send; fix = rewrite before sending; warn = a person glances at it.
const COPY_RULES = [
  { id: 'unfilled_merge_field', severity: 'block', rx: /\{\{[^}]*\}\}|\[\[[^\]]*\]\]/ , why: 'merge field left unfilled' },
  { id: 'guarantee', severity: 'block', rx: /\bguarantee[sd]?\b/i, why: 'guaranteed outcome (not allowed by the brief)' },
  { id: 'outcome_number', severity: 'block', rx: /\b\d+(?:\.\d+)?\s?(?:%|percent)|\b\d+x\b|\b(?:save[sd]?|cut[s]?|reduce[sd]?|faster|fewer)\b[^.\n]{0,30}\b\d+/i, why: 'numeric outcome claim with no verified source' },
  { id: 'case_study', severity: 'block', rx: /\bcase stud(?:y|ies)\b|\bcustomers? (?:like|such as|including)\b|\btrusted by\b|\bused by\b/i, why: 'customer proof the client has not verified' },
  { id: 'link', severity: 'fix', rx: /https?:\/\/|www\./i, why: 'link in a cold email (hurts placement on Microsoft)' },
  { id: 'exclamation', severity: 'warn', rx: /!/, why: 'exclamation mark' },
  { id: 'spam_word', severity: 'warn', rx: /\b(free|act now|limited time|risk[- ]free|click here|100% )\b/i, why: 'common spam-filter phrase' },
];

function wordCount(t) { return (String(t || '').match(/[\p{L}\p{N}'’&-]+/gu) || []).length; }

// Returns [{id, severity, why, match}] for a subject + body against shared and client rules.
function lintCopy(subject, body, opts = {}) {
  const issues = [];
  const text = `${subject || ''}\n${body || ''}`;
  for (const r of COPY_RULES) {
    if (opts.allowLinks && r.id === 'link') continue;
    const m = text.match(r.rx);
    if (m) issues.push({ id: r.id, severity: r.severity, why: r.why, match: m[0] });
  }
  for (const p of opts.bannedPhrases || []) {
    if (text.toLowerCase().includes(p.toLowerCase())) issues.push({ id: 'client_banned_phrase', severity: 'block', why: 'phrase the client has not approved', match: p });
  }
  if (opts.maxBodyWords && wordCount(body) > opts.maxBodyWords) issues.push({ id: 'body_length', severity: 'fix', why: `body over ${opts.maxBodyWords} words`, match: `${wordCount(body)} words` });
  if (opts.maxSubjectWords && subject !== undefined) {
    const subj = String(subject).replace(/^(re|fwd?):\s*/i, '');
    if (wordCount(subj) > opts.maxSubjectWords) issues.push({ id: 'subject_length', severity: 'fix', why: `subject over ${opts.maxSubjectWords} words`, match: `${wordCount(subj)} words` });
  }
  return issues;
}

// Adds n business hours (Mon-Fri, startHour-endHour) in a fixed UTC offset; returns ISO string.
function addBusinessHours(iso, hours, utcOffsetHours = -5, startHour = 9, endHour = 18) {
  let t = new Date(Date.parse(iso) + utcOffsetHours * 3600000); // shift to local wall clock, read with getUTC*
  let left = hours * 60;
  const open = (d) => d.getUTCDay() >= 1 && d.getUTCDay() <= 5;
  while (left > 0) {
    const h = t.getUTCHours() + t.getUTCMinutes() / 60;
    if (!open(t) || h >= endHour) { t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1, startHour)); continue; }
    if (h < startHour) { t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), startHour)); continue; }
    const step = Math.min(left, Math.round((endHour - h) * 60));
    t = new Date(t.getTime() + step * 60000); left -= step;
  }
  return new Date(t.getTime() - utcOffsetHours * 3600000).toISOString();
}

// Next two business-day slots (11:00 and 14:00 local) at least one business day out.
function nextSlots(iso, utcOffsetHours = -5, tzLabel = 'ET') {
  let d = new Date(Date.parse(iso) + utcOffsetHours * 3600000);
  const slots = [];
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  while (slots.length < 2) {
    d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    slots.push(`${names[d.getUTCDay()]} at ${slots.length === 0 ? '11am' : '2pm'} ${tzLabel}`);
  }
  return slots;
}

// "Tue 2:20pm ET" from an ISO time, for Slack.
function localLabel(iso, utcOffsetHours = -5, tzLabel = 'ET') {
  const d = new Date(Date.parse(iso) + utcOffsetHours * 3600000);
  const h = d.getUTCHours(), m = String(d.getUTCMinutes()).padStart(2, '0');
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]} ${((h + 11) % 12) + 1}:${m}${h < 12 ? 'am' : 'pm'} ${tzLabel}`;
}
