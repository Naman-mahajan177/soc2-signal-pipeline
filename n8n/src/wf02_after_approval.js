// Node: Build sequencer reply
// Runs only for drafts a person approved in Slack. Output is the request body for the sequencer's reply endpoint.
return $input.all().map((it, i) => {
  const r = $('Merge').itemMatching(i).json;
  return { json: { action: 'send_reply', client_id: r.client_id, lead_email: r.lead_email, thread_id: r.thread_id, campaign: r.campaign,
    subject: r.subject.startsWith('Re:') ? r.subject : `Re: ${r.subject}`, body: r.draft_reply,
    pause_until: r.follow_up_after || null, approved_at: (it.json.data || {}).respondedAt || new Date().toISOString() } };
});
