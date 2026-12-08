// Node: Check Claude output
// Nothing the model writes reaches Slack unchecked: the quote must exist in the reply, the answer must come
// from the approved bank, and the draft must pass the same copy rules as the pre-send gate.
const cfg = $('Config').first().json;
const doc = $('Get clients.json').first().json;
const CATS = ['interested', 'question', 'objection', 'referral', 'not_now', 'not_interested', 'unclear'];
const norm = (s) => String(s || '').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

return $input.all().map((it, i) => {
  const r = { ...$('Build Claude request').itemMatching(i).json };
  delete r.claude_request;
  const c = doc.clients[r.client_id];
  const res = it.json;
  const problems = [];
  let out = null;
  if (res.error) problems.push(`Claude call failed: ${res.error.message || res.error}`);
  else {
    const text = ((res.content || []).find(b => b.type === 'text') || {}).text || '';
    try { out = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch (e) { problems.push('model output was not JSON'); }
    const u = res.usage || {};
    r.claude_tokens = { input: u.input_tokens || 0, output: u.output_tokens || 0 };
    r.claude_cost_usd = +(((u.input_tokens || 0) * cfg.claude_price_in_per_mtok + (u.output_tokens || 0) * cfg.claude_price_out_per_mtok) / 1e6).toFixed(6);
  }
  if (out) {
    if (!CATS.includes(out.category)) problems.push(`unknown category "${out.category}"`);
    if (!out.evidence_quote || !norm(r.reply_text).includes(norm(out.evidence_quote))) problems.push('evidence quote is not in the reply');
    const bankEntry = out.answer_key ? (c.answer_bank || {})[out.answer_key] : null;
    if (out.answer_key && !(bankEntry && bankEntry.approved)) problems.push(`answer key "${out.answer_key}" is not an approved answer`);
    let draft = String(out.draft_reply || '');
    const slots = nextSlots(r.received_at, c.utc_offset_hours, c.tz_label);
    draft = draft.replace(/\{slot_1\}/g, slots[0]).replace(/\{slot_2\}/g, slots[1]);
    if (draft) {
      const issues = lintCopy('', draft, { maxBodyWords: c.max_body_words, bannedPhrases: c.banned_phrases })
        .filter(x => x.severity !== 'warn');
      for (const x of issues) problems.push(`draft: ${x.why} ("${x.match}")`);
    }
    Object.assign(r, { category: out.category, answer_key: out.answer_key || null, referral: out.referral || null,
      follow_up_after: out.follow_up_after || null, evidence_quote: out.evidence_quote || '', draft_reply: draft, draft_words: wordCount(draft) });
  }
  // Route
  const answered = r.answer_key && !problems.length;
  if (problems.length) { r.route = 'review'; r.review_reason = problems.join('; '); }
  else if (r.category === 'interested' || r.category === 'referral' || r.category === 'not_now') r.route = 'approve';
  else if ((r.category === 'question' || r.category === 'objection') && answered) r.route = 'approve';
  else if (r.category === 'question' || r.category === 'objection') { r.route = 'review'; r.review_reason = 'no approved answer: the client decides what we say'; }
  else if (r.category === 'not_interested') r.route = 'suppress';
  else { r.route = 'review'; r.review_reason = 'reply is unclear'; }
  if (r.route === 'approve' && !r.draft_reply) { r.route = 'review'; r.review_reason = 'no draft returned'; }

  const quoted = r.reply_text.length > 400 ? r.reply_text.slice(0, 400) + '…' : r.reply_text;
  const head = `*${r.lead_name || r.lead_email}* (${r.company}) · ${r.category} · respond by ${localLabel(r.respond_by, c.utc_offset_hours, c.tz_label)}`;
  if (r.route === 'approve') {
    const extra = [r.referral && r.referral.email ? `New contact to add: ${r.referral.name} <${r.referral.email}> (run it through the pre-send gate)` : '',
      r.follow_up_after ? `Follow up after ${r.follow_up_after}` : '', r.answer_key ? `Answer bank: ${r.answer_key}` : ''].filter(Boolean).join(' · ');
    r.slack_text = `${head}\n>${quoted.replace(/\n/g, '\n>')}\n*Draft* (${r.draft_words} words, checks passed):\n\`\`\`${r.draft_reply}\`\`\`\n${extra ? extra + '\n' : ''}Approve to send from the original mailbox.`;
  } else if (r.route === 'review') {
    r.slack_text = `:large_yellow_circle: ${head}\n>${quoted.replace(/\n/g, '\n>')}\n*Needs a person:* ${r.review_reason}. No reply drafted.`;
  } else if (r.route === 'suppress') {
    r.slack_text = `:no_entry: ${r.lead_name || r.lead_email} (${r.company}) declined: suppressed for this client. No reply sent.`;
  }
  return { json: r };
});
