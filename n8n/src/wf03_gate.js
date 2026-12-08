// Node: Gate checks
// Every contact gets one verdict before it can enter a sequence:
// PASS (send), FIX (rewrite the copy), HOLD (a person or a missing input must clear it), BLOCK (never send).
const cfg = $('Config').first().json;
const doc = $('Get clients.json').first().json;
const scored = parseCSV($('Get accounts_scored.csv').first().json.csv);
const acctBy = Object.fromEntries(scored.map(r => [r.domain.toLowerCase(), r]));
const today = cfg.as_of || new Date().toISOString().slice(0, 10);
const RANK = { PASS: 0, FIX: 1, HOLD: 2, BLOCK: 3 };
const seen = new Set();

// Contacts arrive one per item (test trigger) or as a JSON array or {contacts: [...]} posted to the webhook.
const contacts = $('Config').all().flatMap(({ json: raw }) => {
  const b = raw.body;
  if (Array.isArray(b)) return b;
  if (b && typeof b === 'object') return Array.isArray(b.contacts) ? b.contacts.map(c => ({ client_id: b.client_id, ...c })) : [b];
  return [raw];
});

return contacts.map((x) => {
  const client = doc.clients[x.client_id];
  const checks = [];
  const flag = (verdict, area, why) => checks.push({ verdict, area, why });
  const domain = String(x.domain || '').toLowerCase();
  const email = String(x.email || '').trim().toLowerCase();

  if (!client) flag('BLOCK', 'client', `unknown client "${x.client_id}"`);
  // Account
  const a = acctBy[domain];
  if (!a) flag('BLOCK', 'account', 'account is not in the scored list');
  else {
    if (a.status !== 'INCLUDED') flag('BLOCK', 'account', `account excluded: ${a.exclusion_reasons}`);
    if (a.soc2_status !== 'CONFIRMED_TYPE_II') flag('BLOCK', 'account', `SOC 2 baseline not met (${a.soc2_status})`);
    if (a.needs_review && !(client && client.review_cleared_domains.includes(domain))) flag('HOLD', 'account', `review flag open: ${a.needs_review}`);
  }
  if (client) {
    if (client.suppressed_domains.includes(domain)) flag('BLOCK', 'suppression', 'domain suppressed for this client');
    for (const [id, other] of Object.entries(doc.clients)) {
      if (id !== x.client_id && (other.active_domains || []).includes(domain)) flag('HOLD', 'cross-client', `account is also in an active campaign for ${other.name}; agree who owns it first`);
    }
  }
  // Contact
  if (!email) flag('HOLD', 'contact', 'no verified email yet');
  else {
    const [local, edom] = email.split('@');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) flag('BLOCK', 'contact', 'email syntax invalid');
    else {
      if (doc.agency.free_mail_domains.includes(edom)) flag('BLOCK', 'contact', 'personal mailbox');
      else if (edom !== domain && !edom.endsWith('.' + domain)) flag('HOLD', 'contact', `email domain ${edom} does not match account domain ${domain}`);
      if (doc.agency.role_address_prefixes.includes(local)) flag('FIX', 'contact', `role address (${local}@): find the named owner`);
    }
    if (client && client.suppressed_emails.includes(email)) flag('BLOCK', 'suppression', 'contact unsubscribed or bounced before');
    if (seen.has(email)) flag('BLOCK', 'contact', 'duplicate contact in this batch'); seen.add(email);
    const st = String(x.email_status || '').toUpperCase();
    if (st === 'INVALID') flag('BLOCK', 'contact', 'verifier says INVALID');
    else if (st === 'CATCH_ALL') flag('HOLD', 'contact', 'catch-all domain: held until a safer address or a manual check');
    else if (st !== 'VALID') flag('HOLD', 'contact', 'email not verified');
  }
  // Copy
  if (client) {
    const issues = lintCopy(x.subject, x.body, { maxBodyWords: client.max_body_words, maxSubjectWords: client.max_subject_words, bannedPhrases: client.banned_phrases });
    for (const i of issues) flag(i.severity === 'block' ? 'BLOCK' : i.severity === 'fix' ? 'FIX' : 'PASS', 'copy', `${i.why} ("${i.match}")`);
  }
  const greet = String(x.body || '').match(/^\s*(?:hi|hello|hey)\s+([^,\n]+)/i);
  if (greet && x.first_name && greet[1].trim().toLowerCase() !== String(x.first_name).toLowerCase()) flag('BLOCK', 'copy', `greets "${greet[1].trim()}" but the contact is ${x.first_name}`);
  if (x.company && !`${x.subject}\n${x.body}`.toLowerCase().includes(String(x.company).split(' ')[0].toLowerCase())) flag('PASS', 'copy', 'company name not in subject or body');
  // The hiring line must match a signal that is on file and fresh.
  if (/\bis hiring\b/i.test(x.body || '') && a) {
    if (!a.hiring_title) flag('BLOCK', 'signal', 'email mentions hiring but no hiring signal is on file');
    else {
      const age = a.hiring_posted ? daysBetween(a.hiring_posted, today) : null;
      const max = client ? client.max_hiring_signal_age_days : 90;
      if (age === null) flag('FIX', 'signal', `hiring date unverified for "${a.hiring_title}": confirm the role is open or use the no-signal line`);
      else if (age > max) flag('FIX', 'signal', `"${a.hiring_title}" was posted ${age} days ago (limit ${max}): confirm it is still open or use the no-signal line`);
    }
  }
  const real = checks.filter(c => c.verdict !== 'PASS');
  const verdict = real.reduce((v, c) => RANK[c.verdict] > RANK[v] ? c.verdict : v, 'PASS');
  return { json: { client_id: x.client_id, company: x.company, domain, name: `${x.first_name || ''} ${x.last_name || ''}`.trim(), title: x.title || '',
    email, step: x.step || 'initial', subject: x.subject, body: x.body, body_words: wordCount(x.body), verdict,
    reasons: real.map(c => `${c.verdict} ${c.area}: ${c.why}`), notes: checks.filter(c => c.verdict === 'PASS').map(c => `${c.area}: ${c.why}`),
    tier: a ? a.tier : '', checked_on: today } };
});
