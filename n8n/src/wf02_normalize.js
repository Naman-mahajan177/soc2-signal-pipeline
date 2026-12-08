// Node: Normalize and pre-sort
// 1) Maps the sequencer's reply payload to one shape. 2) Strips quoted history.
// 3) Sorts the cheap, certain cases with rules (bounce, out of office, unsubscribe) so Claude only sees real replies.
const doc = $('Get clients.json').first().json;
const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];

function stripQuoted(t) {
  const cut = String(t || '').search(/^\s*On .{0,200}wrote:\s*$|^\s*>|^-{2,}\s*Original Message|^From:\s/im);
  return (cut >= 0 ? t.slice(0, cut) : t).trim();
}
function returnDate(text, receivedIso) {
  const m = text.match(/\b(?:until|back on|back|returning(?: on)?|return(?:ing)? on)\s+(?:[A-Za-z]+day,?\s+)?(?:(\d{1,2})\s+([A-Za-z]+)|([A-Za-z]+)\s+(\d{1,2}))(?:st|nd|rd|th)?\b/i);
  if (!m) return '';
  const day = parseInt(m[1] || m[4], 10), mon = MONTHS.findIndex(x => x.startsWith(String(m[2] || m[3]).toLowerCase().slice(0, 3)));
  if (mon < 0 || !day) return '';
  const rec = new Date(receivedIso);
  let y = rec.getUTCFullYear();
  if (Date.UTC(y, mon, day) < rec.getTime() - 86400000) y++;   // "until January 5" sent in December
  return new Date(Date.UTC(y, mon, day)).toISOString().slice(0, 10);
}

const out = [];
for (const it of $('Config').all()) {
  const raw = (it.json.body && typeof it.json.body === 'object') ? it.json.body : it.json;   // webhook payload sits in body
  const client_id = raw.client_id || raw.clientId || (it.json.query || {}).client_id || '';
  const client = doc.clients[client_id];
  const received_at = raw.received_at || raw.timestamp || raw.event_timestamp || new Date().toISOString();
  const r = {
    client_id, client_name: client ? client.name : '', campaign: raw.campaign || raw.campaign_name || '',
    lead_email: String(raw.lead_email || raw.from_email || raw.email || raw.from || '').toLowerCase(),
    lead_name: raw.lead_name || [raw.first_name, raw.last_name].filter(Boolean).join(' ') || '',
    company: raw.company || raw.company_name || '',
    subject: raw.subject || '', received_at, thread_id: raw.thread_id || raw.message_id || '',
    reply_text: stripQuoted(raw.reply_text || raw.text || raw.body_text || raw.reply || ''),
    slack_channel: client ? client.slack_channel : doc.agency.slack_channel,
  };
  r.respond_by = client ? addBusinessHours(received_at, client.reply_sla_business_hours, client.utc_offset_hours) : '';
  const t = `${r.subject}\n${r.reply_text}`;
  const timing = /\b(until|after|in (?:january|february|march|q[1-4])|next (?:week|month|quarter|year)|later)\b/i.test(r.reply_text);
  if (!client) { r.category = 'unknown_client'; r.route = 'review'; }
  else if (/mailer-daemon|postmaster/i.test(r.lead_email) || /undeliver|delivery status notification|mail delivery (?:failed|subsystem)|returned mail|address not found/i.test(t)) {
    r.category = 'bounce'; r.route = 'suppress';
    r.bounced_address = (r.reply_text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [''])[0].toLowerCase();
  }
  else if (/automatic reply|auto[- ]?reply|out of (?:the )?office/i.test(r.subject) || /\bout of (?:the )?office\b|\bon (?:parental |annual |medical )?leave\b|limited access to (?:my )?email|\bI am (?:currently )?away\b/i.test(r.reply_text)) {
    r.category = 'out_of_office'; r.route = 'pause';
    r.pause_until = returnDate(r.reply_text, received_at) || new Date(Date.parse(received_at) + 7 * 86400000).toISOString().slice(0, 10);
  }
  else if (!timing && /\b(unsubscribe|remove me|take me off|stop (?:emailing|contacting|sending)|do not (?:contact|email)|don'?t (?:contact|email))\b/i.test(r.reply_text)) {
    r.category = 'unsubscribe'; r.route = 'suppress';
  }
  else { r.needs_llm = true; }
  r.needs_llm = !!r.needs_llm;
  if (r.route === 'suppress') r.slack_text = `:no_entry: *${r.category}* from ${r.bounced_address || r.lead_email} (${r.company || 'unknown company'}): suppressed across every ${r.client_name || client_id} mailbox. No reply sent.`;
  if (r.route === 'pause') r.slack_text = `:zzz: Out of office: ${r.lead_name || r.lead_email} (${r.company}) paused until ${r.pause_until}.`;
  if (r.route === 'review') r.slack_text = `:warning: Reply for unknown client "${client_id}" from ${r.lead_email}. Map the campaign to a client in config/clients.json.`;
  out.push({ json: r });
}
return out;
