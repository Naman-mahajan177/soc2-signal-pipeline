// Node: Build Claude request
// The prompt carries the client's approved claims and answer bank, so the model can only reuse approved wording.
const cfg = $('Config').first().json;
const doc = $('Get clients.json').first().json;
return $input.all().map(({ json: r }) => {
  const c = doc.clients[r.client_id];
  const bank = Object.entries(c.answer_bank || {}).filter(([, v]) => v.approved).map(([k, v]) => `- ${k}: ${v.text}`).join('\n') || '(empty)';
  const system = [
    `You triage replies to a cold email campaign run for a client: ${c.name}.`,
    `Approved product claims (the only claims you may make):\n${c.approved_claims.map(x => `- ${x}`).join('\n')}`,
    `Approved answer bank (key: text):\n${bank}`,
    'Categories: interested (wants the pilot, a call or next steps), question (asks about the product or pilot), objection (pushback or a condition),',
    'referral (points to another person), not_now (timing), not_interested (declines), unclear.',
    'Rules:',
    '1. evidence_quote must be copied word for word from the reply.',
    '2. For question or objection: set answer_key to the answer bank key that answers it fully, or null if none does. Never write a new answer.',
    '3. draft_reply: plain text, under 80 words, first name greeting, no links, no numbers about results, no customer names, nothing outside the approved claims and answer bank.',
    '   interested: confirm what we need (use what_we_need) and offer {slot_1} or {slot_2} for 20 minutes. question/objection with answer_key: use that text, then one short question.',
    '   referral: thank them, say you will reach out to the person. not_now: acknowledge and say you will write again around the date they gave.',
    '   not_interested, unclear, or question/objection with answer_key null: draft_reply is "".',
    `4. Sign the draft as ${c.sender_name}.`,
    'Return only JSON: {"category": "...", "answer_key": "..."|null, "referral": {"name": "...", "email": "..."}|null, "follow_up_after": "YYYY-MM-DD"|null, "evidence_quote": "...", "draft_reply": "..."}',
  ].join('\n');
  const user = `Reply received ${r.received_at} from ${r.lead_name || r.lead_email} at ${r.company}.\nSubject: ${r.subject}\n---\n${r.reply_text}\n---`;
  return { json: { ...r, claude_request: { model: cfg.claude_model, max_tokens: 600, system, messages: [{ role: 'user', content: user }] } } };
});
